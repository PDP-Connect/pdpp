// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssessedAssertion, AssertionOutcome } from "./result.ts";
import { INPUT, isUndecidedOutcome, reason } from "./verdict.ts";

/** A negative custody claim about this exact identified service only, never an assertion about a receiver. */
export const HELD_DATA_STORAGE_STATEMENT =
  "For this build and deployment the hosted client relays records during the request and keeps no record payload or derived held data after it, including in queues, logs, caches, backups or at a party acting for it. This does not attest to the receiving application's actions.";

const STORAGE_STATEMENT_CASES = new Set([
  "CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt",
  "CL-22/C6-derivative-erasure-after-raw-disposal",
  "CL-21/C1-reconciliation-while-holding",
  "CL-21/C1a-retry-unanswered-query",
  "CL-22/C4-retention-earlier-than-erasure",
  "CL-22/C6-later-retention-ceiling-does-not-extend-erasure",
  "CL-22/P2-erases-only-withdrawn-child-lineage",
  "CL-23/C5a-restart-older-state",
  "CL-23/C5a-restart-older-state-erasure-deadline",
  "CL-23/C5a-wall-clock-rollback",
  "CL-23/C5a-wall-clock-rollback-erasure-deadline",
  "CL-23/C5a-elapsed-clock-omits-suspension",
  "CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline",
  "CL-6/C6-retention-from-first-acquisition",
  "CL-23/C6-owner-hash-is-identifiable",
  "CL-24/C8-downstream-absolute-deadlines",
  "CL-23/C8-backup-restore-replays-erasure",
  "CL-21/C1-reconciles-while-only-processor-holds-data",
  "CL-21/C1a-retries-after-repeated-one-hour-outages",
  "CL-21/C1a-sustained-transport-failure-still-reconciles-daily",
  "CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation",
  "CL-22/regeneration-removes-the-old-derivative",
  "CL-23/C5a-uncertain-deadline-is-treated-as-already-due",
  "CL-24/C8-processor-terms-and-recorded-confirmation",
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt",
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
  "CL-22/C8-processor-mixed-derivative-regenerated-after-restart",
]);

export function heldDataStorageStatementInput(caseId: string) {
  return reason.input(INPUT.statementList, `Statement to sign for the hosted service's storage-only part of ${caseId}: ${HELD_DATA_STORAGE_STATEMENT}`);
}

type StatementAssertion = Pick<AssessedAssertion, "caseId" | "requirement"> & AssertionOutcome;

/** This permits attestation of absence, not attestation of an unobserved wire or operational duty. */
export function isHeldDataStorageStatementOnly(items: readonly StatementAssertion[], statement: string): boolean {
  if (
    statement !== HELD_DATA_STORAGE_STATEMENT ||
    items.some((item) => item.outcome === "fail" || item.outcome === "error" ||
      ("violation" in item && item.violation !== undefined))
  ) {
    return false;
  }
  const undecided = items.filter(isUndecidedOutcome);
  return undecided.length > 0 && undecided.every((item) => {
    const suffix = `@${item.requirement.id}`;
    const slug = item.caseId.endsWith(suffix) ? item.caseId.slice(0, -suffix.length) : item.caseId;
    return (
      item.requirement.role === "client" &&
      STORAGE_STATEMENT_CASES.has(slug) &&
      item.outcome === "not-run" &&
      item.reason.code === `input:${INPUT.statementList}` &&
      item.reason.text === heldDataStorageStatementInput(slug).text
    );
  });
}
