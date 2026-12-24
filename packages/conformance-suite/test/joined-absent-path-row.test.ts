// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Joining the parts of one run: a part that only measured an absent path leaves the record to the part that decided it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecordResult } from "../src/report/record-result.ts";
import type { AssessedAssertion } from "../src/report/result.ts";
import { contributesJoinedRow, measuredAbsentRow } from "../src/run/assessment-join.ts";

const row = (code: string, absentPaths: readonly unknown[]) =>
  ({
    state: "selected",
    verdict: "not-run",
    record: { id: "7.23-3", role: "authorization-server" },
    caseIds: ["7.23-3/absent-path"],
    reasons: [{ code, text: "synthetic" }],
    absentPaths,
  }) as unknown as RecordResult;

test("an absent-path placeholder does not outvote the part that decided the record", () => {
  assert.equal(contributesJoinedRow(row("fixture:deciding-observation", [{}]), []), false);
});

test("any other not-run reason still stands in the joined report", () => {
  assert.equal(contributesJoinedRow(row("fixture:held-data", [{}]), []), true);
  assert.equal(contributesJoinedRow(row("fixture:deciding-observation", []), []), true);
});

const TRIGGER_CASE = "RS-3/D1a-no-positive-cache-authorizes-after-revocation";
const outcome = (caseId: string, result: string, absentPath = false) =>
  ({ caseId, outcome: result, ...(absentPath ? { absentPath: {} } : {}) }) as unknown as AssessedAssertion;
const candidate = (state: string, verdict: string, id = "7.23-8") => ({
  row: { state, verdict, record: { id, role: "resource-server" }, caseIds: [TRIGGER_CASE] } as unknown as RecordResult,
  closed: false,
  contributes: true,
});

test("a part that measured the record's own trigger absent decides it over a part that ran nothing, in either order", () => {
  const absent = candidate("not-applicable", "not-applicable");
  const open = candidate("selected", "not-run");
  const results = [outcome("RS-3/other", "not-run"), outcome(TRIGGER_CASE, "not-applicable")];
  assert.equal(measuredAbsentRow([absent, open], results), absent.row);
  assert.equal(measuredAbsentRow([open, absent], [...results].reverse()), absent.row);
});

test("a failure in any part stands against a measured absence", () => {
  const rows = [candidate("not-applicable", "not-applicable"), candidate("selected", "fail")];
  assert.equal(measuredAbsentRow(rows, [outcome(TRIGGER_CASE, "not-applicable"), outcome("RS-3/other", "fail")]), undefined);
});

test("only the case the clause names, measuring the trigger itself, gives that answer", () => {
  const rows = [candidate("not-applicable", "not-applicable"), candidate("selected", "not-run")];
  assert.equal(measuredAbsentRow(rows, [outcome("RS-3/other", "not-applicable")]), undefined);
  assert.equal(measuredAbsentRow(rows, [outcome(TRIGGER_CASE, "not-applicable", true)]), undefined);
  assert.equal(measuredAbsentRow([candidate("selected", "not-run")], [outcome(TRIGGER_CASE, "not-applicable")]), undefined);
  const unnamed = [candidate("not-applicable", "not-applicable", "7.23-3")];
  assert.equal(measuredAbsentRow(unnamed, [outcome(TRIGGER_CASE, "not-applicable")]), undefined);
});
