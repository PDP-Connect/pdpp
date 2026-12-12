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
import { repeatPause, TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyAssertion } from "./legacy-outcome-kit.ts";
import { peerClock, sharedRealTimeRun } from "./real-time-case.ts";
import {
  CONFIDENTIAL,
  cites,
  expectedCleanOutcome,
  expectedFailingCaseIds,
  isAllowedFaultOutcome,
} from "./token-family-expectations.ts";

// Core Section 10 makes PAR a SHOULD. The token journey must reach the same MUSTs through the
// authorization endpoint when the server publishes no pushed endpoint. The expectations are the ones
// test/token-family.test.ts holds the PAR journey to, read from one module.

// The stand-in clock is frozen here and a repeat delete that re-records still changes the instruction id, so the 7-1746-3
// real pause adds nothing; test/pdpp-suite-lifecycle-remaining.test.ts runs it on a real clock.
repeatPause.ms = 0;
const now = Date.parse("2026-12-01T00:00:00Z");
const subject = { id: "Core client peer", version: "0.1", limits: [TOKEN_LIFECYCLE_MEMORY_LIMIT] };
const plan = TOKEN_LIFECYCLE_CASES.flatMap(familyPlanItems);

function run(testCase: FamilyCase<"tokens">, fault?: TokenLifecycleFault) {
  return sharedRealTimeRun(testCase, fault, fault !== undefined && cites(testCase, fault), async (injected) => {
    const registration = CONFIDENTIAL.has(testCase.requirements[0].id)
      ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
      : undefined;
    const peer = await startClientFixture(undefined, registration, undefined, undefined, {
      ...peerClock(testCase, now),
      pushedRequests: false,
    });
    try {
      peer.tokenLifecycle.fault(injected);
      const metadata = (await (await fetch(peer.tokenLifecycle.metadataUrl)).json()) as Record<string, unknown>;
      assert.equal("pushed_authorization_request_endpoint" in metadata, false);
      return await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } });
    } finally {
      await peer.close();
    }
  });
}

test("each token and lifecycle case passes on the clean stand-in without PAR", async () => {
  const results = (await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase))))
    .flat()
    .map(legacyAssertion);
  for (const result of results) {
    assert.equal(result.outcome, expectedCleanOutcome(result.caseId), JSON.stringify(result));
  }
  assert.equal(results.filter(({ outcome }) => outcome === "pass").length, 89);
  // The "decide only what Core requires" commits (209a07a8ba, 3c9ec11cd4, 23b4c66995) decide records that were Not verified, so
  // the totals moved (pass 84 to 89, Not verified 51 to 23); each result is still held to expectedCleanOutcome above.
  // P4-7, S10-revocation-16 and -17 left the AS-25 case for the lifecycle crash case that reads their seams.
  assert.equal(results.filter(({ outcome }) => outcome === "not-verified").length, 23);
});

// The 7-1731-0 fault shows only on a clock that reads later after the ending; see token-family-decidable.test.ts.
for (const fault of TOKEN_LIFECYCLE_FAULTS.filter((name) => name !== "7-1731-0")) {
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
      assert.ok(isAllowedFaultOutcome(result, fault), JSON.stringify(result));
    }
  });
}
