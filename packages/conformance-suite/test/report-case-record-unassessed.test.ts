// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssertionPlanItem, AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { legacyRecord } from "./legacy-record-kit.ts";

const requirement: AssertionPlanItem["requirement"] = {
  id: "AS-9",
  role: "authorization-server",
  coreLine: 100,
  text: "The AS MUST require PAR.",
  level: "must",
  evidenceMethod: "exchange",
  trigger: { kind: "unconditional" },
};
const caseA: AssertionPlanItem = { caseId: "AS-9/a", requirement };
const caseB: AssertionPlanItem = { caseId: "AS-9/b", requirement };
const passA: AssertionResult = {
  caseId: caseA.caseId,
  outcome: "pass",
  evidence: [{ source: "PAR response", observation: "The server required PAR." }],
};
const subject = { id: "as", version: "1", limits: [] };

test("a record whose planned case has no assessed result is Not verified, never a pass", () => {
  const report = buildAssessmentReport({
    subject,
    plan: [caseA],
    results: [passA],
    inventory: { entries: [{ kind: "cases", record: requirement, cases: [caseA, caseB] }], outOfScope: [] },
  });
  const [record] = report.records;
  assert.equal(legacyRecord(record).outcome, "not-verified", JSON.stringify(record));
  assert.equal(legacyRecord(record).cause, "suite");
  assert.ok(legacyRecord(record).missingInputs.some((input) => input.includes(caseB.caseId)));
  assert.notEqual(report.exitCode, 0);
});

test("a planned case that is missing does not hide a fail already observed on the record", () => {
  const failA: AssertionResult = {
    caseId: caseA.caseId,
    outcome: "fail",
    detail: "The server accepted a plain request.",
    evidence: [{ source: "PAR response", observation: "The server accepted a plain request." }],
  };
  const report = buildAssessmentReport({
    subject,
    plan: [caseA],
    results: [failA],
    inventory: { entries: [{ kind: "cases", record: requirement, cases: [caseA, caseB] }], outOfScope: [] },
  });
  assert.equal(legacyRecord(report.records[0]).outcome, "fail");
  assert.equal(report.exitCode, 1);
});
