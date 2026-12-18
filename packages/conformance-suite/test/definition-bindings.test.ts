// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core definitions that carry no sentence of their own (tables, shapes, bounds) are binding only
// through a Section 9 item. Each row below names the definition, the item that binds it, the case
// that observes that item, and the stand-in defect that violates the definition. The case must
// cite the item, pass on the clean stand-in, and fail under the defect: a stand-in that breaks the
// definition cannot pass unnoticed.
//
// Not listed, because no Section 9 item binds them (a Core gap for the wording issue):
// line 269 (stream semantics, no client item), line 394 (the `key`, `stream`, `op` and response
// `emitted_at` rows), and lines 418 and 431 on the resource-server side.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { HeldDataFault } from "../src/harness/families/held-data.ts";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

interface HeldBinding {
  readonly caseId: string;
  /** A defect that breaks exactly this definition; absent when the record's own fault is that defect. */
  readonly defect?: string;
  readonly definition: string;
  readonly record: string;
}

const HELD_BINDINGS: readonly HeldBinding[] = [
  {
    definition: "306 visibility table, empty results and misses",
    record: "CL-11a",
    caseId: "CL-11/empty-results-and-record-misses-stay-query-local",
  },
  {
    definition: "325 client tombstone shape, match on instance and record",
    record: "CL-10b",
    caseId: "CL-10/tombstone-matches-instance-and-record",
  },
  { definition: "394 record envelope", record: "CL-14", caseId: "CL-14/accepts-projected-record-against-full-schema" },
  {
    definition: "410 absent field is removed",
    record: "CL-5c",
    caseId: "CL-5/ordinary-read-record-replaces-fields-and-preserves-null",
    defect: "merge-sync-records",
  },
  {
    definition: "410 null field is stored",
    record: "CL-5c",
    caseId: "CL-5/ordinary-read-record-replaces-fields-and-preserves-null",
    defect: "drop-null-fields",
  },
  {
    definition: "418 evidence members, no retrieval without a profile",
    record: "CL-16c",
    caseId: "4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition",
  },
  {
    definition: "418 evidence members, unverifiable binding",
    record: "CL-16d",
    caseId: "4.7-9/unverifiable-binding-supplies-no-provenance",
  },
  {
    definition: "418 evidence members, delivery is not verification",
    record: "CL-16f",
    caseId: "4.7-10/delivered-evidence-is-not-verification",
  },
  {
    definition: "431 attester roles, unknown role ignored",
    record: "CL-16b",
    caseId: "CL-16/ignores-unknown-evidence-type-and-role",
  },
  {
    definition: "1553 reconciliation interval is 24 hours",
    record: "C1-1",
    caseId: "CL-21/C1-reconciliation-while-holding",
    defect: "reconcile-after-25-hours",
  },
  {
    definition: "1554 retry interval is one hour",
    record: "C1a-1",
    caseId: "CL-21/C1a-retries-after-repeated-one-hour-outages",
    defect: "retry-after-two-hours",
  },
  {
    definition: "1555 stop-use bound is 48 hours",
    record: "C2-5",
    caseId: "CL-22/C2-late-receipt-stops-use-at-once",
    defect: "stop-use-bound-four-days",
  },
  {
    definition: "1556 deletion bound is 30 days",
    record: "C4-1",
    caseId: "CL-22/C4-first-receipt-survives-redelivery",
    defect: "delete-after-31-days",
  },
  {
    definition: "1567-1573 ending path: package child",
    record: "P2-3",
    caseId: "CL-22/P2-erases-only-withdrawn-child-lineage",
  },
  {
    definition: "1567-1573 ending path: narrowing",
    record: "P3-3",
    caseId: "CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition",
  },
  {
    definition: "1567-1573 ending path: client-initiated",
    record: "P4-1",
    caseId: "CL-25/P4-client-deletion-starts-while-as-unreachable",
  },
  { definition: "1567-1573 ending path: expiry", record: "C6-1", caseId: "CL-6/C6-retention-from-first-acquisition" },
  {
    definition: "1618-1629 erasure covers derivatives",
    record: "C6-3",
    caseId: "CL-22/C6-derivative-erasure-after-raw-disposal",
  },
  {
    definition: "1618-1629 erasure does not cover an independent copy",
    record: "P3-3",
    caseId: "CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition",
  },
  {
    definition: "1618-1629 a per-owner hash is not non-identifiable",
    record: "C6-4",
    caseId: "CL-23/C6-owner-hash-is-identifiable",
  },
  { definition: "1618-1629 erasure covers backups", record: "C8-2", caseId: "CL-23/C8-backup-restore-replays-erasure" },
  {
    definition: "1090 the non-Appendix-A purpose is an absolute URI and has owner-readable copy",
    record: "6.6-1-y",
    caseId: "CL-27/custom-purpose-request-includes-owner-description",
  },
  {
    definition: "2050 a version-looking resource base does not select the HTTP contract",
    record: "8.5-7",
    caseId: "CL-32/version-looking-query-base-does-not-select-the-http-contract",
  },
  {
    definition: "1698-1729 lifecycle answer: assessment tied to its request",
    record: "7.17-3",
    caseId: "CL-21/assessment-is-associated-with-its-original-request",
  },
  { definition: "1698-1729 lifecycle answer: stop_use_by", record: "C2-1", caseId: "CL-22/C2-stop-use-on-receipt" },
  {
    definition: "1743-1745 received write gives the first receipt",
    record: "C4-2",
    caseId: "CL-22/C4-first-receipt-survives-redelivery",
  },
  { definition: "1743-1745 retained write", record: "C9-3", caseId: "CL-23/C9-retained-report-carries-event-end" },
  {
    definition:
      "1847 retention ceiling counts from first acquisition; rereading, deriving and a later grant never restart it",
    record: "CL-6b",
    caseId: "CL-6/C6-retention-from-first-acquisition",
    defect: "reset-acquisition",
  },
  {
    definition:
      "1849 retention never keeps data an erasure instruction requires deleted (ceiling later than the deadline)",
    record: "C4-1",
    caseId: "CL-22/C6-later-retention-ceiling-does-not-extend-erasure",
  },
  {
    definition: "1847 a day is 24 hours of elapsed time",
    record: "CL-6b",
    caseId: "CL-6/C6-retention-from-first-acquisition",
    defect: "retention-day-is-25-hours",
  },
];

