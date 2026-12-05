// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectReportClassification } from "../src/report/classification.ts";
import { ALL_CASES } from "../src/suite.ts";

const [registered, other] = ALL_CASES;
const migratedStatus = (document: object) =>
  inspectReportClassification(Buffer.from(JSON.stringify({ kind: "migrated-legacy-assessment", ...document })))
    .checks[0]?.status;
const passRow = (caseId: string) => ({ caseId, legacyOutcome: "pass", outcome: "pass" });

test("a migrated legacy inspection fails a row, tally or exit code a real import could not have produced", () => {
  assert.ok(registered && other);
  const good = { rows: [passRow(registered.caseId)], legacyTallies: { pass: 1 }, exitCode: 2 };
  assert.equal(migratedStatus(good), "pass", "the control passes");
  // A tally for an outcome the rows carry must be present and exact.
  assert.equal(migratedStatus({ ...good, legacyTallies: {} }), "fail");
  assert.equal(migratedStatus({ ...good, legacyTallies: { pass: 1, fail: 0 }, exitCode: 2 }), "pass");
  assert.equal(migratedStatus({ ...good, legacyTallies: { pass: 1 } }), "fail", "an omitted zero tally is invalid");
  assert.equal(migratedStatus({ ...good, legacyTallies: { skip: 1 } }), "fail");
  // The exit code of a migrated file is never complete and is a number.
  for (const exitCode of [undefined, "0", "2", 0, null, 3, 1.5]) {
    assert.equal(migratedStatus({ ...good, exitCode }), "fail", String(exitCode));
  }
  // A failing row carries exit code 1.
  const failing = {
    rows: [{ caseId: registered.caseId, legacyOutcome: "fail", outcome: "fail" }],
    legacyTallies: { fail: 1 },
  };
  assert.equal(migratedStatus({ ...failing, exitCode: 1 }), "pass");
  assert.equal(migratedStatus({ ...failing, exitCode: 2 }), "fail");
  // A row names a case this suite registers, or the neutral label an unregistered one is given.
  assert.equal(migratedStatus({ ...good, rows: [passRow("invented/x")] }), "fail");
  assert.equal(migratedStatus({ ...good, rows: [passRow("unregistered-case-0001")] }), "pass");
  assert.equal(migratedStatus({ ...good, rows: [{ ...passRow("unregistered-case-0001"), inSuite: true }] }), "fail");
});
