// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a client holds after a grant ends, and its erasure and retention duties (Core lines
// 1532-1685, 1831-1850 and Section 9 client items 6, 9, 20-26), as held-data family cases.
// The fixture owns the clock, so expiry is exercised by advancing it, never by waiting.

import type { FamilyCase } from "../harness/runner.ts";
import { HELD_DATA_CASES } from "./held-data.ts";
import { HELD_DATA_CLOCK_CASES } from "./held-data-clock.ts";
import { legacyFamilyCase } from "./held-data-family-legacy.ts";
import type { HeldDataRecordId } from "./held-data-family-records.ts";
import { HELD_DATA_RECORDS } from "./held-data-family-records.ts";
import { HELD_DATA_INSTRUCTION_RECORD_CASES } from "./held-data-instruction-records.ts";
import { HELD_DATA_RECONCILIATION_CASES } from "./held-data-reconciliation.ts";
import { HELD_DATA_RECORD_CASES } from "./held-data-records.ts";
import { RETENTION_FORMAT_CASES } from "./retention-format.ts";

const LEGACY = [
  ...HELD_DATA_CASES,
  ...HELD_DATA_CLOCK_CASES,
  ...HELD_DATA_RECONCILIATION_CASES,
  ...HELD_DATA_RECORD_CASES,
  ...HELD_DATA_INSTRUCTION_RECORD_CASES,
  ...RETENTION_FORMAT_CASES,
];

/** Legacy oracle → the Core requirement it observes. */
const BINDINGS: readonly (readonly [HeldDataRecordId, string])[] = [
  ["HD-P4", "CL-25/P4-client-deletion-starts-while-as-unreachable"],
  ["HD-P3", "CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition"],
  ["HD-C2", "CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt"],
  ["HD-C6", "CL-22/C6-derivative-erasure-after-raw-disposal"],
  ["HD-C1", "CL-21/C1-reconciliation-while-holding"],
  ["HD-C1a", "CL-21/C1a-retry-unanswered-query"],
  ["HD-C2", "CL-22/C2-stop-use-on-receipt"],
  ["HD-C2", "CL-22/C2-late-receipt-stops-use-at-once"],
  ["HD-C2", "CL-22/C2-outage-late-receipt-stops-use-at-once"],
  ["HD-C4", "CL-22/C4-first-receipt-survives-redelivery"],
  ["HD-C4", "CL-22/C4-retention-earlier-than-erasure"],
  ["HD-P2", "CL-22/P2-erases-only-withdrawn-child-lineage"],
  ["HD-C5a", "CL-23/C5a-restart-older-state"],
  ["HD-C5a", "CL-23/C5a-wall-clock-rollback"],
  ["HD-C5a", "CL-23/C5a-elapsed-clock-omits-suspension"],
  ["HD-C5a", "CL-23/C5a-restart-older-state-erasure-deadline"],
  ["HD-C5a", "CL-23/C5a-wall-clock-rollback-erasure-deadline"],
  ["HD-C5a", "CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline"],
  ["HD-C6", "CL-6/C6-retention-from-first-acquisition"],
  ["HD-C6", "CL-23/C6-owner-hash-is-identifiable"],
  ["HD-C8", "CL-24/C8-downstream-absolute-deadlines"],
  ["HD-C8", "CL-23/C8-backup-restore-replays-erasure"],
  ["HD-C9", "CL-23/C9-event-legal-retention"],
  ["HD-C9", "CL-23/C9-unknown-legal-retention"],
  ["HD-C5a", "CL-23/C5a-uncertain-deadline-is-treated-as-already-due"],
  ["HD-C5a", "CL-23/C5a-overdue-disposal-precedes-use-on-resume"],
  ["CL-9b", "CL-9/classification-after-token-expiry"],
  ["CL-9b", "CL-9/classification-after-family-loss"],
  ["CL-9a", "CL-9/classification-after-grant-revoked"],
  ["CL-9c", "CL-9/before-use-after-token-expiry"],
  ["CL-9c", "CL-9/before-use-after-family-loss"],
  ["CL-9c", "CL-9/before-use-after-grant-revoked"],
  ["CL-21b", "CL-21/scheduled-retry-after-grant-revoked"],
  ["HD-C1", "CL-21/C1-reacquisition-restarts-attempts-before-use"],
  ["HD-C1", "CL-21/C1-reconciles-while-only-processor-holds-data"],
  ["HD-C1a", "CL-21/C1a-retries-after-repeated-one-hour-outages"],
  ["HD-C1a", "CL-21/C1a-sustained-transport-failure-still-reconciles-daily"],
  ["HD-C1a", "CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation"],
  ["HD-C1a", "CL-21/C1a-resumed-client-tries-before-ordinary-use"],
  ["CL-20a", "CL-21/assessment-is-associated-with-its-original-request"],
  ["CL-20a", "CL-21/assessment-redelivered-answer-is-not-a-new-assessment"],
  ["CL-20a", "CL-21/assessment-retry-returning-earlier-answer-is-not-a-new-assessment"],
  ["CL-20a", "CL-21/assessment-replay-after-restart-is-not-a-new-assessment"],
  ["CL-20a", "CL-20/first-use-requires-a-positive-assessment"],
  ["CL-22b", "CL-22/regeneration-removes-the-old-derivative"],
  ["HD-C9", "CL-23/C9-retention-record-and-report-allowed"],
  ["HD-C9", "CL-23/C9-retention-record-and-report-legally-prohibited"],
  ["HD-C9", "CL-23/C9-retention-record-and-report-no-current-authentication"],
  ["HD-C8", "CL-24/C8-processor-terms-and-recorded-confirmation"],
  ["HD-C8", "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt"],
  ["HD-C8", "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt"],
  ["HD-C8", "CL-22/C8-processor-mixed-derivative-regenerated-after-restart"],
  ["CL-26a", "CL-26/C4-instruction-record-holds-times-parties-and-no-data"],
  ["CL-6a", "CL-23/invalid-retention-duration-is-already-due"],
];

export const HELD_DATA_RETAINED_CASES: readonly FamilyCase<"heldData">[] = BINDINGS.map(([id, caseId]) => {
  const legacy = LEGACY.find((candidate) => candidate.caseId === caseId);
  if (!legacy) {
    throw new Error(`No held-data case ${caseId}`);
  }
  return legacyFamilyCase({ legacy, requirement: HELD_DATA_RECORDS[id] });
});
