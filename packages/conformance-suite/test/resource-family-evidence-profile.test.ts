// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import type { EvidenceProfileFault } from "../src/harness/standins/resources-evidence-profile.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { PROFILE_EVIDENCE_CASE } from "../src/tests/resource-family-evidence-profile.ts";

const PRIVATE_VALUES = /Visible evidence value|hidden before|hidden after/u;

const mutations = [
  ["mapping-ignores-reference", ["4.7-8a", "RS-28a"]],
  ["mapping-ignores-identifier", ["4.7-8b", "RS-28a"]],
  ["serves-unknown-type", ["4.7-28.1", "RS-28a"]],
  ["skips-value-check", ["4.7-28.2a", "RS-28a"]],
  ["skips-type-claim", ["4.7-28.2b", "RS-28a"]],
  ["skips-identity-claim", ["4.7-28.2b", "RS-28a"]],
  ["skips-role-claim", ["4.7-28.2b", "RS-28a"]],
  ["skips-pointer-claim", ["4.7-28.2b", "RS-28a"]],
  ["skips-caller-binding", ["4.7-28.3", "RS-28a"]],
  ["serves-hidden-note", ["4.7-28.4", "RS-28a"]],
  ["forwards-uncheckable-item", ["4.7-29a", "RS-28c"]],
  ["selects-evidence-by-hidden-data", ["4.7-28.4", "RS-28a", "RS-28b"]],
  ["adds-item-member", ["RS-28c"]],
  ["leaves-dangling-ref", ["RS-28c"]],
  ["marks-item-verified", ["RS-28c"]],
  ["marks-item-unverified", ["RS-28c"]],
  ["attaches-tombstone-evidence", ["RS-28d"]],
  ["syncs-evidence-only-change", ["RS-28d"]],
  ["serves-client-type-to-owner", ["RS-28e"]],
] as const satisfies readonly (readonly [EvidenceProfileFault, readonly string[]])[];

const records = [
  "4.7-8a",
  "4.7-8b",
  "4.7-28.1",
  "4.7-28.2a",
  "4.7-28.2b",
  "4.7-28.3",
  "4.7-28.4",
  "4.7-29a",
  "RS-28a",
  "RS-28b",
  "RS-28c",
  "RS-28d",
  "RS-28e",
].sort((a, b) => a.localeCompare(b));

async function assessment(fault?: EvidenceProfileFault, omitHook = false) {
  const peer = await startResourceStandIn(undefined, undefined, fault ? { evidenceProfile: fault } : {});
  try {
    const { openEvidenceProfile: _open, ...withoutCapability } = peer;
    const results = await runFamilyAssertions(PROFILE_EVIDENCE_CASE, {
      families: { resources: omitHook ? withoutCapability : peer },
    });
    const report = assessPlan({
      subject: { id: "evidence fixture", version: "1", limits: [] },
      plan: buildAssessmentPlan({ roles: ["resource-server"] }),
      results,
    });
    return report.records.filter(({ record }) => records.includes(record.id));
  } finally {
    await peer.close();
  }
}

test("the report judges all 13 records on a resources target that produces independently checked evidence", async () => {
  assert.ok(FAMILY_CASES.resources?.includes(PROFILE_EVIDENCE_CASE));
  const rows = await assessment();
  assert.deepEqual(
    rows.map(({ record }) => record.id).sort((a, b) => a.localeCompare(b)),
    records
  );
  for (const row of rows) {
    assert.equal(row.outcome, "pass", `${row.record.id}: ${JSON.stringify(row)}`);
    assert.equal(row.basis, "cases", row.record.id);
    const wire = JSON.stringify(row);
    assert.doesNotMatch(wire, PRIVATE_VALUES);
  }
});

test("the same planned records name the target input when its resources adapter has no profile operation", async () => {
  const rows = await assessment(undefined, true);
  assert.deepEqual(
    rows.map(({ record }) => record.id).sort((a, b) => a.localeCompare(b)),
    records
  );
  for (const row of rows) {
    assert.equal(row.outcome, "not-verified", row.record.id);
    assert.equal(row.cause, "target", row.record.id);
    assert.ok(
      row.missingInputs.some((missing) => missing.includes("openEvidenceProfile")),
      row.record.id
    );
  }
});

for (const [fault, expected] of mutations) {
  test(`${fault} fails its wire observations and leaves every unrelated record passing`, async () => {
    const rows = await assessment(fault);
    const failed = rows.filter(({ outcome }) => outcome === "fail").map(({ record }) => record.id);
    const unjudged = rows.filter(({ outcome }) => outcome !== "fail" && outcome !== "pass");
    assert.deepEqual(
      failed.sort((a, b) => a.localeCompare(b)),
      [...expected].sort((a, b) => a.localeCompare(b))
    );
    assert.deepEqual(
      unjudged.map(({ record, outcome, missingInputs }) => [record.id, outcome, missingInputs]),
      []
    );
  });
}
