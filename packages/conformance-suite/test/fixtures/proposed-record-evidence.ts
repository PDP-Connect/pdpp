// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";

interface EvidenceItem {
  attester: { role: string; id: string };
  covers: string[];
  proof: unknown;
  type: string;
}

interface ServedRecord {
  data: Record<string, unknown>;
  evidence?: EvidenceItem[];
}

export function checkRecordEvidence(
  record: ServedRecord,
  expected: { data: ServedRecord["data"]; roles: string[] },
  verifyItem: (item: EvidenceItem, data: ServedRecord["data"]) => boolean
): void {
  assert.deepEqual(record.data, expected.data, "served data must match the grant projection");
  const { evidence: items = [] } = record;
  assert.deepEqual(
    items.map((item) => item.attester.role),
    expected.roles,
    "the selected fixture must retain the expected evidence and attester roles"
  );
  for (const item of items) {
    assert.ok(verifyItem(item, record.data), "the proof must verify over the served record");
  }
}

export const projected = { id: "record-1", amount: 42 };
export const full = { ...projected, owner_note: "withheld fixture value" };
export const source = { role: "source", id: "https://source.example" };
const collector = { role: "collector", id: "https://collector.example" };
export const wholeProof = {
  type: "https://example.test/whole-record",
  attester: source,
  covers: ["/id", "/amount", "/owner_note"],
  proof: "synthetic whole proof",
};
export const selectiveProof = {
  type: "https://example.test/selective",
  attester: source,
  covers: ["/amount"],
  proof: "synthetic selective proof",
};
export const collectorProof = {
  ...selectiveProof,
  attester: collector,
  proof: "synthetic collector proof",
};

// Fixture-only verifier. The signed statements here stand in for proofs from
// a selected mechanism. The expected statements come from the seeded input.
export function verifyFixture(item: EvidenceItem, data: ServedRecord["data"]): boolean {
  const binding = [
    [wholeProof, full],
    [selectiveProof, { amount: projected.amount }],
    [collectorProof, { amount: projected.amount }],
  ] as const;
  return binding.some(
    ([expectedItem, values]) =>
      isDeepStrictEqual(item, expectedItem) && Object.entries(values).every(([key, value]) => data[key] === value)
  );
}
