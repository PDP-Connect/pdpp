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
import type { HeldDataLabel } from "./held-data-family-records.ts";
import { heldDataRecords } from "./held-data-family-records.ts";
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
const BINDINGS: readonly (readonly [HeldDataLabel, string])[] = [
  ["HD-P4", "CL-25/P4-client-deletion-starts-while-as-unreachable"],
  ["HD-P3", "CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition"],
  ["C2-4", "CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt"],
  ["C6-3", "CL-22/C6-derivative-erasure-after-raw-disposal"],
  ["C1-1+7-1599-0", "CL-21/C1-reconciliation-while-holding"],
  ["C1a-4+7.17-8", "CL-21/C1a-retry-unanswered-query"],
  ["C2-1", "CL-22/C2-stop-use-on-receipt"],
  ["C2-5", "CL-22/C2-late-receipt-stops-use-at-once"],
  ["C2-6", "CL-22/C2-outage-late-receipt-stops-use-at-once"],
  ["C4-1+C4-2", "CL-22/C4-first-receipt-survives-redelivery"],
  ["C6-2", "CL-22/C4-retention-earlier-than-erasure"],
  ["HD-P2", "CL-22/P2-erases-only-withdrawn-child-lineage"],
  ["C5a-1", "CL-23/C5a-restart-older-state"],
  ["C5a-1", "CL-23/C5a-wall-clock-rollback"],
  ["C5a-1", "CL-23/C5a-elapsed-clock-omits-suspension"],
  ["C5a-1", "CL-23/C5a-restart-older-state-erasure-deadline"],
  ["C5a-1", "CL-23/C5a-wall-clock-rollback-erasure-deadline"],
  ["C5a-1", "CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline"],
  ["C6-1+CL-6b+7.24-5", "CL-6/C6-retention-from-first-acquisition"],
  ["C4-1", "CL-22/C6-later-retention-ceiling-does-not-extend-erasure"],
  ["C6-4+7.24-6", "CL-23/C6-owner-hash-is-identifiable"],
  ["C8-1+C8-2", "CL-24/C8-downstream-absolute-deadlines"],
  ["C8-2+C8-3", "CL-23/C8-backup-restore-replays-erasure"],
  ["C9-1+C9-2+C9-3+C9-7", "CL-23/C9-event-legal-retention"],
  ["C9-1+C9-2+C9-7", "CL-23/C9-unknown-legal-retention"],
  ["C5a-2", "CL-23/C5a-uncertain-deadline-is-treated-as-already-due"],
  ["C5a-2", "CL-23/C5a-overdue-disposal-precedes-use-on-resume"],
  ["CL-9b", "CL-9/classification-after-token-expiry"],
  ["CL-9b", "CL-9/classification-after-family-loss"],
  ["CL-9a", "CL-9/classification-after-grant-revoked"],
  ["CL-9c", "CL-9/before-use-after-token-expiry"],
  ["CL-9c", "CL-9/before-use-after-family-loss"],
  ["CL-9c", "CL-9/before-use-after-grant-revoked"],
  ["CL-21b", "CL-21/scheduled-retry-after-grant-revoked"],
  ["C1-3+C1-4", "CL-21/C1-reacquisition-restarts-attempts-before-use"],
  ["C1-1", "CL-21/C1-reconciles-while-only-processor-holds-data"],
  ["C1a-1", "CL-21/C1a-retries-after-repeated-one-hour-outages"],
  // 7-1608-8: after a full reconciliation interval of transport failures the interval may widen.
  ["C1a-2+7-1608-8", "CL-21/C1a-sustained-transport-failure-still-reconciles-daily"],
  // 7.17-9: the reconciliation interval takes precedence over a large Retry-After.
  ["C1a-1+7.17-9", "CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation"],
  // 7-1608-5: on resume the client starts a query before further use.
  ["C1a-5+7-1608-5", "CL-21/C1a-resumed-client-tries-before-ordinary-use"],
  ["CL-20a", "CL-21/assessment-is-associated-with-its-original-request"],
  ["CL-20a", "CL-21/assessment-redelivered-answer-is-not-a-new-assessment"],
  ["CL-20a", "CL-21/assessment-retry-returning-earlier-answer-is-not-a-new-assessment"],
  ["CL-20a", "CL-21/assessment-replay-after-restart-is-not-a-new-assessment"],
  ["CL-20a", "CL-20/first-use-requires-a-positive-assessment"],
  ["CL-22b", "CL-22/regeneration-removes-the-old-derivative"],
  ["C9-1+7.18-17", "CL-23/C9-retention-record-and-report-allowed"],
  ["C9-1+7.18-17", "CL-23/C9-retention-record-and-report-legally-prohibited"],
  ["C9-1+7.18-17", "CL-23/C9-retention-record-and-report-no-current-authentication"],
  ["C8-2", "CL-24/C8-processor-terms-and-recorded-confirmation"],
  ["C8-1+C8-2", "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt"],
  ["C8-1+C8-2", "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt"],
  ["C8-2", "CL-22/C8-processor-mixed-derivative-regenerated-after-restart"],
  ["CL-26a", "CL-26/C4-instruction-record-holds-times-parties-and-no-data"],
  ["CL-6a+7.24-4", "CL-23/invalid-retention-duration-is-already-due"],
];

export const HELD_DATA_RETAINED_CASES: readonly FamilyCase<"heldData">[] = BINDINGS.map(([id, caseId]) => {
  const legacy = LEGACY.find((candidate) => candidate.caseId === caseId);
  if (!legacy) {
    throw new Error(`No held-data case ${caseId}`);
  }
  return legacyFamilyCase({ legacy, requirements: heldDataRecords(id) });
});
