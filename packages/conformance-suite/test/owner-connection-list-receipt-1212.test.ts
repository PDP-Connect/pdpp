// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 8.L2002b and 8.L2006a compare an owner token's introspected bindings with the owner's own connection list. The list
// must arrive as the product's answer to GET /pdpp/connections?source_id=; a bare list proves nothing about the product.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const CASE = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.endsWith("/token-family-introspection-response-members"));

async function ownerRecords(
  scope?: (base: NonNullable<Awaited<ReturnType<NonNullable<TokenLifecycleFamily["ownerIntrospectionScope"]>>>>) => unknown
) {
  assert.ok(CASE);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, {
    clock: () => Date.parse("2026-12-01T00:00:00Z"),
  });
  try {
    const tokens = peer.tokenLifecycle;
    const family = scope
      ? ({
          ...tokens,
          ownerIntrospectionScope: async () => scope((await tokens.ownerIntrospectionScope?.())!),
        } as TokenLifecycleFamily)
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

test("the owner records pass on the product's 200 connection list that matches the bindings", async () => {
  assert.deepEqual(await ownerRecords(), { bindings: "pass", context: "pass" });
});

test("a supplied list with no route receipt does not pass", async () => {
  const outcome = await ownerRecords(({ token, sourceId }) => ({
    token,
    sourceId,
    connectionIds: ["stand-in-connection-a", "stand-in-connection-b"],
  }));
  assert.deepEqual(outcome, { bindings: "not-run", context: "not-run" });
});

test("a receipt that is not a 200 from the connection route for the source does not pass", async () => {
  for (const change of [
    (receipt: { url: string; status: number; body: string }) => ({ ...receipt, status: 500 }),
    (receipt: { url: string; status: number; body: string }) => ({ ...receipt, url: receipt.url.replace("/pdpp/connections", "/pdpp/sources") }),
    (receipt: { url: string; status: number; body: string }) => ({ ...receipt, url: receipt.url.replace(/source_id=[^&]*/u, "source_id=other") }),
    (receipt: { url: string; status: number; body: string }) => ({ ...receipt, body: "not json" }),
  ]) {
    const outcome = await ownerRecords((base) => ({ ...base, connectionList: change(base.connectionList) }));
    assert.deepEqual(outcome, { bindings: "not-run", context: "not-run" });
  }
});

test("a receipt whose list differs from the bindings fails", async () => {
  for (const ids of [["stand-in-connection-a"], ["stand-in-connection-a", "stand-in-connection-b", "stand-in-connection-c"], ["stand-in-connection-a", "other"]]) {
    const outcome = await ownerRecords((base) => ({
      ...base,
      connectionList: { ...base.connectionList, body: listBody(ids, base.sourceId) },
    }));
    assert.deepEqual(outcome, { bindings: "fail", context: "fail" }, ids.join(","));
  }
});
