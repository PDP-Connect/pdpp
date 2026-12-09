// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Tests that predate the typed record results assert a record's outcome, missing inputs and cause in the old report
// vocabulary, and the old record counts. The legacy report (`report.json`) still speaks that vocabulary until step A8,
// so these helpers read a typed record through the interim projection the legacy report itself uses. A test that
// asserts a verdict, a reason or a state of the new model reads the record directly instead.

import assert from "node:assert/strict";
import type { LegacyRecordOutcome } from "../src/report/interim-legacy.ts";
import { interimLegacyRecord } from "../src/report/interim-legacy.ts";
import type { RecordResult, SelectedRecord } from "../src/report/record-result.ts";
import type { AssessmentReport } from "../src/report/result.ts";
import { isScopedPass } from "../src/report/result.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

/** One record in the old vocabulary. A record the test looks up and does not find is a failure of the test. */
export function legacyRecord(row: RecordResult | undefined): LegacyRecordOutcome {
  assert.ok(row, "the record is in the report");
  return interimLegacyRecord(row);
}

/** A record of a role the subject does not claim was outside the old report's records. */
export const isUnclaimedRole = (row: RecordResult): boolean =>
  row.state === "not-applicable" && row.basis.code.startsWith("role:") && row.basis.code !== "role:data-holder";

/** The old in-scope records of a report: every record but those of a role the subject does not claim. */
export const inScopeRecords = (report: AssessmentReport): readonly RecordResult[] =>
  report.records.filter((row) => !isUnclaimedRole(row));

/** The old `AssessmentCounts`, derived from the typed records through the interim projection. */
export function legacyCounts(report: AssessmentReport) {
  const inScope = inScopeRecords(report);
  const legacy = inScope.map((row) => ({ row, ...interimLegacyRecord(row) }));
  const count = (outcome: string) => legacy.filter((entry) => entry.outcome === outcome).length;
  const unverified = legacy.filter((entry) => entry.outcome === "not-verified");
  const scopedPass = inScope.filter(isScopedPass).length;
  return {
    inScope: inScope.length,
    outOfScope: report.records.length - inScope.length,
    pass: count("pass") - scopedPass,
    scopedPass,
    fail: count("fail"),
    notApplicable: count("not-applicable"),
    notTested: count("not-tested"),
    optional: count("optional"),
    otherParty: count("other-party"),
    notVerified: {
      suite: unverified.filter((entry) => entry.cause === "suite").length,
      target: unverified.filter((entry) => entry.cause !== "suite").length,
    },
  };
}

/** A record the test expects to be in the selected set: narrows the union so its verdict and reasons can be read. */
export function selectedRow(row: RecordResult | undefined): SelectedRecord {
  assert.ok(row, "the record is in the report");
  assert.equal(row.state, "selected", `${row.record.id} is selected`);
  return row as SelectedRecord;
}

/** The other party's duty a record names: the role basis of a record the app owns, or the rest of a scoped duty. */
export function dutyOf(row: RecordResult | undefined) {
  if (row?.state === "not-applicable" && "duty" in row.basis) {
    return row.basis.duty;
  }
  return row?.state === "selected" ? row.scope?.remainder.duty : undefined;
}

/** The part of a shared duty the service answers for. */
export const assessedPartOf = (row: RecordResult | undefined): string | undefined =>
  row?.state === "selected" ? row.scope?.assessedPart : undefined;

/**
 * The verdict of a record whose case failed, after the level fold: a MUST or MUST NOT record Fails, a SHOULD departure
 * is a Warning, and a MAY or plain-statement record cannot Fail, so the observed behaviour is the suite's to re-file
 * under the governing MUST (an Error).
 */
export function failedCaseVerdict(recordId: string): "fail" | "warning" | "error" {
  const found = CORE_RECORDS.find(({ id }) => id === recordId);
  assert.ok(found, `${recordId} is a catalogued record`);
  switch (found.level) {
    case "must":
    case "must-not":
      return "fail";
    case "should":
    case "should-not":
      return "warning";
    default:
      return "error";
  }
}

/** The same as the old report reads it: a Warning was a `fail`, and an Error was `not-verified`. */
export const failedCaseOutcome = (recordId: string): "fail" | "not-verified" =>
  failedCaseVerdict(recordId) === "error" ? "not-verified" : "fail";
