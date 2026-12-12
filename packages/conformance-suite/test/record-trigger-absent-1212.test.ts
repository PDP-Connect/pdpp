// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The record view of ClauseEntry.triggerAbsentCaseIds (pattern: requirements-report.test.ts, "a case that measured the
// trigger absent decides the record Not applicable despite a distinct partial").

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssertionPlanItem, AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import type { CoreCondition } from "../src/requirements/catalog.ts";
import { clauseById } from "../src/requirements/matrix.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const clause = clauseById("7.23-8");
const record = CORE_RECORDS.find(({ id }) => id === "7.23-8");

function assess(other: "not-run" | "error" | "fail", triggerOutcome: "not-applicable" | "pass" = "not-applicable") {
  assert.ok(clause && record);
  const [trigger] = clause.triggerAbsentCaseIds ?? [];
  assert.ok(trigger);
  const plan: AssertionPlanItem[] = clause.caseIds.map((legacyId) => ({
    caseId: `${legacyId}@${record.id}`,
    requirement: record,
    legacy: { caseId: legacyId, ...(clause.partial?.["resource-server"] && { partial: clause.partial["resource-server"] }) },
  }));
  const results: AssertionResult[] = plan.map(({ caseId, legacy }) => {
    if (legacy?.caseId === trigger && triggerOutcome === "not-applicable") {
      return {
        caseId,
        outcome: "not-applicable",
        condition: record.trigger as CoreCondition,
        evidence: [{ source: "Reads of a just-revoked grant", observation: "Every read was refused at once." }],
      };
    }
    if (legacy?.caseId === trigger || other === "error") {
      return { caseId, outcome: "error", reason: reason.suiteError("A distinct observation") };
    }
    return other === "fail"
      ? { caseId, outcome: "fail", detail: "A rolled-back clock extended the cache.", evidence: [{ source: "s", observation: "o" }] }
      : { caseId, outcome: "not-run", reason: reason.control("rs.controls.holdNextPositive", "A held answer") };
  });
  const report = buildAssessmentReport({ subject: { id: "rs", version: "1", limits: [] }, plan, results });
  return report.records.find((row) => row.record.id === "7.23-8");
}

test("7.23-8: a case that measured the trigger absent makes the record Not applicable, whatever the others did", () => {
  for (const other of ["not-run", "error"] as const) {
    const row = assess(other);
    assert.equal(row?.state, "not-applicable", other);
    assert.equal(row?.state === "not-applicable" && row.basis.code.startsWith("capability:"), true);
  }
});

test("7.23-8: a failing case still fails the record; without the measured absence the record stays undecided", () => {
  const failed = assess("fail");
  assert.equal(failed?.state === "selected" && failed.verdict, "fail");
  const unmeasured = assess("not-run", "pass");
  assert.equal(unmeasured?.state === "selected" && unmeasured.verdict, "error");
});
