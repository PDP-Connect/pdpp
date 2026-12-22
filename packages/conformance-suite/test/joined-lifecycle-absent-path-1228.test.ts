// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SelectedRecord } from "../src/report/record-result.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { contributesJoinedRow, selectJoinedRecord } from "../src/run/assessment-join.ts";

const record = requirementRecord("7.23-14");
const restore = "AS-44/D1-main-store-restore-never-revives-erased-grant";
const cannotOfferReplica = "AS-44/D1-stale-replica-never-promotes-obsolete-advance-election";
const evidence = [{ source: "fixture discovery", observation: "No replica offered." },
  { source: "fixture refusal", observation: "No replica operation available." }] as const;
const optional: SelectedRecord = {
  record, state: "selected", verdict: "not-run", evidenceMode: "observed",
  caseIds: [cannotOfferReplica], reasons: [reason.fixture("deciding-observation", "The deciding restore ran in another slice.")],
  absentPaths: [{ caseId: cannotOfferReplica, path: "replica", evidence }],
};
const pass: SelectedRecord = { record, state: "selected", verdict: "pass", evidenceMode: "observed", caseIds: [restore], reasons: [] };
const fail: SelectedRecord = {
  ...pass, verdict: "fail", reasons: [reason.violation("The restored store gave the wrong adjudicated result.")],
  violations: [{ caseId: restore, detail: "The restored store gave the wrong adjudicated result.", evidence }],
};
const rank = (verdict: string) => ["fail", "error", "not-run", "pass"].indexOf(verdict);
const pick = (...rows: SelectedRecord[]) =>
  selectJoinedRecord(rows.map((row) => ({ row, closed: false, contributes: contributesJoinedRow(row, []) })), rank);

test("joining an absent replica slice to a deciding restore preserves both kinds of evidence", () => {
  assert.deepEqual(pick(optional), optional, "no deciding observation is not a pass");
  const joined = pick(optional, pass);
  assert(joined?.state === "selected");
  assert.equal(joined.verdict, "pass");
  assert.deepEqual(joined.caseIds, [restore, cannotOfferReplica]);
  assert.deepEqual(joined.absentPaths, optional.absentPaths);
});

test("a measured restore failure stays a failure with its own evidence", () => {
  const joined = pick(optional, pass, fail);
  assert(joined?.state === "selected");
  assert.equal(joined.verdict, "fail");
  assert.deepEqual(joined.violations, fail.violations);
  assert.deepEqual(joined.absentPaths, optional.absentPaths);
});

test("a genuine unavailable restore stays undecided despite proof that an optional path is absent", () => {
  const unobserved: SelectedRecord = { ...pass, verdict: "not-run", reasons: [reason.fixture("restore-missing", "No controlled restore.")] };
  assert.deepEqual(pick(optional, unobserved), unobserved);
});
