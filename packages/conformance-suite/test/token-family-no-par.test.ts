// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import { TOKEN_LIFECYCLE_FAULTS, TOKEN_LIFECYCLE_MEMORY_LIMIT } from "../src/harness/families/tokens.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { familyPlanItems, runFamilyAssertions } from "../src/harness/runner.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyAssertion } from "./legacy-outcome-kit.ts";
import {
  CONFIDENTIAL,
  expectedCleanOutcome,
  expectedFailingCaseIds,
  isAllowedFaultOutcome,
} from "./token-family-expectations.ts";

// Core Section 10 makes PAR a SHOULD. The token journey must reach the same MUSTs through the
// authorization endpoint when the server publishes no pushed endpoint. The expectations are the ones
// test/token-family.test.ts holds the PAR journey to, read from one module.
const now = Date.parse("2026-12-01T00:00:00Z");
const subject = { id: "Core client peer", version: "0.1", limits: [TOKEN_LIFECYCLE_MEMORY_LIMIT] };
const plan = TOKEN_LIFECYCLE_CASES.flatMap(familyPlanItems);
// Without PAR the stand-in's direct authorization endpoint gives no decodable refusal of a two-detail request, so the AS-9
// binding case stays Not verified here and passes only on the PAR journey (test/token-family.test.ts). The case sends the
// request itself and names that missing answer; it does not wait for a binding inventory (Core 1333, 2522).
const UNMODELLED_WITHOUT_PAR = "AS-9/token-family-one-grant-token-binding";

async function run(testCase: FamilyCase<"tokens">, fault?: TokenLifecycleFault) {
  const registration = CONFIDENTIAL.has(testCase.requirements[0].id)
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

test("each token and lifecycle case passes on the clean stand-in without PAR", async () => {
  const results = (await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase))))
    .flat()
    .map(legacyAssertion);
  for (const result of results) {
    assert.equal(
      result.outcome,
      result.caseId === UNMODELLED_WITHOUT_PAR ? "not-verified" : expectedCleanOutcome(result.caseId),
      JSON.stringify(result)
    );
  }
  assert.equal(results.filter(({ outcome }) => outcome === "pass").length, 79);
  // P4-7, S10-revocation-16 and -17 left the AS-25 case for the lifecycle crash case that reads their seams.
  assert.equal(results.filter(({ outcome }) => outcome === "not-verified").length, 53);
});

for (const fault of TOKEN_LIFECYCLE_FAULTS) {
  test(`without PAR the ${fault} fault fails only its own token or lifecycle cases`, async () => {
    const results = (await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase, fault)))).flat();
    const report = buildAssessmentReport({ subject, plan, results });
    const failures = [...report.required, ...report.should].filter(({ outcome }) => outcome === "fail");
    assert.deepEqual(
      failures.map(({ caseId }) => caseId).sort((a, b) => a.localeCompare(b)),
      expectedFailingCaseIds(fault, TOKEN_LIFECYCLE_CASES),
      JSON.stringify(results)
    );
    for (const result of results.map(legacyAssertion)) {
      assert.ok(
        isAllowedFaultOutcome(result, fault) ||
          (result.caseId === UNMODELLED_WITHOUT_PAR && result.outcome === "not-verified"),
        JSON.stringify(result)
      );
    }
  });
}
