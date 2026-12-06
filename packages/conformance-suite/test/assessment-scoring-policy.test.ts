// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssertionPlanItem, AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";

const subject = { id: "fixture", version: "1", limits: [] };
const evidence = [{ source: "fixture", observation: "A controlled response was decoded." }] as const;
const base = {
  coreLine: 1,
  evidenceMethod: "exchange",
  id: "contract",
  role: "authorization-server",
  text: "Synthetic duty",
  trigger: { kind: "unconditional" },
} as const;

function item(
  caseId: string,
  level: AssertionPlanItem["requirement"]["level"],
  evidenceMethod: AssertionPlanItem["requirement"]["evidenceMethod"] = "exchange"
): AssertionPlanItem {
  return { caseId, requirement: { ...base, evidenceMethod, id: caseId, level } };
}

test("permissions and recommendations without justification are not conformance failures", () => {
  const plan = [item("may", "may"), item("should", "should"), item("should-not", "should-not")];
  const results: AssertionResult[] = plan.map(({ caseId }) => ({
    caseId,
    detail: "Fixture response differed.",
    evidence,
    outcome: "fail",
  }));
  const report = buildAssessmentReport({ subject, plan, results });
  assert.ok(report.records.every(({ outcome }) => outcome === "not-verified"));
  assert.deepEqual(report.scored, { applicable: 0, failed: 0, passed: 0, unverified: 0, notApplicable: 0 });
});

test("scored denominator excludes signed slots, permissions, and recommendations", () => {
  const plan = [
    item("ordinary", "must"),
    item("signed", "must", "signed-statement"),
    item("may", "may"),
    item("should", "should"),
  ];
  const results: AssertionResult[] = plan.map(({ caseId }) => ({ caseId, evidence, outcome: "pass" }));
  const report = buildAssessmentReport({ subject, plan, results });
  assert.equal(report.records.length, 4);
  assert.equal(report.records.find(({ record }) => record.id === "signed")?.outcome, "not-verified");
  assert.deepEqual(report.scored, { applicable: 1, failed: 0, passed: 1, unverified: 0, notApplicable: 0 });
});

test("a decoded failure for a required executable duty still fails the assessment", () => {
  const plan = [item("ordinary", "must")];
  const report = buildAssessmentReport({
    subject,
    plan,
    results: [{ caseId: "ordinary", detail: "Observed wrong value.", evidence, outcome: "fail" }],
  });
  assert.equal(report.exitCode, 1);
  assert.equal(report.scored?.failed, 1);
});
