// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";

import { PENDING_SUITE_DECISIONS, releaseGatePasses, suiteOwnedGaps } from "../src/report/release-gate.ts";
import type { AssessmentReport, RecordAssessment } from "../src/report/result.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const must = CORE_RECORDS.filter((record) => record.level === "must" && !(record.id in PENDING_SUITE_DECISIONS));
const pick = (index: number) => {
  const found = must[index];
  assert.ok(found, `catalog has MUST record ${index}`);
  return found;
};
const row = (index: number, rest: Partial<RecordAssessment>): RecordAssessment =>
  ({
    record: pick(index),
    basis: "cases",
    caseIds: [],
    missingInputs: [],
    outcome: "pass",
    ...rest,
  }) as RecordAssessment;
const assessment = (records: RecordAssessment[]) => ({ records }) as unknown as AssessmentReport;

test("a decided report passes the gate", () => {
  const gaps = suiteOwnedGaps(
    assessment([row(0, {}), row(1, { outcome: "fail" }), row(2, { outcome: "not-applicable" })]),
    { selfTest: false }
  );
  assert.deepEqual(gaps, []);
  assert.equal(releaseGatePasses(gaps), true);
});

test("a record the suite has no case for, or whose harness failed, is a suite gap with its detail", () => {
  const gaps = suiteOwnedGaps(
    assessment([
      row(0, { outcome: "not-verified", cause: "suite", missingInputs: ["No case decides this record."] }),
      row(1, { outcome: "not-verified", basis: "no-case" }),
    ]),
    { selfTest: false }
  );
  assert.deepEqual(
    gaps.map(({ recordId, reason }) => [recordId, reason]),
    [
      [pick(0).id, "suite-gap"],
      [pick(1).id, "suite-gap"],
    ]
  );
  assert.equal(gaps[0]?.detail, "No case decides this record.");
  assert.equal(releaseGatePasses(gaps), false);
});

test("an input the product did not supply is the product's, not the suite's, in a product report", () => {
  const gaps = suiteOwnedGaps(
    assessment([row(0, { outcome: "not-verified", cause: "target", missingInputs: ["The operator supplied no X."] })]),
    { selfTest: false }
  );
  assert.deepEqual(gaps, []);
});

test("in the self-test the stand-in target is the suite's, so a missing input is a fixture the suite owes", () => {
  const gaps = suiteOwnedGaps(
    assessment([
      row(0, { outcome: "not-verified", cause: "target", missingInputs: ["The operator supplied no X."] }),
      row(1, { outcome: "not-verified", cause: "target", basis: "signed-statement" }),
    ]),
    { selfTest: true }
  );
  assert.deepEqual(
    gaps.map(({ recordId, reason }) => [recordId, reason]),
    [[pick(0).id, "suite-fixture"]]
  );
});

test("a record that waits on a suite decision is listed whatever its outcome, and each names a real record", () => {
  for (const id of Object.keys(PENDING_SUITE_DECISIONS)) {
    assert.ok(
      CORE_RECORDS.some((record) => record.id === id),
      id
    );
  }
  const split = CORE_RECORDS.find((record) => record.id === "RS-23d");
  assert.ok(split);
  const gaps = suiteOwnedGaps(
    assessment([
      { record: split, basis: "cases", caseIds: [], missingInputs: [], outcome: "pass" } as RecordAssessment,
    ]),
    { selfTest: false }
  );
  assert.deepEqual(
    gaps.map(({ recordId, reason }) => [recordId, reason]),
    [["RS-23d", "pending-decision"]]
  );
});
