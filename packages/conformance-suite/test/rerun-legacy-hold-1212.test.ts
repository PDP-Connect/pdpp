// H3b (1b): on a rerun, a legacy case a worksheet No now holds back gets a Not run hold. The hold is not an observation:
// it must not overwrite the error an earlier run observed for that case (read 05:58Z).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CaseResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { ALL_CASES, runAssessedSuite } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const HELD = "AS-52/representative-authority-precedes-private-review";
const HOLD = /PICS answered No for representative-approval/u;

async function rerunHeld(earlier: CaseResult["outcome"]) {
  const entry = ALL_CASES.find(({ caseId }) => caseId === HELD);
  assert.ok(entry, `${HELD} is registered`);
  const previous: CaseResult = {
    ...(entry.requirementId === undefined ? { clauseId: entry.clauseId } : { requirementId: entry.requirementId }),
    caseId: HELD,
    assertion: entry.assertion,
    durationMs: 1,
    ...(earlier === "error"
      ? { outcome: "error", reason: reason.suiteError("The request did not complete.") }
      : { outcome: "not-run", reason: reason.input("fixture", "Not observed in this fixture.") }),
  } as CaseResult;
  const adapter = new SelfTestAdapter(undefined, new Set(), { families: true });
  const { observations } = await runAssessedSuite(
    adapter,
    ALL_CASES,
    {
      capabilityAnswers: { "representative-approval": false },
      rerun: {
        caseIds: { family: new Set(), legacy: new Set([HELD]) },
        previous: { legacy: [previous], family: registeredFamilyCaseList().map(({ caseId }) => ({ caseId, results: [] })) },
        startedAt: "2026-12-12T00:00:00.000Z",
      },
    },
    true
  );
  const kept = observations.legacy.find(({ caseId }) => caseId === HELD);
  assert.ok(kept, `the carried results list ${HELD}`);
  return kept;
}

test("a worksheet hold on a rerun does not overwrite the error an earlier run observed", async () => {
  const kept = await rerunHeld("error");
  assert.equal(kept.outcome, "error");
  assert.doesNotMatch(JSON.stringify(kept), HOLD);
});

test("a worksheet hold on a rerun still replaces an earlier Not run, which observed nothing", async () => {
  const kept = await rerunHeld("not-run");
  assert.equal(kept.outcome, "not-run");
  assert.match(JSON.stringify(kept), HOLD);
});
