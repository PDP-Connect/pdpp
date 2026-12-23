// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 8.L2002b and 8.L2006a compare an owner token's introspected bindings with the owner's own connection list. The suite
// asks GET /pdpp/connections?source_id= itself with the owner token; a list the target supplies is not accepted.

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const CASE = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.endsWith("/token-family-introspection-response-members"));
type Scope = NonNullable<Awaited<ReturnType<NonNullable<TokenLifecycleFamily["ownerIntrospectionScope"]>>>>;

/** A product owner route that answers the connection list with a fixed status and body, and logs what it was asked. */
async function ownerRoute(status: number, body: string): Promise<{ url: string; asked: string[]; close: () => Promise<void> }> {
  const asked: string[] = [];
  const server: Server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url} ${request.headers.authorization}`);
    response.writeHead(status, { "content-type": "application/json" }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, asked, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

async function ownerRecords(scope?: (base: Scope) => unknown) {
  assert.ok(CASE);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, {
    clock: () => Date.parse("2026-12-01T00:00:00Z"),
  });
  try {
    const tokens = peer.tokenLifecycle;
    const family = scope
      ? ({ ...tokens, ownerIntrospectionScope: async () => scope((await tokens.ownerIntrospectionScope?.()) as Scope) } as TokenLifecycleFamily)
      : tokens;
    const rows = await runFamilyAssertions(CASE, { families: { tokens: family } });
    const at = (id: string) => rows.find(({ caseId }) => caseId.endsWith(`@${id}`))?.outcome;
    return { bindings: at("8.L2002b"), context: at("8.L2006a") };
  } finally {
    await peer.close();
  }
}

const listBody = (ids: readonly string[], sourceId: string) =>
  JSON.stringify({ connections: ids.map((connection_id) => ({ connection_id, source_id: sourceId })) });

test("the owner records pass when the suite's own request returns a list matching the bindings", async () => {
  assert.deepEqual(await ownerRecords(), { bindings: "pass", context: "pass" });
});

test("both owner records carry the suite's own connection-list exchange as evidence", async () => {
  assert.ok(CASE);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, {
    clock: () => Date.parse("2026-12-01T00:00:00Z"),
  });
  try {
    const rows = await runFamilyAssertions(CASE, { families: { tokens: peer.tokenLifecycle } });
    for (const id of ["8.L2002b", "8.L2006a"]) {
      const row = rows.find(({ caseId }) => caseId.endsWith(`@${id}`));
      const shown = (row && "evidence" in row ? (row.evidence ?? []) : []).filter(({ source }) => source === "Owner connection list");
      assert.equal(shown.length, 1, id);
      assert.match(shown[0]?.observation ?? "", /answered status 200; connection list read; connections listed=2; distinct=2/u, id);
      // The public evidence carries counts only: no connection, source or route value of the owner.
      assert.doesNotMatch(JSON.stringify(shown), /stand-in-(?:connection|owner)/u, id);
    }
  } finally {
    await peer.close();
  }
});

test("a list the target supplies, with no owner route for the suite to ask, does not pass", async () => {
  const outcome = await ownerRecords(({ token, sourceId }) => ({
    token,
    sourceId,
    connectionIds: ["stand-in-connection-a", "stand-in-connection-b"],
  }));
  assert.deepEqual(outcome, { bindings: "not-run", context: "not-run" });
});

test("an owner route that does not answer 200 with a decodable connection list does not pass", async () => {
  for (const [status, body] of [
    [500, listBody(["stand-in-connection-a", "stand-in-connection-b"], "stand-in-owner-source")],
    [200, "not json"],
    [200, JSON.stringify({ items: [] })],
    [200, listBody([], "stand-in-owner-source")],
  ] as const) {
    const route = await ownerRoute(status, body);
    try {
      const outcome = await ownerRecords((base) => ({ ...base, baseUrl: route.url }));
      assert.deepEqual(outcome, { bindings: "not-run", context: "not-run" }, `${status} ${body}`);
      assert.deepEqual(route.asked, ["GET /pdpp/connections?source_id=stand-in-owner-source Bearer stand-in-owner-token"]);
    } finally {
      await route.close();
    }
  }
});

test("an owner route whose list differs from the bindings fails", async () => {
  for (const ids of [
    ["stand-in-connection-a"],
    ["stand-in-connection-a", "stand-in-connection-b", "stand-in-connection-c"],
    ["stand-in-connection-a", "other"],
  ]) {
    const route = await ownerRoute(200, listBody(ids, "stand-in-owner-source"));
    try {
      const outcome = await ownerRecords((base) => ({ ...base, baseUrl: route.url }));
      assert.deepEqual(outcome, { bindings: "fail", context: "fail" }, ids.join(","));
    } finally {
      await route.close();
    }
  }
});

test("with no introspection answer the suite can decode, the context record is undecided and not failed", async () => {
  assert.ok(CASE);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, {
    clock: () => Date.parse("2026-12-01T00:00:00Z"),
  });
  try {
    // A kit run has no route to introspect with the resource server's credential: the family's `introspect` stops.
    const family = {
      ...peer.tokenLifecycle,
      introspect: () => Promise.reject(new Error("no introspection route")),
    } as TokenLifecycleFamily;
    const rows = await runFamilyAssertions(CASE, { families: { tokens: family } });
    const context = rows.find(({ caseId }) => caseId.endsWith("@8.L2006a"))?.outcome;
    assert.notEqual(context, "fail");
    assert.equal(context, rows.find(({ caseId }) => caseId.endsWith("@8.L2001a"))?.outcome);
  } finally {
    await peer.close();
  }
});
