// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The synthetic client does not report a sync complete on a response that lacks the Section 8
// list envelope,.
//
// Protected risk: a stand-in that accepts a malformed success reports a completed sync, so a case
// proven against it never discriminates a server that omits the envelope members Core requires.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CoreClientFixture } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest, startClientFixture } from "../src/harness/client-adapter.ts";
import { FIXTURE_SELECTION } from "../src/harness/client-oauth.ts";

const STREAM = FIXTURE_SELECTION.streams[0]?.name ?? "";

async function syncWith(body: unknown) {
  const client = await createPdppClientUnderTest();
  const fixture = client.fixture as unknown as CoreClientFixture;
  try {
    const authorized = await client.authorize(FIXTURE_SELECTION);
    assert.equal(authorized.ok, true);
    fixture.configureFault((request) =>
      request.path === `/v1/streams/${STREAM}/records`
        ? { status: 200, body, headers: { "PDPP-Version": "0.1" } }
        : undefined
    );
    return { result: await client.syncOnce(STREAM), stored: (await client.storedCopy?.(STREAM)) ?? [] };
  } finally {
    await fixture.close();
  }
}

describe("a synchronized stream is reported complete only on a Section 8 list envelope", () => {
  const terminal = { object: "list", data: [], has_more: false, next_changes_since: "cs_token" };
  it("accepts a well-formed terminal page", async () => {
    const { result } = await syncWith(terminal);
    assert.equal(result.ok, true);
  });
  for (const [label, body] of [
    ["data only", { data: [] }],
    ["no has_more", { object: "list", data: [], next_changes_since: "cs_token" }],
    ["non-boolean has_more", { object: "list", data: [], has_more: "false", next_changes_since: "cs_token" }],
    ["no next_changes_since on the terminal page", { object: "list", data: [], has_more: false }],
    ["no object member", { data: [], has_more: false, next_changes_since: "cs_token" }],
    ["data not an array", { object: "list", data: {}, has_more: false, next_changes_since: "cs_token" }],
    ["a bare string", "ok"],
  ] as const) {
    it(`refuses ${label}`, async () => {
      const { result, stored } = await syncWith(body);
      assert.equal(result.ok, false);
      assert.deepEqual(stored, []);
    });
  }

  it("returns a protocol error when every continuation supplies a fresh cursor", { timeout: 5000 }, async () => {
    const client = await createPdppClientUnderTest();
    const fixture = client.fixture as unknown as CoreClientFixture;
    let page = 0;
    try {
      assert.equal((await client.authorize(FIXTURE_SELECTION)).ok, true);
      fixture.configureFault((request) => {
        if (request.path !== `/v1/streams/${STREAM}/records`) {
          return;
        }
        page += 1;
        return {
          status: 200,
          body: { object: "list", data: [], has_more: true, next_cursor: `fresh-${page}` },
          headers: { "PDPP-Version": "0.1" },
        };
      });
      const result = await client.syncOnce(STREAM);
      assert.equal(result.ok, false);
      assert.equal(result.errorCode, "protocol_error");
      assert.equal(page, 128);
    } finally {
      await fixture.close();
    }
  });

  it("completes a sync whose terminal page is the 128th page", { timeout: 5000 }, async () => {
    const client = await createPdppClientUnderTest();
    const fixture = client.fixture as unknown as CoreClientFixture;
    let page = 0;
    try {
      assert.equal((await client.authorize(FIXTURE_SELECTION)).ok, true);
      fixture.configureFault((request) => {
        if (request.path !== `/v1/streams/${STREAM}/records`) {
          return;
        }
        page += 1;
        const isTerminal = page === 128;
        return {
          status: 200,
          body: isTerminal
            ? { object: "list", data: [], has_more: false, next_changes_since: "c-128" }
            : { object: "list", data: [], has_more: true, next_cursor: `fresh-${page}` },
          headers: { "PDPP-Version": "0.1" },
        };
      });
      const result = await client.syncOnce(STREAM);
      assert.equal(page, 128);
      assert.equal(result.ok, true);
    } finally {
      await fixture.close();
    }
  });
});

