// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import { TOKEN_LIFECYCLE_FAULTS } from "../src/harness/families/tokens.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { CRASH_ATOM, EXPECTED_FAILS, NOT_VERIFIED_CLEAN } from "./token-family-expectations.ts";

// Core Section 10 makes PAR a SHOULD. The token journey must reach the same MUSTs through the
// authorization endpoint when the server publishes no pushed endpoint.
const now = Date.parse("2026-12-01T00:00:00Z");

async function run(testCase: FamilyCase<"tokens">, fault?: TokenLifecycleFault) {
  const registration = ["AS-25", "AS-44i"].includes(testCase.requirements[0].id)
    ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
    : undefined;
  const peer = await startClientFixture(undefined, registration, undefined, undefined, {
    clock: () => now,
    pushedRequests: false,
  });
  try {
    peer.tokenLifecycle.fault(fault);
    const metadata = (await (await fetch(peer.tokenLifecycle.metadataUrl)).json()) as Record<string, unknown>;
    assert.equal("pushed_authorization_request_endpoint" in metadata, false);
    return await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    await peer.close();
  }
}

test("each token and lifecycle case reads the same clean outcomes without PAR", async () => {
  const results = (await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase)))).flat();
  for (const result of results) {
    const open =
      NOT_VERIFIED_CLEAN.some((prefix) => result.caseId.startsWith(prefix)) || CRASH_ATOM.test(result.caseId);
    assert.equal(result.outcome, open ? "not-verified" : "pass", JSON.stringify(result));
  }
  assert.equal(results.filter(({ outcome }) => outcome === "pass").length, 38);
  assert.equal(results.filter(({ outcome }) => outcome === "not-verified").length, 45);
});

for (const fault of TOKEN_LIFECYCLE_FAULTS) {
  test(`without PAR the ${fault} fault fails exactly the assertions the PAR run fails`, async () => {
    const results = (await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase, fault)))).flat();
    assert.deepEqual(
      results
        .filter(({ outcome }) => outcome === "fail")
        .map(({ caseId }) => caseId)
        .sort((a, b) => a.localeCompare(b)),
      [...EXPECTED_FAILS[fault]].sort((a, b) => a.localeCompare(b)),
      JSON.stringify(results)
    );
    for (const result of results) {
      assert.ok(["pass", "fail", "not-verified"].includes(result.outcome), JSON.stringify(result));
    }
  });
}
