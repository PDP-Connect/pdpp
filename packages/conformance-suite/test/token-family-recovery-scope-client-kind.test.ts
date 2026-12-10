// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// D3-2 (Core 1698, 1709): a public client sends grant_id once, so the recovery-scope case asks about each grant in its own
// query; only a confidential client may repeat the parameter.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyAssertion } from "./legacy-outcome-kit.ts";
import { peerClock } from "./real-time-case.ts";

const CASE = "D3-2/token-family-recovery-token-approved-grants-only";
const now = Date.parse("2026-12-01T00:00:00Z");

async function outcome(confidential: boolean, fault?: TokenLifecycleFault) {
  const testCase = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === CASE);
  assert.ok(testCase);
  const registration = confidential ? { clientId: "fixture-client", clientSecret: "synthetic + secret" } : undefined;
  const peer = await startClientFixture(undefined, registration, undefined, undefined, peerClock(testCase, now));
  try {
    peer.tokenLifecycle.fault(fault);
    const results = (await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } })).map(
      legacyAssertion
    );
    const scope = results.find(({ caseId }) => caseId === `${CASE}@D3-2` || caseId === CASE);
    assert.ok(scope, JSON.stringify(results.map(({ caseId }) => caseId)));
    return scope;
  } finally {
    await peer.close();
  }
}

test("a public client's recovery scope is judged from one single-grant query per grant and passes", async () => {
  const result = await outcome(false);
  assert.equal(result.outcome, "pass", JSON.stringify(result));
});

test("a public client still fails a recovery token that answers for a grant outside the approval", async () => {
  const result = await outcome(false, "D3-2");
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("a confidential client still asks about both grants in one query and passes, and the fault still fails", async () => {
  assert.equal((await outcome(true)).outcome, "pass");
  assert.equal((await outcome(true, "D3-2")).outcome, "fail");
});
