// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { DEFAULT_FIXTURES } from "../src/targets/reference-adapter.ts";
import { CLIENT_ID, ReferenceServer } from "../src/targets/reference-server.ts";

const server = new ReferenceServer(DEFAULT_FIXTURES);
after(() => server.stop());

test("reference server preserves prior changed fields and rejects identity writes", () => {
  assert.equal(server.writeField("conversations", "conv_1", "title", "new title"), true);
  assert.equal(server.writeField("conversations", "conv_1", "tags", ["new"]), true);
  assert.equal(server.writeField("conversations", "conv_1", "id", "other"), false);
  assert.equal(server.writeField("conversations", "conv_1", "_instance", "other"), false);
  const changedFields = Reflect.get(server, "changedFields") as Map<string, { version: number; fields: Set<string> }[]>;
  const changes = changedFields.get("conversations\ninstance_seeded\nconv_1");
  assert.deepEqual(
    changes?.slice(-2).map(({ fields }) => [...fields]),
    [["title"], ["tags"]]
  );
});

test("sync keeps an in-projection change after a later out-of-projection write", async () => {
  const isolated = new ReferenceServer(DEFAULT_FIXTURES);
  await isolated.start();
  try {
    const url = `${isolated.baseUrl}/v1/streams/conversations/records`;
    const headers = { Authorization: "Bearer owner-seeded" };
    const initialResponse = await fetch(`${url}?changes_since=beginning&fields=id%2Ctitle`, { headers });
    assert.equal(initialResponse.status, 200);
    const initial = (await initialResponse.json()) as { next_changes_since: string };
    assert.equal(isolated.writeField("conversations", "conv_1", "title", "changed title"), true);
    assert.equal(isolated.writeField("conversations", "conv_1", "tags", ["out of projection"]), true);

    const resumed = await fetch(
      `${url}?changes_since=${encodeURIComponent(initial.next_changes_since)}&fields=id%2Ctitle`,
      { headers }
    );
    assert.equal(resumed.status, 200);
    const page = (await resumed.json()) as { data: { id: string; data: { title: string } }[] };
    assert.ok(
      page.data.some(({ id, data }) => id === "conv_1" && data.title === "changed title"),
      JSON.stringify({ initial, page })
    );
  } finally {
    await isolated.stop();
  }
});

test("a sync page uses the session snapshot after a later edit", async () => {
  const isolated = new ReferenceServer([
    {
      name: "items",
      fields: ["id", "value"],
      primaryKey: ["id"],
      semantics: "mutable_state",
      records: [
        { id: "a", value: "first" },
        { id: "b", value: "before horizon" },
      ],
    },
  ]);
  await isolated.start();
  try {
    assert.equal(isolated.writeField("items", "b", "value", "at horizon"), true);
    const url = `${isolated.baseUrl}/v1/streams/items/records`;
    const headers = { Authorization: "Bearer owner-seeded" };
    const firstResponse = await fetch(`${url}?changes_since=beginning&limit=1`, { headers });
    const first = (await firstResponse.json()) as { next_cursor: string };
    assert.equal(firstResponse.status, 200);
    assert.equal(isolated.writeField("items", "b", "value", "after horizon"), true);

    const secondResponse = await fetch(`${url}?cursor=${encodeURIComponent(first.next_cursor)}`, { headers });
    const second = (await secondResponse.json()) as { data: { id: string; data: { value: string } }[] };
    assert.equal(secondResponse.status, 200);
    assert.deepEqual(
      second.data.map(({ id, data }) => [id, data.value]),
      [["b", "at horizon"]]
    );
  } finally {
    await isolated.stop();
  }
});

test("a sync page uses the session snapshot after a later delete", async () => {
  const isolated = new ReferenceServer([
    {
      name: "items",
      fields: ["id", "value"],
      primaryKey: ["id"],
      semantics: "mutable_state",
      records: [
        { id: "a", value: "first" },
        { id: "b", value: "before horizon" },
      ],
    },
  ]);
  await isolated.start();
  try {
    assert.equal(isolated.writeField("items", "b", "value", "at horizon"), true);
    const url = `${isolated.baseUrl}/v1/streams/items/records`;
    const headers = { Authorization: "Bearer owner-seeded" };
    const firstResponse = await fetch(`${url}?changes_since=beginning&limit=1`, { headers });
    const first = (await firstResponse.json()) as { next_cursor: string };
    assert.equal(firstResponse.status, 200);
    assert.equal(isolated.deleteRecord("items", "b"), true);

    const secondResponse = await fetch(`${url}?cursor=${encodeURIComponent(first.next_cursor)}`, { headers });
    const second = (await secondResponse.json()) as { data: { id: string; data?: { value: string } }[] };
    assert.equal(secondResponse.status, 200);
    assert.deepEqual(
      second.data.map(({ id, data }) => [id, data?.value]),
      [["b", "at horizon"]]
    );
  } finally {
    await isolated.stop();
  }
});

