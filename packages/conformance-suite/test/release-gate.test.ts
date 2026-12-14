// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";

import { PENDING_SUITE_DECISIONS, releaseGatePasses, suiteOwnedGaps } from "../src/report/release-gate.ts";
import type { AssessmentReport, RecordResult } from "../src/report/result.ts";
import type { Reason, Verdict } from "../src/report/verdict.ts";
import { reason } from "../src/report/verdict.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const must = CORE_RECORDS.filter((record) => record.level === "must" && !(record.id in PENDING_SUITE_DECISIONS));
const pick = (index: number) => {
  const found = must[index];
  assert.ok(found, `catalog has MUST record ${index}`);
  return found;
};
const selected = (index: number, verdict: Verdict, reasons: readonly Reason[] = []): RecordResult => ({
  state: "selected",
  record: pick(index),
  caseIds: [],
  evidenceMode: "observed",
  reasons,
  verdict,
});
const assessment = (records: RecordResult[]) => ({ records }) as unknown as AssessmentReport;
test("a decided report passes the gate", () => {
  const gaps = suiteOwnedGaps(
    assessment([
      selected(0, "pass"),
      selected(1, "fail", [reason.violation("A duty was broken.")]),
      {
        state: "not-applicable",
        record: pick(2),
        caseIds: [],
        basis: {
          code: "capability:core-1",
          condition: { coreLine: 1, condition: "The capability is absent." },
          evidence: [{ source: "fixture", observation: "Absent." }],
          item: "core-1",
          shownBy: "declaration",
        },
      },
    ]),
    { selfTest: false }
  );
  assert.deepEqual(gaps, []);
  assert.equal(releaseGatePasses(gaps), true);
});

test("a record the suite has no case for, or whose harness failed, is a suite gap with its detail", () => {
  const gaps = suiteOwnedGaps(
    assessment([
      selected(0, "error", [reason.suiteError("No case decides this record.")]),
      { state: "uncovered", record: pick(1), caseIds: [], why: "no-case", text: "No case decides this record." },
    ]),
    { selfTest: false }
  );
  assert.deepEqual(
    gaps.map(({ recordId, reason: why }) => [recordId, why]),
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
    assessment([selected(0, "not-run", [reason.fixture("operator-x", "The operator supplied no X.")])]),
    { selfTest: false }
  );
  assert.deepEqual(gaps, []);
});

test("in the self-test the stand-in target is the suite's, so a missing input is a fixture the suite owes", () => {
  const gaps = suiteOwnedGaps(
    assessment([
      selected(0, "not-run", [reason.fixture("operator-x", "The operator supplied no X.")]),
      selected(1, "not-run", [reason.input("statement-list", "A signed statement is owed.")]),
    ]),
    { selfTest: true }
  );
  assert.deepEqual(
    gaps.map(({ recordId, reason: why }) => [recordId, why]),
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
      { state: "selected", record: split, caseIds: [], evidenceMode: "observed", reasons: [], verdict: "pass" },
    ]),
    { selfTest: false }
  );
  assert.deepEqual(
    gaps.map(({ recordId, reason: why }) => [recordId, why]),
    [["RS-23d", "pending-decision"]]
  );
});
