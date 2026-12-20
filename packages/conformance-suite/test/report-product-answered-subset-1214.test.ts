// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { familyPlanItems } from "../src/harness/runner.ts";
import { assessmentView } from "../src/report/assessment-view.ts";
import { renderAssessmentText } from "../src/report/assessment-text.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const evidence = [{ source: "s", observation: "o" }] as const;

function report() {
  const [first, second] = TOKEN_LIFECYCLE_CASES.filter(({ requirements }) => requirements.length === 1);
  assert.ok(first && second);
  const plan = buildAssessmentPlan({
    roles: ["authorization-server"],
    cases: [...familyPlanItems(first), ...familyPlanItems(second)],
  });
  const results: AssertionResult[] = [
    { caseId: first.caseId, outcome: "not-run", reason: reason.productAnswered("issueGrant", "The product refused the grant."), evidence },
    { caseId: second.caseId, outcome: "not-run", reason: reason.fixture("missing-fixture-control", "No control."), evidence },
  ];
  return assessPlan({ subject: { id: "t", version: "1", limits: [] }, plan, results });
}

test("every not-run count is printed beside the number of those where the product refused a setup step", () => {
  const assessed = report();
  const view = assessmentView(assessed);
  const notRun = view.scope.selected["not-run"];
  assert.ok(notRun > 1);
  assert.equal(view.scope.selectedNotRunProductAnswered, 1);
  const role = view.roles.find(({ role }) => role === "authorization-server");
  assert.ok((role?.counts.notRun ?? 0) > 1);
  assert.equal(role?.counts.notRunProductAnswered, 1);
  const text = renderAssessmentText(assessed);
  assert.match(text, new RegExp(`${notRun} not run \\(1 of them where the product refused a setup step\\)`, "u"));
  assert.match(text, new RegExp(`not run ${role?.counts.notRun} \\(1 of them where the product refused a setup step\\)`, "u"));
});