test("compound record keys stay canonical across seed, write, and sync paths", async () => {
  const isolated = new ReferenceServer([
    {
      name: "items",
      fields: ["tenant", "id", "value"],
      primaryKey: ["tenant", "id"],
      semantics: "mutable_state",
      records: [{ tenant: "acme", id: "7", value: "before" }],
    },
  ]);
  await isolated.start();
  try {
    const url = `${isolated.baseUrl}/v1/streams/items/records`;
    const headers = { Authorization: "Bearer owner-seeded" };
    const initialResponse = await fetch(`${url}?changes_since=beginning`, { headers });
    const initial = (await initialResponse.json()) as { next_changes_since: string };
    assert.equal(initialResponse.status, 200);
    assert.equal(isolated.writeField("items", '["acme","7"]', "value", "after"), true);
    const resumedResponse = await fetch(`${url}?changes_since=${encodeURIComponent(initial.next_changes_since)}`, {
      headers,
    });
    const resumed = (await resumedResponse.json()) as {
      data: { id: string; data: { value: string } }[];
      next_changes_since: string;
    };
    assert.equal(resumedResponse.status, 200);
    assert.deepEqual(
      resumed.data.map(({ id, data }) => [id, data.value]),
      [['["acme","7"]', "after"]]
    );
    assert.equal(isolated.deleteRecord("items", '["acme","7"]'), true);
    const deletedResponse = await fetch(`${url}?changes_since=${encodeURIComponent(resumed.next_changes_since)}`, {
      headers,
    });
    const deleted = (await deletedResponse.json()) as { data: { id: string; deleted?: boolean }[] };
    assert.equal(deletedResponse.status, 200);
    assert.deepEqual(
      deleted.data.map(({ id, deleted: isDeleted }) => [id, isDeleted]),
      [['["acme","7"]', true]]
    );
  } finally {
    await isolated.stop();
  }
});

test("compound-key records in different instances can be written independently", () => {
  const isolated = new ReferenceServer([
    {
      name: "items",
      fields: ["tenant", "id", "value"],
      primaryKey: ["tenant", "id"],
      semantics: "mutable_state",
      records: [
        { tenant: "acme", id: "7", value: "first", _instance: "one" },
        { tenant: "acme", id: "7", value: "second", _instance: "two" },
      ],
    },
  ]);
  assert.equal(isolated.writeField("items", '["acme","7"]', "value", "updated"), false);
});

test("reference writes provisioned records and keeps duplicate-key tombstones per instance", () => {
  const isolated = new ReferenceServer(DEFAULT_FIXTURES);
  const multi = isolated.provisionMultiInstanceStream("fx6_multi");
  assert.equal(isolated.writeField(multi.stream, "a_000", "label", "changed"), true);

  const duplicateKeys = new ReferenceServer([
    {
      name: "duplicates",
      fields: ["id", "value"],
      primaryKey: ["id"],
      semantics: "mutable_state",
      multiInstance: true,
      records: [
        { id: "same", value: "first", _instance: "instance_a" },
        { id: "same", value: "second", _instance: "instance_b" },
      ],
    },
  ]);
  assert.equal(duplicateKeys.deleteRecord("duplicates", "same", "instance_a"), true);
  assert.equal(duplicateKeys.deleteRecord("duplicates", "same", "instance_b"), true);
  const tombstones = Reflect.get(duplicateKeys, "tombstones") as Map<string, unknown>;
  assert.equal(tombstones.size, 2);
});

test("reference owner metadata reports the widened current view", async () => {
  await server.start();
  const fields = server.widenView("conversations", "summary", "source_created_at");
  assert.deepEqual(fields, ["id", "title", "source_created_at"]);
  const response = await fetch(`${server.baseUrl}/v1/streams/conversations`, {
    headers: { Authorization: "Bearer owner-seeded" },
  });
  const body = (await response.json()) as { views: { id: string; fields: string[] }[] };
  assert.deepEqual(body.views.find((view) => view.id === "summary")?.fields, fields);
});

test("reference server rejects malformed paths, zero limits and non-read methods", async () => {
  const malformed = await fetch(`${server.baseUrl}/v1/streams/%zz/records`, {
    headers: { Authorization: "Bearer owner-seeded" },
  });
  assert.equal(malformed.status, 400);

  const zeroLimit = await fetch(`${server.baseUrl}/v1/streams/conversations/records?limit=0`, {
    headers: { Authorization: "Bearer owner-seeded" },
  });
  assert.equal(zeroLimit.status, 400);

  const wrongMethod = await fetch(`${server.baseUrl}/v1/streams`, {
    method: "POST",
    headers: { Authorization: "Bearer owner-seeded" },
  });
  assert.equal(wrongMethod.status, 405);
});

test("reference token readback requires the registered client's authentication", async () => {
  const grant = server.issueGrant([{ name: "conversations", fields: ["id"] }]);
  assert.ok(grant);
  const withoutClientAuth = await fetch(`${server.tokenEndpoint}?grant_id=${grant.grantId}`);
  assert.equal(withoutClientAuth.status, 401);
  const authenticated = await fetch(`${server.tokenEndpoint}?grant_id=${grant.grantId}`, {
    headers: {
      Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:s3cr3t-must-not-be-published`).toString("base64")}`,
    },
  });
  assert.equal(authenticated.status, 200);
});
