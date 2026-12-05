// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The Personal Server seeding helper counts a seed only on a decoded acceptance that covers
// the requested records, and reads a review or a record only from a successful reply.

import assert from "node:assert/strict";
import { test } from "node:test";
import { MissingFamilyInput } from "../src/harness/runner.ts";
import { vanaResources } from "../src/targets/vana-ps-resources.ts";

const OWNER = "owner-bearer";
const HANDLE = "conformance-notes:0xowner";
const config = {
  baseUrl: "http://ps.test",
  clientId: "music_recommendations",
  redirectUri: "https://app.example.com/callback",
  ownerBootstrapToken: "boot-secret",
  purposeCode: "https://pdpp.dev/purpose/personalization",
};
const INGEST = /\/records\/ingest$/u;
const RECORD = /\/v1\/streams\/[^/]+\/records\/[^/]+$/u;

interface Behavior {
  ingest?: (count: number) => Response;
  read?: () => Response;
  review?: () => Response;
}

function server(behavior: Behavior = {}) {
  const writes: unknown[][] = [];
  const http = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    return request.text().then((text) => {
      const path = new URL(request.url).pathname;
      if (path === "/pdpp/v1/owner/token") {
        return Response.json({ access_token: OWNER });
      }
      if (path === "/pdpp/v1/authorize") {
        return Response.json({ session_id: "s1" }, { status: 201 });
      }
      if (path.endsWith("/review")) {
        return (
          behavior.review?.() ??
          Response.json({ review: { review_digest: "d", data: { streams: [{ instance_ids: [HANDLE] }] } } })
        );
      }
      if (path === "/v1/blobs/ingest") {
        return Response.json({ blob_id: "blob_x" });
      }
      if (INGEST.test(path)) {
        const envelopes = JSON.parse(text) as unknown[];
        writes.push(envelopes);
        return behavior.ingest?.(envelopes.length) ?? Response.json({ accepted: envelopes.length, rejected: [] });
      }
      if (RECORD.test(path)) {
        return behavior.read?.() ?? Response.json({ data: { title: "t", body: "b" } });
      }
      return Response.json({}, { status: 404 });
    });
  }) as typeof fetch;
  return { http, writes };
}

const prepare = async (behavior: Behavior) => {
  const fake = server(behavior);
  const { family, prepare: run } = vanaResources(config, fake.http);
  await run();
  return { family, fake };
};

test("a seed whose ingest answers 2xx with a body that does not decode is not an accepted seed", async () => {
  const replies = [
    () => new Response("", { status: 200 }),
    () => new Response("<html>ok</html>", { status: 200 }),
    () => Response.json({}),
    () => Response.json({ rejected: [] }),
    () => Response.json([]),
  ];
  await Promise.all(replies.map((reply) => assert.rejects(() => prepare({ ingest: reply }), MissingFamilyInput)));
});

test("a seed whose ingest accepts fewer records than were sent is not an accepted seed", async () => {
  await assert.rejects(
    () => prepare({ ingest: (count) => Response.json({ accepted: Math.max(0, count - 1), rejected: [] }) }),
    MissingFamilyInput
  );
});

test("a seed whose ingest rejects a record is not an accepted seed", async () => {
  await assert.rejects(
    () => prepare({ ingest: (count) => Response.json({ accepted: count, rejected: [{ key: "k" }] }) }),
    MissingFamilyInput
  );
});

test("a restore whose records the server already holds unchanged is prepared", async () => {
  // The Personal Server answers { accepted, unchanged, rejected, results }; re-ingesting identical data counts as unchanged.
  const { family } = await prepare({
    ingest: (count) => Response.json({ accepted: 0, unchanged: count, rejected: [], results: [] }),
  });
  assert.equal(family.fixture.cast.instances.first, HANDLE);
});

test("a seed whose accepted and unchanged records together fall short of those sent is not an accepted seed", async () => {
  await assert.rejects(
    () =>
      prepare({ ingest: (count) => Response.json({ accepted: 0, unchanged: Math.max(0, count - 1), rejected: [] }) }),
    MissingFamilyInput
  );
});

test("a seed that the server accepts record for record is prepared", async () => {
  const { family } = await prepare({});
  assert.equal(family.fixture.cast.instances.first, HANDLE);
});

test("a review the server refused is not read for an instance handle, whatever JSON it carries", async () => {
  const body = { review: { review_digest: "d", data: { streams: [{ instance_ids: [HANDLE] }] } } };
  await assert.rejects(() => prepare({ review: () => Response.json(body, { status: 500 }) }), MissingFamilyInput);
});

test("a patch does not merge a record read that the server refused", async () => {
  const stale = { data: { title: "stale", body: "stale" } };
  const { family, fake } = await prepare({ read: () => Response.json(stale, { status: 404 }) });
  const write = family.controls?.write;
  assert.ok(write);
  const before = fake.writes.length;
  await assert.rejects(
    () =>
      write({
        kind: "patch",
        stream: family.fixture.cast.streams.primary,
        instanceId: HANDLE,
        id: family.fixture.cast.records.shared,
        data: { title: "new" },
      }),
    MissingFamilyInput
  );
  assert.equal(fake.writes.length, before, "no ingest followed the refused read");
});
