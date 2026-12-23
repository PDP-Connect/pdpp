// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { evidenceRecordFingerprint, judgeEvidenceProjection, type EvidenceProjectionReceipt } from "../src/harness/evidence-projection-receipt.ts";

const record = { id: "local", data: { title: "Public note" }, evidence: [{ type: "fixture" }] };
const witness = {
  provenance: "independent-authorized-capture", surface: "detail",
  recordFingerprint: evidenceRecordFingerprint(record), coveredValueFields: ["title"],
  effectiveProjection: ["title"], proofInputFields: ["title"], complete: true, disclosedOutsideProjection: false,
} as const satisfies EvidenceProjectionReceipt;

test("exact served sample and independent profile observation are both required", () => {
  assert.equal(judgeEvidenceProjection("detail", record, record.data, [witness]), "pass");
  assert.equal(judgeEvidenceProjection("list", record, record.data, [witness]), "not-run");
  assert.equal(judgeEvidenceProjection("detail", { ...record, id: "another" }, record.data, [witness]), "not-run");
  assert.equal(judgeEvidenceProjection("detail", record, record.data, []), "not-run");
});

test("larger proof input or value disclosure fails; incomplete inspection is undecided", () => {
  assert.equal(judgeEvidenceProjection("detail", record, record.data, [
    { ...witness, proofInputFields: ["title", "private"] },
  ]), "fail");
  assert.equal(judgeEvidenceProjection("detail", record, record.data, [
    { ...witness, disclosedOutsideProjection: true },
  ]), "fail");
  assert.equal(judgeEvidenceProjection("detail", record, record.data, [
    { ...witness, complete: false },
  ]), "not-run");
});

test("the covered evidence cannot use an unauthorized field even if the delivered row contains it", () => {
  const wider = { ...record, data: { title: "Public note", private: "synthetic note" } };
  assert.equal(judgeEvidenceProjection("detail", wider, wider.data, [
    { ...witness, recordFingerprint: evidenceRecordFingerprint(wider), proofInputFields: ["private"] },
  ]), "fail");
});
