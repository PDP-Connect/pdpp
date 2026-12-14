// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { CORE_CLIENT_DUTIES } from "../src/requirements/other-party.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { assessedPartOf, dutyOf, failedCaseOutcome, legacyRecord } from "./legacy-record-kit.ts";

// Core line 2669 (case P3, Narrowing): "G answers `erase`, and the client deletes its G copy." The first half is the
// authorization server's and the narrowing case observes it; the deletion, and "Relabeling an old G acquisition never
// evades its instruction", are the client's. "Choosing not to reacquire does not fail this case" states no duty.
const ANSWERS_ERASE = /answers `erase`/u;
const NARROWING = "AS-46/P3-narrowing-erases-old-grant-and-binds-new-fields@P3-2";
const subject = { id: "authorization server", version: "1", limits: [] };
const evidence = [{ source: "fixture", observation: "observed" }] as const;
const assess = (results: readonly AssertionResult[]) =>
  assessPlan({ subject, plan: buildAssessmentPlan({ roles: ["authorization-server"] }), results });
const row = (report: ReturnType<typeof assess>, id: string) => {
  const found = report.records.find(({ record }) => record.id === id);
  assert.ok(found, id);
  return found;
};

test("P3-2, P3-4 and P3-5 each have a stated place under the authorization-server role, citing Core line 2669", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const kind = (id: string) => plan.entries.find(({ record }) => record.id === id)?.kind;
  assert.equal(kind("P3-2"), "scoped");
  assert.equal(kind("P3-4"), "declared");
  assert.equal(kind("P3-5"), "not-tested");
  for (const id of ["P3-2", "P3-4"]) {
    assert.deepEqual(CORE_CLIENT_DUTIES[id]?.coreLines, ["2669"], id);
    assert.equal(CORE_RECORDS.find((record) => record.id === id)?.coreLine, 2669);
  }
});

test("the authorization server's half of P3-2 stays observed and the client's half is named, not passed", () => {
  const passing = row(assess([{ caseId: NARROWING, outcome: "pass", evidence }]), "P3-2");
  assert.equal(legacyRecord(passing).outcome, "pass");
  assert.equal(dutyOf(passing)?.coreLines[0], "2669");
  assert.match(assessedPartOf(passing) ?? "", ANSWERS_ERASE);
  const failing = row(assess([{ caseId: NARROWING, outcome: "fail", detail: "G still permitted.", evidence }]), "P3-2");
  assert.equal(legacyRecord(failing).outcome, failedCaseOutcome("P3-2"));
  const unobserved = row(
    assess([
      {
        caseId: NARROWING,
        outcome: "not-run",
        reason: reason.fixture("normal-owner-narrowing-flow", "A normal owner narrowing flow"),
      },
    ]),
    "P3-2"
  );
  assert.equal(legacyOutcomeName(legacyRecord(unobserved).outcome), "not-verified");
  assert.equal(legacyRecord(unobserved).cause, "target");
});

test("P3-4 is the client's duty: other party, never a pass, never a suite gap", () => {
  const report = assess([]);
  const p34 = row(report, "P3-4");
  assert.equal(legacyRecord(p34).outcome, "other-party");
  assert.equal(dutyOf(p34)?.coreLines[0], "2669");
  assert.equal(dutyOf(p34)?.dataHolder, "the client that holds the data");
  assert.equal(legacyRecord(row(report, "P3-5")).outcome, "not-tested");
});

test("a client under test is unaffected: the client's own P3 record keeps its case", () => {
  const plan = buildAssessmentPlan({ roles: ["client"] });
  assert.equal(plan.entries.find(({ record }) => record.id === "P3-3")?.kind, "cases");
  assert.equal(
    plan.entries.some(({ record }) => ["P3-2", "P3-4", "P3-5"].includes(record.id)),
    false
  );
});
