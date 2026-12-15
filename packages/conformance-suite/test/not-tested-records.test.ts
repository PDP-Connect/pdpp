// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAssessmentText } from "../src/report/assessment-text.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { suiteOwnedGaps } from "../src/report/release-gate.ts";
import { NOT_TESTED_DIRECTLY, REQUIREMENT_WORD, statesRequirement } from "../src/requirements/not-tested.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { legacyCounts, legacyRecord } from "./legacy-record-kit.ts";

const subject = { id: "fake adapter", version: "0", limits: [] };
const AS = "authorization-server" as const;
const CORE_LINE_2669 = /NOT TESTED DIRECTLY · P3-5 · Core line 2669/u;
const NOT_TESTED_COUNT = /1 stating no duty/u;
const REQUIRED_KEYWORD_FAILURE = /states a requirement/u;
const ASSERTED_BY_CASE = /asserted by a case/u;
const UNKNOWN_RECORD = /names no Core record/u;
const NO_REASON = /has no reason/u;
const RS = "resource-server" as const;
const recordById = (id: string) => {
  const record = CORE_RECORDS.find((candidate) => candidate.id === id);
  assert.ok(record, `no Core record ${id}`);
  return record;
};

test("every listed record is a Core statement with no requirement word", () => {
  assert.ok(NOT_TESTED_DIRECTLY.length > 0);
  for (const { id, reason, negated, maintainers } of NOT_TESTED_DIRECTLY) {
    if (maintainers === true) {
      continue;
    }
    const record = recordById(id);
    assert.equal(record.level, "normative-statement", `${id} carries a requirement level`);
    assert.equal(statesRequirement(record.text, negated === true), false, `${id} states a requirement: ${record.text}`);
    // The allowance is for a stated absence of a duty only: without it the record's word still trips the guard.
    assert.equal(
      negated === true,
      REQUIREMENT_WORD.test(record.text),
      `${id} sets negated only for a required-word text`
    );
    assert.ok(reason.trim().length > 0, `${id} has no reason`);
  }
});

test("a listed record gets its own kind with its reason, never Pass or Fail, and is not a suite gap", () => {
  const plan = buildAssessmentPlan({ roles: [AS] });
  const without = buildAssessmentPlan({ roles: [AS], notTested: [] });
  const entry = plan.entries.find(({ record }) => record.id === "P3-5");
  assert.ok(entry && entry.kind === "not-tested");
  assert.equal(entry.reason, NOT_TESTED_DIRECTLY.find(({ id }) => id === "P3-5")?.reason);

  const report = assessPlan({ subject, plan, results: [] });
  const withoutTable = assessPlan({ subject, plan: without, results: [] });
  // P3-5 is the one listed record the authorization-server plan carries.
  assert.equal(legacyCounts(report).notTested, 1);
  assert.equal(legacyCounts(report).notVerified.suite, legacyCounts(withoutTable).notVerified.suite - 1);
  assert.equal(legacyCounts(report).pass + legacyCounts(report).fail, 0);
  const row = report.records.find(({ record }) => record.id === "P3-5");
  assert.equal(legacyRecord(row).outcome, "not-tested");
  assert.ok(row?.state === "uncovered" && row.why === "no-duty");
  assert.deepEqual(legacyRecord(row).missingInputs, []);
});

test("the plan refuses a listed record that states a requirement", () => {
  assert.throws(
    () => buildAssessmentPlan({ roles: [RS], notTested: [{ id: "8.5-3", reason: "Defined term." }] }),
    REQUIRED_KEYWORD_FAILURE
  );
});

test("the plan refuses a listed record that a case asserts", () => {
  const item = { caseId: "synthetic-case", requirement: recordById("P3-5") };
  assert.throws(() => buildAssessmentPlan({ roles: [AS], cases: [item] }), ASSERTED_BY_CASE);
});

test("the plan refuses an unknown id and an empty reason", () => {
  assert.throws(
    () => buildAssessmentPlan({ roles: [AS], notTested: [{ id: "no-such-record", reason: "x" }] }),
    UNKNOWN_RECORD
  );
  assert.throws(() => buildAssessmentPlan({ roles: [AS], notTested: [{ id: "P3-5", reason: "  " }] }), NO_REASON);
});

test("the report text shows the reason for a not-tested record", () => {
  const report = assessPlan({ subject, plan: buildAssessmentPlan({ roles: [AS] }), results: [] });
  const text = renderAssessmentText(report);
  const reason = NOT_TESTED_DIRECTLY.find(({ id }) => id === "P3-5")?.reason ?? "";
  assert.match(text, CORE_LINE_2669);
  assert.ok(text.includes(`  Reason: ${reason}`));
  assert.match(text, NOT_TESTED_COUNT);
});

test("a negated requirement word passes only for a stated absence, and any other word still states a duty", () => {
  assert.equal(statesRequirement("While no held data remains, no attempt is required.", true), false);
  assert.equal(statesRequirement("While no held data remains, no attempt is required.", false), true);
  assert.equal(statesRequirement("No attempt is required, but the client MUST report.", true), true);
  assert.equal(statesRequirement("An attempt is required.", true), true);
});

// The five records that were once listed as holding no test now have one (the RS-26 projection-meaning case and the
// authorization family's purpose case), so none may come back to the list without that case being removed.
const NOW_TESTED = ["4.3-7", "4.3-8", "8.L2427a", "RS-26b", "7-1382-4"] as const;

test("a record with a case of its own is not on the not-tested list", () => {
  for (const id of NOW_TESTED) {
    assert.ok(!NOT_TESTED_DIRECTLY.some((listed) => listed.id === id), `${id} is listed as holding no test`);
  }
  assert.ok(!NOT_TESTED_DIRECTLY.some(({ maintainers }) => maintainers === true));
});

test("a maintainers' entry is uncovered with the list as its reason, and the plan refuses one that a case asserts", () => {
  const listed = [{ id: "4.3-7", maintainers: true as const, reason: "Held out by maintainers-list-1211.md." }];
  const plan = buildAssessmentPlan({ roles: [RS], notTested: listed });
  const entry = plan.entries.find(({ record }) => record.id === "4.3-7");
  assert.ok(entry && entry.kind === "not-tested");
  const row = assessPlan({ subject, plan, results: [] }).records.find(({ record }) => record.id === "4.3-7");
  assert.ok(row?.state === "uncovered" && row.why === "no-duty");
  const item = { caseId: "synthetic-case", requirement: recordById("4.3-7") };
  assert.throws(() => buildAssessmentPlan({ roles: [RS], cases: [item], notTested: listed }), ASSERTED_BY_CASE);
  assert.throws(
    () => buildAssessmentPlan({ roles: [RS], notTested: [{ id: "4.3-7", maintainers: true, reason: "Waiting." }] }),
    /point at the maintainers' list/u
  );
});
