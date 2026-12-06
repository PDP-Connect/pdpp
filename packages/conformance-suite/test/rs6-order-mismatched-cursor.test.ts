// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-6 order-mismatched cursor: the same-order continuation is the positive control, so it passes
// only on a decoded list page (and on the next seeded record where the fixture guarantees one).

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { QUERY_SURFACE_CASES } from "../src/tests/query-surface.ts";

const FOUND = QUERY_SURFACE_CASES.find((c) => c.caseId.includes("order-mismatched-cursor"));
assert.ok(FOUND);
const CASE: ConformanceCase = FOUND;

const FIRST = { object: "list", data: [{ id: "r3", data: { id: "r3" } }], has_more: true, next_cursor: "c1" };
const NEXT = { object: "list", data: [{ id: "r2", data: { id: "r2" } }], has_more: true, next_cursor: "c2" };
const REFUSED = { error: { type: "invalid_request_error", code: "invalid_cursor", message: "order mismatch" } };

interface Replies {
  readonly continuation: { readonly status: number; readonly body: unknown };
}

async function withTarget(
  replies: Replies,
  recordCount: number,
  body: (run: () => Promise<{ outcome: string }>) => Promise<void>
) {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://x");
    const cursor = url.searchParams.get("cursor");
    const order = url.searchParams.get("order");
    let reply: { status: number; body: unknown } = { status: 200, body: FIRST };
    if (cursor && order === "desc") {
      reply = replies.continuation;
    } else if (cursor) {
      reply = { status: 400, body: REFUSED };
    }
    response.writeHead(reply.status, { "content-type": "application/json", "pdpp-version": "0.1" });
    response.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const stream = { name: "items", fields: ["id"], recordCount, primaryKey: ["id"] } as unknown as SeededStream;
  const adapter = {
    baseUrl: `http://127.0.0.1:${port}`,
    capabilities: {},
    issueGrant: () =>
      Promise.resolve({ accessToken: "tok", grantId: "g", streams: [{ name: "items", fields: ["id"] }] }),
  } as unknown as TargetAdapter;
  try {
    await body(() => runCase(CASE, makeContext(adapter, [stream])));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("RS-6 order-mismatched cursor needs a real same-order continuation", () => {
  it("passes when the same-order continuation is a list page with the next seeded record", async () => {
    await withTarget({ continuation: { status: 200, body: NEXT } }, 3, async (run) => {
      assert.equal((await run()).outcome, "pass");
    });
  });
  it("fails when the same-order continuation is a 200 that is not a list envelope", async () => {
    await withTarget({ continuation: { status: 200, body: {} } }, 3, async (run) => {
      assert.equal((await run()).outcome, "fail");
    });
  });
  it("fails when the same-order continuation is an empty page though the fixture seeded more records", async () => {
    await withTarget(
      { continuation: { status: 200, body: { object: "list", data: [], has_more: false } } },
      3,
      async (run) => {
        assert.equal((await run()).outcome, "fail");
      }
    );
  });
  it("fails when the same-order continuation repeats the first page's record", async () => {
    await withTarget({ continuation: { status: 200, body: FIRST } }, 3, async (run) => {
      assert.equal((await run()).outcome, "fail");
    });
  });
});
