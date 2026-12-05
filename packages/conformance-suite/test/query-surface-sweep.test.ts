// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Query-surface sweep: a positive control passes only on the decoded, expected body, and an
// observed failure is never replaced by a Not verified verdict for a later missing input.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { QUERY_SURFACE_CASES, SYNC_VISIBILITY_CASES } from "../src/tests/query-surface.ts";

interface Reply {
  readonly status: number;
  readonly body: unknown;
}
type Handler = (url: URL, method: string) => Reply;

const EXPIRED = { error: { type: "invalid_request_error", code: "cursor_expired", message: "expired" } };
const R1 = { object: "record", id: "r1", instance_id: "i1", stream: "items", data: { id: "r1", name: "a" } };
const TERMINAL = { object: "list", data: [R1], has_more: false, next_changes_since: "tok" };

function stream(extra: Partial<SeededStream> = {}): SeededStream {
  return {
    name: "items",
    fields: ["id", "name"],
    primaryKey: ["id"],
    recordCount: 2,
    semantics: "mutable_state",
    ...extra,
  } as unknown as SeededStream;
}

async function drive(
  caseId: string,
  handler: Handler,
  options: { adapter?: Partial<TargetAdapter>; streams?: readonly SeededStream[] } = {}
): Promise<{ outcome: string; detail?: string }> {
  const found = [...QUERY_SURFACE_CASES, ...SYNC_VISIBILITY_CASES].find((entry) => entry.caseId === caseId);
  assert.ok(found, caseId);
  const server = createServer((request, response) => {
    const reply = handler(new URL(request.url ?? "/", "http://x"), request.method ?? "GET");
    response.writeHead(reply.status, { "content-type": "application/json", "pdpp-version": "0.1" });
    response.end(JSON.stringify(reply.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const adapter = {
    baseUrl: `http://127.0.0.1:${port}`,
    capabilities: {},
    issueGrant: () =>
      Promise.resolve({ accessToken: "tok", grantId: "g", streams: [{ name: "items", fields: ["id"] }] }),
    ...options.adapter,
  } as unknown as TargetAdapter;
  try {
    return await runCase(found, makeContext(adapter, options.streams ?? [stream()]));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("RS-7 expired cursor: the live control is a decoded resume page", () => {
  const caseId = "RS-7/expired-sync-cursor-reported-as-gone";
  const hooks = (expired: { value: boolean }): Partial<TargetAdapter> => ({
    writeRecordField: () => Promise.resolve(true),
    expireSyncCursor: () => {
      expired.value = true;
      return Promise.resolve(true);
    },
  });
  const server =
    (expired: { value: boolean }, live: Reply, opening: Reply = { status: 200, body: TERMINAL }): Handler =>
    (url) => {
      if (url.searchParams.get("changes_since") === "tok") {
        return expired.value ? { status: 410, body: EXPIRED } : live;
      }
      return opening;
    };
  const run = (live: Reply, opening?: Reply) => {
    const expired = { value: false };
    return drive(caseId, server(expired, live, opening), { adapter: hooks(expired) });
  };

  it("passes when the live control is a list page and the expired cursor is a 410", async () => {
    const result = await run({
      status: 200,
      body: { object: "list", data: [], has_more: false, next_changes_since: "t2" },
    });
    assert.equal(result.outcome, "pass");
  });
  it("fails when the live control is a 200 with a malformed body, though the expired cursor is a 410", async () => {
    assert.equal((await run({ status: 200, body: {} })).outcome, "fail");
  });
  it("fails when the live control is a 200 that is not JSON-object shaped at all", async () => {
    assert.equal((await run({ status: 200, body: "ok" })).outcome, "fail");
  });
  it("fails when a freshly issued cursor is refused", async () => {
    assert.equal((await run({ status: 500, body: { error: { code: "server_error" } } })).outcome, "fail");
  });
  it("fails when the opening session read is refused, not Not verified", async () => {
    assert.equal((await run({ status: 200, body: TERMINAL }, { status: 500, body: {} })).outcome, "fail");
  });
});
