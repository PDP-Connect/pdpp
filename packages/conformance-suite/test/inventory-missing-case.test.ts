// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { legacyRecord } from "./legacy-record-kit.ts";

test("a planned case with no assessed result keeps its record from rolling up as a pass", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const entry = plan.entries.find((candidate) => candidate.kind === "cases");
  assert.ok(entry && entry.kind === "cases");
  const [ran] = entry.cases;
  assert.ok(ran);
  const never = { caseId: "inventory-only/never-assessed", requirement: entry.record };
  const report = buildAssessmentReport({
    subject: { id: "x", version: "1", limits: [] },
    plan: [ran],
    results: [{ caseId: ran.caseId, outcome: "pass", evidence: [{ observation: "observed", source: "test" }] }],
    inventory: { entries: [{ kind: "cases", record: entry.record, cases: [ran, never] }], outOfScope: [] },
  });
  const [record] = report.records;
  assert.equal(legacyRecord(record).outcome, "not-verified");
  assert.equal(legacyRecord(record).cause, "suite");
  assert.ok(legacyRecord(record).missingInputs.some((input) => input.includes(never.caseId)));
  assert.notEqual(report.exitCode, 0);
});
