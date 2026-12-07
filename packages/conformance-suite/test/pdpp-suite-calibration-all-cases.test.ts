// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Calibration guard over every registered case.
//
// Protected risk: a registered case whose pass is trusted without a recorded
// proof that it can fail. A case with no fault, or a fault row with no recorded
// calibration result, lets a green report stand for a check that was never
// shown to discriminate. The calibration run (35 proof-bearing test files,
// 1780 tests) passes on its clean stand-in and fails on each listed fault; the
// ledger records that result per case, and this test keeps the ledger complete.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { it } from "node:test";
import { ALL_CASES } from "../src/suite.ts";
import { CALIBRATION_LEDGER } from "./fixtures/calibration-ledger.ts";
import { BESPOKE_PROOFS } from "./fixtures/proof-registry.ts";

const registered = ALL_CASES.map((c) => c.caseId);

it("every registered case has exactly one calibration ledger row", () => {
  const counts = new Map<string, number>();
  for (const row of CALIBRATION_LEDGER) {
    counts.set(row.caseId, (counts.get(row.caseId) ?? 0) + 1);
  }
  const unrecorded = registered.filter((id) => !counts.has(id));
  const duplicated = [...counts].filter(([, n]) => n !== 1).map(([id]) => id);
  assert.deepEqual(
    unrecorded,
    [],
    `${unrecorded.length} registered cases have no calibration row:\n${unrecorded.join("\n")}`
  );
  assert.deepEqual(duplicated, [], `Calibration rows duplicated or stray: ${duplicated.join(", ")}`);
});

it("every ledger row names a registered case", () => {
  const known = new Set(registered);
  const stray = CALIBRATION_LEDGER.map((r) => r.caseId).filter((id) => !known.has(id));
  assert.deepEqual(stray, [], `Ledger rows for unregistered cases: ${stray.join(", ")}`);
});

it("every ledger row has a fault and a recorded pass-clean / fail-faulted result", () => {
  const faultless = CALIBRATION_LEDGER.filter(
    (r) => r.faults.length === 0 || r.faults.some((f) => f.trim() === "")
  ).map((r) => r.caseId);
  assert.deepEqual(faultless, [], `Cases with no fault: ${faultless.join(", ")}`);
  const notCalibrated = CALIBRATION_LEDGER.filter((r) => r.result !== "pass-clean-fail-faulted").map((r) => r.caseId);
  assert.deepEqual(notCalibrated, [], `Cases without a recorded calibration result: ${notCalibrated.join(", ")}`);
});

it("every bespoke fault names a test file that exists", () => {
  const bespokeIds = new Set(BESPOKE_PROOFS.map((r) => r.caseId));
  const missing = CALIBRATION_LEDGER.filter((r) => bespokeIds.has(r.caseId))
    .flatMap((r) => r.faults.map((f) => f.split(":")[0] ?? ""))
    .filter((file) => !existsSync(new URL(`./${file}`, import.meta.url)));
  assert.deepEqual(missing, [], `Bespoke faults naming missing test files: ${missing.join(", ")}`);
});
