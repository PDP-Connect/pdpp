// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkRecordEvidence,
  collectorProof,
  full,
  projected,
  selectiveProof,
  source,
  verifyFixture,
  wholeProof,
} from "../fixtures/proposed-record-evidence.ts";

const EXPECTED_EVIDENCE = /retain the expected evidence and attester roles/u;

test("full-read control verifies, then the projected read omits the whole-record proof", () => {
  checkRecordEvidence({ data: full, evidence: [wholeProof] }, { data: full, roles: ["source"] }, verifyFixture);
  const expected = { data: projected, roles: [] };
  checkRecordEvidence({ data: projected }, expected, verifyFixture);
  assert.throws(() => checkRecordEvidence({ data: projected, evidence: [wholeProof] }, expected, verifyFixture), {
    message: EXPECTED_EVIDENCE,
  });
});

test("selective evidence verifies on the projected values and fails after a covered value changes", () => {
  const expected = { data: projected, roles: ["source"] };
  checkRecordEvidence({ data: projected, evidence: [selectiveProof] }, expected, verifyFixture);
  const changed = { ...projected, amount: 41 };
  assert.throws(
    () =>
      checkRecordEvidence({ data: changed, evidence: [selectiveProof] }, { ...expected, data: changed }, verifyFixture),
    { message: "the proof must verify over the served record" }
  );
  assert.throws(() => checkRecordEvidence({ data: projected }, expected, verifyFixture), {
    message: EXPECTED_EVIDENCE,
  });
});

test("collector evidence cannot be relabeled as a source claim", () => {
  const record = { data: projected, evidence: [collectorProof] };
  checkRecordEvidence(record, { data: projected, roles: ["collector"] }, verifyFixture);
  assert.throws(
    () =>
      checkRecordEvidence(
        { ...record, evidence: [{ ...collectorProof, attester: source }] },
        { data: projected, roles: ["collector"] },
        verifyFixture
      ),
    EXPECTED_EVIDENCE
  );
});
