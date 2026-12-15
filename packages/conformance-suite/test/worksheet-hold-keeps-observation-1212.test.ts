// A worksheet No holds a conditional case back, but when a family case that ran for another record still judged the
// held case, that observation reaches the report. Replacing an observed error with the worksheet hold let a
// declaration settle a rule the run had observed (AS-35 family, pairwf-12120451/459).
import assert from "node:assert/strict";
import { test } from "node:test";
import { assertionId } from "../src/harness/runner.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { assessFamiliesObserved } from "../src/suite.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

// A rule only the worksheet can show absent. 8.L2000b (non-expiring tokens) used to serve here; a request now shows its
// absence (88294cc3e7), so a No no longer holds it.
const RULE = "AS-23b";
const ITEM = "representative-approval";
const HOLD = /PICS answered No for representative-approval/u;

async function assessHeld(outcome: "error" | "fail" | "pass" | "not-run") {
  const cases = registeredFamilyCaseList();
  const owner = cases.find(({ requirements }) => requirements.some(({ id }) => id === RULE));
  assert.ok(owner, `a registered family case judges ${RULE}`);
  const record = owner.requirements.find(({ id }) => id === RULE);
  assert.ok(record);
  const heldCase = assertionId(owner, record);
  const results: Record<typeof outcome, AssertionResult> = {
    pass: { caseId: heldCase, outcome: "pass" as const, evidence: [{ source: "case", observation: "no expires_in" }] },
    fail: {
      caseId: heldCase,
      outcome: "fail" as const,
      detail: "expires_in present on a token with no expiration.",
      evidence: [{ source: "case", observation: "expires_in: 0" }],
    },
    error: {
      caseId: heldCase,
      outcome: "error" as const,
      reason: reason.suiteError("The token request did not complete."),
    },
    "not-run": {
      caseId: heldCase,
      outcome: "not-run" as const,
      reason: reason.input("fixture", "Not observed in this fixture."),
    },
  };
  const result = results[outcome];
  // The rerun path carries earlier results unchanged, so no target is contacted.
  const previous = cases.map(({ caseId }) => ({ caseId, results: caseId === owner.caseId ? [result] : [] }));
  const { assessment } = await assessFamiliesObserved(
    { targetId: "fixture", targetVersion: "1" } as Parameters<typeof assessFamiliesObserved>[0],
    ["authorization-server"],
    {
      capabilityAnswers: { [ITEM]: false },
      rerun: { caseIds: new Set(), previous },
    }
  );
  const assertion = [...assessment.required, ...assessment.should, ...assessment.may].find(
    ({ caseId }) => caseId === heldCase
  );
  assert.ok(assertion, `the report lists ${heldCase}`);
  return assertion;
}

for (const outcome of ["error", "fail", "pass"] as const) {
  test(`an observed ${outcome} for a worksheet-held case is reported, not replaced by the hold`, async () => {
    const assertion = await assessHeld(outcome);
    assert.equal(assertion.outcome, outcome);
  });
}

test("a worksheet-held case the run did not observe still reads as the hold", async () => {
  const assertion = await assessHeld("not-run");
  assert.equal(assertion.outcome, "not-run");
  assert.match("reason" in assertion ? assertion.reason.text : "", HOLD);
});
