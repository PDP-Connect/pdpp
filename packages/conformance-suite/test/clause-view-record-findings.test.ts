// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A requirement linked to a case that judges several requirements takes its own record's result in the per-requirement report.

import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import type { RecordResult } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { reason } from "../src/report/verdict.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { ALL_CASES, runAssessedSuite } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyRecord, selectedRow } from "./legacy-record-kit.ts";

const CLAUSE = "8.16-7";
const FAMILY_CASE = "RS-16a/protected-resource-metadata-and-challenge";

test("a clause linked to a multi-record family case takes its own record's result, not the case's joined verdict", async () => {
  const clause = CLAUSE_MATRIX.find(({ clauseId }) => clauseId === CLAUSE);
  assert.ok(clause?.caseIds.includes(FAMILY_CASE), "the matrix links the clause to the family case");
  // Only the clause's own cases are run: the whole suite against the stand-in waits through real grant expiries for
  // several minutes, and nothing here reads a case the clause does not link.
  const linked = new Set(clause?.caseIds);
  const run = await runAssessedSuite(
    new SelfTestAdapter(undefined, undefined, { families: true }),
    ALL_CASES,
    {
      group: {
        family: new Set([FAMILY_CASE]),
        legacy: new Set(ALL_CASES.map(({ caseId }) => caseId).filter((caseId) => linked.has(caseId))),
      },
    },
    true
  );
  assert.ok(run.assessment);
  const report = shareableReport({ ...run.report, suite: { ...run.report.suite, revision: "fixture", dirty: false } });
  const spec = readSpecText();
  const clauseRow = (records?: readonly RecordResult[]) =>
    buildRequirementsReport(report, spec, undefined, records).must.find(({ clauseId }) => clauseId === CLAUSE);

  // The legacy run has no finding of its own for the family case, so without the assessment nothing is credited.
  assert.equal(legacyOutcomeName(clauseRow()?.result), "not-verified");

  const own = run.assessment.records.find(({ record }) => record.id === CLAUSE);
  assert.equal(legacyOutcomeName(legacyRecord(own).outcome), "pass");
  const withRecord = clauseRow(run.assessment.records);
  assert.equal(withRecord?.result, "pass");
  assert.equal(legacyOutcomeName(withRecord?.cases.find(({ caseId }) => caseId === FAMILY_CASE)?.outcome), "pass");

  // An observed failure of the record still fails the clause.
  const failing = run.assessment.records.map((row) =>
    row.record.id === CLAUSE
      ? { ...selectedRow(row), verdict: "fail" as const, reasons: [reason.violation("An observed failure.")] }
      : row
  );
  assert.equal(clauseRow(failing)?.result, "fail");
});
