// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: the AS-28 instant-review case stops "not run" for ever because no ordinary product route serves
// retained consent evidence, or passes the retained leg on a copy of the issued grant. The case decides the final
// review, the approval artifact, the review revision and the issued grant by exchange. The retained leg is the
// statement-scoped part of Core 7.2-14: a pass of the case leaves 7.2-14 undecided, waiting for a signed statement.

import assert from "node:assert/strict";
import { it } from "node:test";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult, EvidenceOfCondition } from "../src/report/result.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const evidence: EvidenceOfCondition = [
  { source: "case/a", observation: "The server answered as the clause requires." },
];
const INSTANT = "AS-28/instant-review-and-artifact-preserve-exact-boundaries";
const RETAINED_BINDINGS = "7.2-14";

function legacyItems() {
  const record = CORE_RECORDS.find(({ id }) => id === RETAINED_BINDINGS);
  assert.ok(record);
  const plan = buildAssessmentPlan({ roles: [record.role], records: [record], cases: [], notTested: [] });
  const items = plan.cases.filter(({ legacy }) => legacy?.caseId.endsWith(INSTANT));
  return { plan, items, record };
}

it("the retained leg of the instant-review case is a statement-scoped part of 7.2-14, not an exchange verdict", () => {
  const { plan, items, record } = legacyItems();
  assert.equal(items.length, 1, "the case is linked once to the retained-bindings record");
  assert.equal(items[0]?.legacy?.partial?.scope, "statement");
  const passed: AssertionResult[] = plan.cases.map(({ caseId }) => ({ caseId, outcome: "pass", evidence }));
  const report = assessPlan({ subject: { id: "s", version: "1", limits: [] }, plan, results: passed });
  const mine = report.required.filter(({ requirement }) => requirement.id === record.id);
  const residue = mine.find(({ caseId }) => caseId === items[0]?.caseId);
  assert.ok(residue && residue.outcome === "not-run", "a passing case leaves the retained leg undecided");
  assert.equal(residue.reason.code, `input:statement-list`);
  assert.ok("observedPass" in residue && residue.observedPass === true);
});

it("a failing instant-review case still fails the record: a statement never hides an observed failure", () => {
  const { plan, items, record } = legacyItems();
  const failed: AssertionResult[] = plan.cases.map(({ caseId }) =>
    caseId === items[0]?.caseId
      ? { caseId, outcome: "fail", detail: "The issued grant changed the date-time bound.", evidence }
      : { caseId, outcome: "pass", evidence }
  );
  const report = assessPlan({ subject: { id: "s", version: "1", limits: [] }, plan, results: failed });
  const fails = report.required.filter(
    ({ requirement, caseId }) => requirement.id === record.id && caseId === items[0]?.caseId
  );
  assert.equal(fails[0]?.outcome, "fail");
});