for (const { definition, record, caseId, defect } of HELD_BINDINGS) {
  test(`${definition}: ${caseId} passes clean and fails under ${defect ?? `the ${record} fault`}`, async () => {
    const testCase = HELD_DATA_FAMILY_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(testCase, `no case ${caseId}`);
    assert.ok(
      testCase.requirements.some(({ id }) => id === record),
      `${caseId} does not cite ${record}`
    );
    const clean = await runFamilyCase(testCase, { families: { heldData: createHeldDataStandIn() } });
    assert.equal(clean.outcome, "pass", JSON.stringify(clean));
    const standIn = createHeldDataStandIn(defect ? [defect] : []);
    if (!defect) {
      standIn.fault(record as HeldDataFault);
    }
    const faulted = await runFamilyCase(testCase, { families: { heldData: standIn } });
    assert.equal(faulted.outcome, "fail", JSON.stringify(faulted));
  });
}

test("325 client tombstone shape (resource server): a tombstone with an owner-only member fails RS-20c", async () => {
  const testCase = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("tombstones-for-removed-records-only"));
  assert.ok(testCase);
  assert.ok(testCase.requirements.some(({ id }) => id === "RS-20c"));
  const outcomes: string[] = [];
  for (const fault of [undefined, "RS-20c" as ResourceFault]) {
    // biome-ignore lint/performance/noAwaitInLoops: the clean run and the faulted run each own one peer.
    const peer = await startResourceStandIn();
    try {
      peer.fault(fault);
      // The case states RS-20a (the tombstone count) and RS-20c (the tombstone shape) separately.
      const results = await runFamilyAssertions(testCase, { families: { resources: peer } });
      outcomes.push(results.find(({ caseId }) => caseId.endsWith("@RS-20c"))?.outcome ?? "missing");
    } finally {
      await peer.close();
    }
  }
  assert.deepEqual(outcomes, ["pass", "fail"]);
});
