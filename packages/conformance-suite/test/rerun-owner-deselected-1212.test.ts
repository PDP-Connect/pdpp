// H3b (1): on a rerun, a family case whose every record a worksheet No holds back is not run under the plan. What an
// earlier run observed for it is still carried, so the worksheet hold cannot replace an observed error (read 05:58Z).
import assert from "node:assert/strict";
import { test } from "node:test";
import { assertionId } from "../src/harness/runner.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { assessFamiliesObserved } from "../src/suite.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const OWNER = "S10-revocation-10/token-family-advertised-revocation-endpoint";
const HOLD = /PICS answered No for token-revocation/u;

async function assessHeldOwner(rerunIds: ReadonlySet<string>) {
  const cases = registeredFamilyCaseList();
  const owner = cases.find(({ caseId }) => caseId === OWNER);
  assert.ok(owner, `${OWNER} is registered`);
  assert.equal(owner.requirements.length, 1, "every record of the owner is held by the one answer");
  const heldCase = assertionId(owner, owner.requirements[0]!);
  const error: AssertionResult = {
    caseId: heldCase,
    outcome: "error",
    reason: reason.suiteError("The revocation request did not complete."),
  };
  const previous = cases.map(({ caseId }) => ({ caseId, results: caseId === OWNER ? [error] : [] }));
  const { assessment } = await assessFamiliesObserved(
    { targetId: "fixture", targetVersion: "1" } as Parameters<typeof assessFamiliesObserved>[0],
    ["authorization-server"],
    { capabilityAnswers: { "token-revocation": false }, rerun: { caseIds: rerunIds, previous } }
  );
  const row = [...assessment.required, ...assessment.should, ...assessment.may].find(({ caseId }) => caseId === heldCase);
  assert.ok(row, `the report lists ${heldCase}`);
  return row;
}

test("a carried error of a wholly held family case is reported, not replaced by the hold", async () => {
  const row = await assessHeldOwner(new Set());
  assert.equal(row.outcome, "error");
  assert.doesNotMatch(JSON.stringify(row), HOLD);
});

test("a wholly held family case asked for again keeps the earlier error: the plan cannot run it", async () => {
  const row = await assessHeldOwner(new Set([OWNER]));
  assert.equal(row.outcome, "error");
  assert.doesNotMatch(JSON.stringify(row), HOLD);
});
