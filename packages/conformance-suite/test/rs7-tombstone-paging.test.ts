// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-7/deletion-surfaces-as-a-tombstone: Core 313 requires the tombstone in the resumed session, not on its
// first page, and Core 2247 has every continuation carry the context that produced the cursor.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { QUERY_SURFACE_CASES } from "../src/tests/query-surface.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const CASE_ID = "RS-7/deletion-surfaces-as-a-tombstone";
const STREAM: SeededStream = {
  name: "events",
  fields: ["id"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "mutable_state",
  disposableOwnerRecords: [{ id: "victim", instanceId: "i1" }],
};
const row = (id: string, extra: Record<string, unknown> = {}) => ({
  object: "record",
  stream: "events",
  instance_id: "i1",
  id,
  ...extra,
});

type Scenario = "tombstone-on-page-one" | "tombstone-on-page-two" | "no-tombstone" | "page-two-gone" | "page-two-503";

async function run(scenario: Scenario) {
  let deleted = false;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    response.setHeader("PDPP-Version", "0.1");
    response.setHeader("Content-Type", "application/json");
    const send = (status: number, body?: unknown) =>
      response.writeHead(status).end(body === undefined ? undefined : JSON.stringify(body));
    if (request.method === "DELETE") {
      deleted = true;
      send(204);
      return;
    }
    if (url.pathname.endsWith("/records/victim")) {
      send(404, { error: { code: "not_found" } });
      return;
    }
    const since = url.searchParams.get("changes_since");
    const cursor = url.searchParams.get("cursor");
    if (!deleted || since === null) {
      const list = since === "beginning" && !deleted;
      send(200, {
        object: "list",
        data: deleted ? [] : [row("victim", { data: { id: "victim" } })],
        has_more: false,
        ...(list && { next_changes_since: "tok" }),
      });
      return;
    }
    if (since !== "tok") {
      send(400, { error: { code: "invalid_request" } });
      return;
    }
    const tombstone = row("victim", { deleted: true });
    if (cursor === null) {
      send(
        200,
        scenario === "tombstone-on-page-one"
          ? { object: "list", data: [tombstone], has_more: false, next_changes_since: "tok2" }
          : { object: "list", data: [row("other", { deleted: true })], has_more: true, next_cursor: "p2" }
      );
      return;
    }
    if (scenario === "page-two-gone") {
      send(410, { error: { code: "cursor_expired" } });
    } else if (scenario === "page-two-503") {
      send(503, { error: { code: "temporarily_unavailable" } });
    } else {
      send(200, {
        object: "list",
        data: scenario === "tombstone-on-page-two" ? [tombstone] : [row("another", { deleted: true })],
        has_more: false,
        next_changes_since: "tok2",
      });
    }
  });
  await listenLoopback(server);
  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const adapter: TargetAdapter = {
      baseUrl: `http://127.0.0.1:${address.port}`,
      targetId: "rs-7-tombstone-fixture",
      targetVersion: "1",
      roles: ["resource-server"],
      capabilities: {
        blobs: false,
        incrementalSync: true,
        ownerTokens: true,
        refreshTokens: false,
        selfExport: false,
        separatedDeployment: false,
        singleUseGrants: false,
        views: false,
      },
      setup: () => Promise.resolve({ streams: [STREAM] }),
      teardown: () => Promise.resolve(),
      ownerToken: () => Promise.resolve("owner"),
      revokeGrant: () => Promise.resolve(),
      issueGrant: () => Promise.reject(new Error("unused")),
    };
    const found = QUERY_SURFACE_CASES.find((c) => c.caseId === CASE_ID);
    assert.ok(found);
    return await runCase(found, makeContext(adapter, [STREAM]));
  } finally {
    await closeLoopback(server);
  }
}

for (const [scenario, outcome] of [
  ["tombstone-on-page-one", "pass"],
  ["tombstone-on-page-two", "pass"],
  ["no-tombstone", "fail"],
  ["page-two-gone", "not-verified"],
  ["page-two-503", "not-verified"],
] as const) {
  it(`RS-7 tombstone session read: ${scenario} is ${outcome}`, async () => {
    const result = await run(scenario);
    assert.equal(legacyOutcomeName(result.outcome), outcome, legacyDetail(result));
  });
}
