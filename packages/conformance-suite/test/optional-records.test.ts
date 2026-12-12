// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A MAY record with no case is optional: shown, counted, never Pass, never a suite gap, never a blocker.
//
// Protected risk: the report listed every MAY record without a case as a suite gap, so the permissions Core states
// for a client, an AS or an RS read as missing work, and a suite could not reach zero gaps without writing a case
// for something no target can fail.

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAssessmentText } from "../src/report/assessment-text.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { RequirementRecord } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { legacyCounts, legacyRecord } from "./legacy-record-kit.ts";

const subject = { id: "fake adapter", version: "0", limits: [] };
const ROLES = ["client", "authorization-server", "resource-server"] as const;
const OPTIONAL_LINE = /OPTIONAL · client · \S+ · Core line \d+/u;
/** A copy under an id no clause-matrix row uses, so no legacy case can decide it. */
const synthetic = (id: string, level: RequirementRecord["level"]): RequirementRecord => ({
  ...record(
    (candidate) =>
      candidate.role === "client" && candidate.level === level && candidate.evidenceMethod !== "signed-statement"
  ),
  id,
});
const record = (predicate: (candidate: RequirementRecord) => boolean) => {
  const found = CORE_RECORDS.find(predicate);
  assert.ok(found);
  return found;
};

test("a MAY record with no case is optional in every role, never a suite gap", () => {
  for (const role of ROLES) {
    const may: RequirementRecord = { ...synthetic("T-may", "may"), role };
    const plan = buildAssessmentPlan({ roles: [role], records: [may], cases: [], notTested: [] });
    assert.deepEqual(
      plan.entries.map(({ kind }) => kind),
      ["optional"],
      `${role} ${may.id}`
    );
  }
});

test("a case for a MAY record replaces the optional entry, and a MUST record with no case stays a suite gap", () => {
  const may = synthetic("T-may", "may");
  const must = synthetic("T-must", "must");
  const withCase = buildAssessmentPlan({
    roles: ["client"],
    records: [may, must],
    cases: [{ caseId: "synthetic-case", requirement: may }],
    notTested: [],
  });
  assert.deepEqual(
    withCase.entries.map(({ kind }) => kind),
    ["cases", "gap"]
  );
});

test("the report shows the optional records in its counts and text and never as a Pass or a gap", () => {
  const may = synthetic("T-may", "may");
  const must = synthetic("T-must", "must");
  const plan = buildAssessmentPlan({
    roles: ["client"],
    records: [may, must],
    cases: [{ caseId: "must-case", requirement: must }],
    notTested: [],
  });
  const report = assessPlan({
    subject,
    plan,
    results: [
      { caseId: "must-case", outcome: "pass", evidence: [{ source: "peer log", observation: "The duty held." }] },
    ],
  });
  assert.equal(legacyCounts(report).optional, 1);
  assert.equal(legacyCounts(report).pass, 1);
  assert.equal(legacyCounts(report).notVerified.suite + legacyCounts(report).notVerified.target, 0);
  const row = report.records.find((entry) => entry.record.id === may.id);
  assert.equal(legacyRecord(row).outcome, "optional");
  assert.ok(row?.state === "uncovered" && row.why === "permission");
  assert.deepEqual(legacyRecord(row).missingInputs, []);
  // Optional never blocks: every required record passed, so the exit code is clean.
  assert.equal(report.exitCode, 0);
  const text = renderAssessmentText(report);
  assert.match(text, OPTIONAL_LINE);
  assert.ok(text.includes("Optional (MAY) records with no case: 1"));
});

test("an observed failure of a required record still fails the report beside an optional one", () => {
  const may = synthetic("T-may", "may");
  const must = synthetic("T-must", "must");
  const plan = buildAssessmentPlan({
    roles: ["client"],
    records: [may, must],
    cases: [{ caseId: "must-case", requirement: must }],
    notTested: [],
  });
  const report = assessPlan({
    subject,
    plan,
    results: [
      {
        caseId: "must-case",
        outcome: "fail",
        detail: "The duty was broken.",
        evidence: [{ source: "peer log", observation: "Observed." }],
      },
    ],
  });
  assert.equal(report.exitCode, 1);
  assert.equal(legacyCounts(report).optional, 1);
});
