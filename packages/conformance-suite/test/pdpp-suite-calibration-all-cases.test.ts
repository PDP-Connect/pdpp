// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Calibration guard over every registered case.
//
// Protected risk: a registered case whose pass is trusted without a recorded
// proof that it can fail. A case with no fault, or a fault row with no
// description of what it breaks, lets a green report stand for a check that was
// never shown to discriminate. The proof rows are read from proof-registry.ts,
// the one place they are declared; this guard keeps no second copy.
//
// Not covered here: family cases (src/tests/family-registry.ts) are not in
// ALL_CASES and have no rows in proof-registry.ts. Each family record is proven
// by its group's acceptance test (test/pdpp-suite-r2-*.test.ts and the
// *-family.test.ts files): the clean stand-in passes it and a seeded fault
// fails it. That includes the grant-issuance-shape faults, which rewrite the
// issued grant inside the test instead of switching a stand-in fault, so no
// registry row exists for them to read.

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { it } from "node:test";
import { ALL_CASES } from "../src/suite.ts";
import {
  BESPOKE_PROOFS,
  CLIENT_DISCRIMINATION_MATRIX,
  HOOKED_DISCRIMINATION_MATRIX,
  TARGET_DISCRIMINATION_MATRIX,
} from "./fixtures/proof-registry.ts";

/** Every proof row, with the text that says what it breaks. */
const PROOFS: readonly { readonly caseId: string; readonly fault: string; readonly file?: string }[] = [
  ...TARGET_DISCRIMINATION_MATRIX.map(({ caseId, defect }) => ({ caseId, fault: defect })),
  ...CLIENT_DISCRIMINATION_MATRIX.map(({ caseId, defect }) => ({ caseId, fault: defect })),
  ...HOOKED_DISCRIMINATION_MATRIX.map(({ caseId, defect }) => ({ caseId, fault: defect })),
  ...BESPOKE_PROOFS.map(({ caseId, proof }) => {
    const [file = "", ...description] = proof.split(":");
    return { caseId, fault: description.join(":").trim(), file };
  }),
];

const registered = ALL_CASES.map((c) => c.caseId);

it("every registered case has at least one proof row", () => {
  const proven = new Set(PROOFS.map((row) => row.caseId));
  const unrecorded = registered.filter((id) => !proven.has(id));
  assert.deepEqual(
    unrecorded,
    [],
    `${unrecorded.length} registered cases have no proof row:\n${unrecorded.join("\n")}`
  );
});

it("every proof row names a registered case", () => {
  const known = new Set(registered);
  const stray = PROOFS.map((row) => row.caseId).filter((id) => !known.has(id));
  assert.deepEqual(stray, [], `Proof rows for unregistered cases: ${stray.join(", ")}`);
});

it("every proof row names the fault it breaks", () => {
  const faultless = PROOFS.filter((row) => row.fault.trim() === "").map((row) => row.caseId);
  assert.deepEqual(faultless, [], `Proof rows with no fault: ${faultless.join(", ")}`);
});

it("every bespoke proof names a test file that exists", () => {
  const missing = PROOFS.flatMap((row) => (row.file === undefined ? [] : [row.file])).filter(
    (file) => !existsSync(new URL(`./${file}`, import.meta.url))
  );
  assert.deepEqual(missing, [], `Bespoke proofs naming missing test files: ${missing.join(", ")}`);
});