it("captures form bodies as last-value fields and preserves the received form text", async () => {
  const fixture = await startClientFixture({ access_token: "fixture-token" });
  try {
    const response = await fetch(`${fixture.url}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "grant_id=first&grant_id=last",
    });
    await response.text();
    const request = fixture.requestLog().find(({ path }) => path === "/token");
    assert.ok(request);
    assert.deepEqual(request.body, { grant_id: "last" });
    assert.equal(request.rawBody, "grant_id=first&grant_id=last");
  } finally {
    await fixture.close();
  }
});

it("refuses an oversized token request before buffering or logging its body", async () => {
  const fixture = await startClientFixture({ access_token: "fixture-token" });
  try {
    const response = await fetch(`${fixture.url}/token`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ padding: "x".repeat(2 * 1024 * 1024) }),
    });
    assert.equal(response.status, 413);
    assert.equal(
      fixture.requestLog().some(({ path }) => path === "/token"),
      false
    );
  } finally {
    await fixture.close();
  }
});

describe("a record read is reported successful only on a JSON object", () => {
  it("refuses a 2xx answer that is not a JSON object", async () => {
    const client = await createPdppClientUnderTest();
    const fixture = client.fixture as unknown as CoreClientFixture;
    try {
      assert.equal((await client.authorize(FIXTURE_SELECTION)).ok, true);
      fixture.configureFault((request) =>
        request.path === `/v1/streams/${STREAM}/records`
          ? { status: 200, body: undefined, headers: { "PDPP-Version": "0.1", "Content-Type": "text/plain" } }
          : undefined
      );
      assert.equal((await client.readPage(STREAM)).ok, false);
    } finally {
      await fixture.close();
    }
  });
});

it("refuses a malformed row without committing or throwing", { timeout: 15_000 }, async () => {
  const { result, stored } = await syncWith({
    object: "list",
    data: [null],
    has_more: false,
    next_changes_since: "cs_invalid",
  });
  assert.equal(result.errorCode, "protocol_error");
  assert.deepEqual(stored, []);
});

it("a delayed sync cannot replace a newer committed tombstone (Core 2249, 2255)", { timeout: 15_000 }, async () => {
  const client = await createPdppClientUnderTest();
  const fixture = client.fixture as unknown as CoreClientFixture;
  const waiting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const record = { id: "r", instance_id: "i", data: { value: "seeded" } };
  const tombstone = { id: "r", instance_id: "i", deleted: true };
  let initial = 0;
  const response = (items: unknown[], cursor?: string) => ({
    status: 200,
    headers: { "PDPP-Version": "0.1" },
    body: {
      object: "list",
      data: items,
      has_more: Boolean(cursor),
      ...(cursor ? { next_cursor: cursor } : { next_changes_since: "terminal" }),
    },
  });
  try {
    assert.equal((await client.authorize(FIXTURE_SELECTION)).ok, true);
    fixture.configureFault(async (request) => {
      if (request.path !== `/v1/streams/${STREAM}/records`) {
        return;
      }
      if (initial === 0) {
        initial += 1;
        return response([record], "fixture-continuation");
      }
      if (request.query.cursor === "fixture-continuation") {
        waiting.resolve();
        await release.promise;
        return response([]);
      }
      return response([tombstone]);
    });
    const first = client.syncOnce(STREAM);
    try {
      await waiting.promise;
      assert.equal((await client.syncOnce(STREAM)).ok, true);
    } finally {
      release.resolve();
    }
    assert.equal((await first).ok, false);
    assert.deepEqual(await client.storedCopy?.(STREAM), []);
  } finally {
    release.resolve();
    await fixture.close();
  }
});
