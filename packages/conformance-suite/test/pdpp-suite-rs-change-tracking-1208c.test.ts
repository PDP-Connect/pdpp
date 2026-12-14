// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { FAMILY_AUDIT_PROOFS } from "./fixtures/proof-registry.ts";

const DECIDING_STATUS = /HTTP (?:200|204|400|404)/u;
const PRIVATE_VALUES = /change-probe|blob-a|Synthetic key probe|127\.0\.0\.1/u;
const records = [
  ["8.L2334a", "single-read-returns-the-chosen-key"],
  ["8.L2334b", "single-read-decodes-canonical-key-once"],
  ["8.L2345c", "owner-delete-obeys-instance-selector"],
  ["8.L2356b", "blob-authorization-is-rechecked-after-removal"],
  ["8.L2359a", "blob-reference-respects-frozen-record-filter"],
  ["8.L2368a", "direct-blob-replies-name-known-byte-length"],
] as const;

test("the six resource cases replace the previously uncovered assessment rows", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const [record, slug] of records) {
    const entry = plan.entries.find((item) => item.record.id === record);
    assert.ok(entry?.kind === "cases", `${record} is no longer a suite gap`);
    assert.ok(entry.cases.some((item) => item.caseId === `${record}/${slug}`));
  }
});

async function observe(record: string, slug: string, family: Awaited<ReturnType<typeof startResourceStandIn>>) {
  const caseId = `${record}/${slug}`;
  const probe = RESOURCE_CASES.find((item) => item.caseId === caseId);
  assert.ok(probe, "the resource case is registered");
  return (await runFamilyAssertions(probe, { families: { resources: family } })).find((item) => item.caseId === caseId);
}

async function outcome(record: string, slug: string, fault?: ResourceFault) {
  const family = await startResourceStandIn();
  try {
    family.fault(fault);
    return await observe(record, slug, family);
  } finally {
    await family.close();
  }
}

for (const [record, slug] of records) {
  test(`${record} clean fixture passes on captured exchanges`, async () => {
    const result = await outcome(record, slug);
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
    const text = JSON.stringify(result.evidence);
    assert.match(text, DECIDING_STATUS);
    assert.doesNotMatch(text, PRIVATE_VALUES);
  });
  test(`${record} independent seeded fault is observed as failure`, async () => {
    const result = await outcome(record, slug, record);
    assert.equal(result?.outcome, "fail", JSON.stringify(result));
  });
}

const deletionProof = FAMILY_AUDIT_PROOFS.ownerDelete;
for (const [defect, detail] of [
  [deletionProof.defect, "The selected record still read after a successful owner deletion."],
  [deletionProof.singleInstanceDefect, "The single-instance record still read after a successful owner deletion."],
] as const) {
  test(`the oracle catches ${defect}`, async () => {
    const single = defect === deletionProof.singleInstanceDefect;
    const family = await startResourceStandIn(undefined, undefined, single ? { ownerScope: "first-instance-only" } : {});
    try {
      family.fault(defect);
      const result = await observe(deletionProof.record, "owner-delete-obeys-instance-selector", family);
      assert.equal(result?.outcome, "fail", JSON.stringify(result));
      assert.ok(result.detail.includes(detail), JSON.stringify(result));
      const sibling = await observe("8.L2334b", "single-read-decodes-canonical-key-once", family);
      assert.equal(sibling?.outcome, "pass", JSON.stringify(sibling));
    } finally {
      await family.close();
    }
  });
}
