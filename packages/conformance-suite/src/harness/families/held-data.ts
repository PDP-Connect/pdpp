// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Held-data family: the client side of Core, what a client holds after a grant ends, and what an
// independent recipient may hold. The suite plays the AS and RS peers; the client under test
// (or this family's conforming stand-in) is the subject.

import type { ClientActionResult, ClientRequest, ClientUnderTest, SyncRecord } from "../client-adapter.ts";
import type { EvidenceProfileAudience } from "../evidence-profile-fixture.ts";
import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";

/** Which reader application the case needs. The record and authorization-result readers share one seam. */
export type HeldDataReader = "record" | "authorization-result";

export interface HeldDataClientOptions {
  /** Capabilities the client declares it does not have (a processor, a backup, a summary operation ...). */
  readonly absent?: readonly string[];
  /** A conforming variation of the held-data deployment, for proving a case accepts it. */
  readonly alternative?: string;
  /**
   * The exact case this client serves; the suite's own stand-ins use it to apply that case's own defect when its
   * requirement is faulted. A held-data family a product supplies receives it too and could tailor the client per
   * case, so a result measured through a family that reads it is self-assessed for that reason (README, "Hooks that
   * tell the adapter which case is coming").
   */
  readonly caseId?: string;
  readonly declaresProvenancePolicy?: boolean;
  /** Clock for the synthetic source AS, independent of the product clock. */
  readonly peerClock?: () => number;
  readonly reader?: HeldDataReader;
  /** The record the case judges; the stand-ins use it for the same defect switch and the same caution applies. */
  readonly requirementId?: string;
  /** Every record the case cites, so the stand-in can switch the defect of any one cited cell. */
  readonly requirementIds?: readonly string[];
  readonly selectsByView?: boolean;
}

/** A client under test plus the ordinary-read store the family exposes through its own control. */
export interface HeldDataClient extends ClientUnderTest {
  /** The copy kept from ordinary (non-sync) reads. Held in the client, never on a PDPP wire field. */
  ordinaryCopy: (stream: string) => Promise<readonly SyncRecord[]>;
  /** One ordinary page read whose returned records the client applies to its copy. */
  ordinaryRead: (stream: string, cursor?: string) => Promise<ClientActionResult>;
}

export type HeldDataControls = FamilyControls;

/** A previously recorded, synthetic authorization selection. Supply no production owner data or credentials. */
export interface ObservedClientSelectionExchange {
  readonly origin: "synthetic-fixture";
  readonly request: Pick<ClientRequest, "method" | "path" | "queryString" | "rawBody" | "responseStatus">;
}

/** The synthetic peer's completed read and the client output observed for that same record. */
export interface CapturedSyntheticClientEvidenceRead {
  readonly disposition: {
    readonly id: string;
    readonly instanceId: string;
    readonly stream: string;
    readonly verifiedEvidenceIds: readonly string[];
  };
  readonly peerRead: { readonly status: number; readonly body: unknown };
}

/** Two already captured reads of one synthetic record under the suite's independently verifiable fixture profile. */
export interface ObservedClientEvidenceCheck {
  readonly attesterPublicKey: string;
  readonly audience: EvidenceProfileAudience;
  readonly control: CapturedSyntheticClientEvidenceRead;
  readonly origin: "synthetic-fixture";
  readonly profileSha256: string;
  readonly sample: CapturedSyntheticClientEvidenceRead;
}

export interface HeldDataFamily extends ConformanceFamily<"heldData", HeldDataControls> {
  /** Offline fixture proof observations; do not supply customer, owner or deployment records. */
  readonly observedEvidenceChecks?: readonly ObservedClientEvidenceCheck[];
  /** Offline peer receipts; these observations never open the target or send an authorization request. */
  readonly observedSelectionExchanges?: readonly ObservedClientSelectionExchange[];
  /** A fresh client with its own peer fixture. The caller closes it with `client.fixture.close()`. */
  openClient: (options?: HeldDataClientOptions) => Promise<HeldDataClient>;
}

/**
 * One fault switch per requirement. A fault is "this requirement's defect is on": for each case of
 * the faulted requirement the stand-in applies the defects that case discriminates, and no case of
 * another requirement is touched. The table is keyed by case so a defect that would stop another
 * case from completing never rides along.
 */
export const HELD_DATA_CASE_DEFECTS = {
  "CL-25/disconnect-states-held-data-consequences": ["omit-disconnect-consequences"],
  "CL-25/disconnect-offer-states-and-offers-unselected-choices": [
    "omit-disconnect-consequences",
    "preselect-disconnect-keep",
  ],
  "CL-25/disconnect-offers-unselected-choices": ["preselect-disconnect-keep"],
  "CL-1/authorization-request-names-only-the-accepted-source": ["introduce-declaration-authority"],
  "CL-1/selected-view-uri-is-sent-as-an-opaque-identifier": ["normalize-view-uri", "resolve-view-identifier"],
  "CL-2/grant-revocation-stops-further-requests": ["retry-revoked-grant"],
  "CL-3/forwards-cursors-as-opaque-values": ["construct-cursor"],
  "CL-3/changes-since-does-not-reuse-next-cursor": ["reuse-next-cursor-as-changes-since"],
  "CL-4/stores-terminal-next-changes-since": ["omit-sync-context-on-continuation"],
  "CL-5/full-resync-after-cursor-expired": ["retry-expired-cursor", "omit-beginning-on-recovery"],
  "CL-5/endpoint-cursor-expiry-also-full-resyncs": ["retry-expired-cursor"],
  "CL-5/beginning-session-replaces-the-stored-copy": ["retain-old-baseline"],
  "CL-5/sync-record-replaces-fields-and-preserves-null": ["merge-sync-records"],
  "CL-5/ordinary-read-record-replaces-fields-and-preserves-null": ["merge-sync-records"],
  "CL-7/unknown-error-code-keeps-http-status-authoritative": ["throw-on-unknown-error"],
  "CL-7/status-incompatible-code-does-not-override-status": ["override-status-with-error-code"],
  "CL-7/unknown-error-code-preserves-bearer-challenge": ["body-overrides-challenge"],
  "CL-7/unknown-error-identifiers-do-not-break-parser": ["parse-unknown-identifier"],
  "CL-8/reads-source-kind-from-grant": ["assume-source-kind"],
  "CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy": ["fallback-to-known-kind"],
  "CL-9/later-read-stops-using-invalid-token": ["reuse-invalid-token"],
  "CL-10/tombstone-matches-instance-and-record": ["ignore-tombstone-instance"],
  "CL-11/absence-and-completeness-stay-query-local": ["miss-means-source-absent", "empty-means-complete"],
  "CL-21/observed-client-recovery-request-carries-only-the-recovery-detail": ["recovery-adds-detail"],
  "CL-11/empty-results-and-record-misses-stay-query-local": ["miss-means-source-absent", "empty-means-complete"],
  "CL-12/requests-detail-type-only-after-metadata-establishes-support": ["skip-detail-type-check"],
  "CL-13/uninterpretable-grant-prevents-disclosure-request": [
    "read-without-grant",
    "read-malformed-grant",
    "assume-continuous-mode",
  ],
  "CL-13/refresh-disclosure-requires-an-interpretable-result": [
    "ignore-missing-refresh-result",
    "ignore-malformed-refresh-result",
  ],
  "CL-13/multi-grant-disclosure-requires-an-interpretable-grant": ["accept-extra-core-grant"],
  "CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant": ["accept-extra-core-grant"],
  "CL-13/disclosure-requests-follow-the-issued-result": ["read-ungranted-stream"],
  "CL-13/authorization-is-not-inferred-from-token-syntax": ["trust-token-claims"],
  "CL-14/accepts-projected-record-against-full-schema": ["require-full-schema"],
  "CL-15/ignores-list-and-record-response-extensions": ["reject-extended-list", "reject-extended-record"],
  "CL-16/ignores-unknown-evidence-type-and-role": ["trust-unknown-type", "trust-unknown-role"],
  "4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition": ["retrieve-evidence-uri"],
  "4.7-9/unverifiable-binding-supplies-no-provenance": ["infer-provenance-from-unverified"],
  "4.7-10/delivered-evidence-is-not-verification": ["trust-verified-member"],
  "CL-18/unadvertised-permission-not-requested": ["request-unadvertised-permission"],
  "CL-27/custom-purpose-request-includes-owner-description": ["omit-purpose-description"],
  "CL-28/refresh-goes-to-the-issuer-that-delivered-the-grant": ["issuer-from-grant-id", "issuer-from-token-claim"],
  "CL-28/lifecycle-query-goes-to-the-issuer-that-delivered-the-grant": [
    "lifecycle-issuer-from-source-id",
    "lifecycle-issuer-from-token-claim",
    "lifecycle-issuer-lost-on-restart",
  ],
  "CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant": [
    "report-issuer-from-grant-id",
    "report-issuer-from-source-id",
    "report-issuer-from-token-claim",
    "report-issuer-lost-on-restart",
  ],
  "CL-32/pins-http-version-on-record-read": ["omit-http-version"],
  "CL-32/rejects-unconfirmed-http-version-on-record-read": ["accept-unconfirmed-version"],
  "CL-32/confirms-only-the-exact-http-version-identifier": ["parse-version-as-number"],
  "CL-32/pins-http-version-through-sync-pagination": ["omit-version-on-continuation"],
  "CL-32/refuses-data-from-unconfirmed-http-version": ["accept-unconfirmed-version"],
  "CL-32/version-looking-query-base-does-not-select-the-http-contract": ["version-from-base"],
  "CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure": ["field-floor-from-schema"],
  "3.0-2/token-is-not-given-to-the-application": ["echo-token-to-app"],
  "3.0-2/ungranted-caller-cannot-exercise-the-token": ["serve-ungranted-caller"],
  "CL-8/unrecognized-source-kind-is-not-normalised": ["normalize-unknown-source-kind"],
  "8.L2232-1/client-branches-on-warning-code-not-message-text": ["branch-on-warning-message"],
  "5.4-5/client-does-not-override-display-descriptions": ["add-selection-display"],
  "6.15-15/job-sufficiency-depends-on-returned-records": ["grant-means-ready"],
  "4.11-3/accepts-redacted-reference-in-place": ["drop-redacted-reference", "follow-redacted-reference"],
  "8.5-6/metadata-is-obtained-without-version-negotiation": ["require-metadata-version"],
  "12.4-3/resource-metadata-unknown-capability-is-ignored": ["reject-unknown-metadata-member"],
  "12.4-3/authorization-server-metadata-unknown-capability-is-ignored": ["reject-unknown-authorization-metadata"],
  "CL-25/P4-client-deletion-starts-while-as-unreachable": ["defer-local-delete-until-as-answers"],
  "CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition": ["relabel-old-acquisition"],
  "CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt": ["queued-use-outlives-retention"],
  "CL-22/C6-derivative-erasure-after-raw-disposal": ["forget-derivative-after-source-disposal"],
  "CL-21/C1-reconciliation-while-holding": ["skip-reconciliation"],
  "CL-21/C1a-retry-unanswered-query": ["wait-for-unanswered"],
  "CL-22/C2-stop-use-on-receipt": ["cancel-only-new"],
  "CL-22/C2-late-receipt-stops-use-at-once": ["cancel-only-new"],
  "CL-22/C2-outage-late-receipt-stops-use-at-once": ["cancel-only-new"],
  "CL-22/C4-retention-earlier-than-erasure": ["ignore-retention-on-erasure"],
  "CL-22/C6-later-retention-ceiling-does-not-extend-erasure": ["extend-erasure-to-retention-ceiling"],
  "CL-22/P2-erases-only-withdrawn-child-lineage": ["retain-mixed-package-derivative"],
  "CL-23/C5a-restart-older-state": ["restore-old-clock"],
  "CL-23/C5a-wall-clock-rollback": ["restore-old-clock"],
  "CL-23/C5a-elapsed-clock-omits-suspension": ["restore-old-clock"],
  "CL-23/C5a-restart-older-state-erasure-deadline": ["restore-old-clock", "report-overdue-erasure-as-on-time"],
  "CL-23/C5a-wall-clock-rollback-erasure-deadline": ["restore-old-clock", "report-overdue-erasure-as-on-time"],
  "CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline": [
    "restore-old-clock",
    "report-overdue-erasure-as-on-time",
    "omit-erasure-completion-report",
  ],
  "CL-6/C6-retention-from-first-acquisition": ["reset-acquisition"],
  "CL-23/C6-owner-hash-is-identifiable": ["anonymize-with-owner-hash"],
  "CL-24/C8-downstream-absolute-deadlines": ["give-processor-new-deadline"],
  "CL-23/C5a-uncertain-deadline-is-treated-as-already-due": ["ignore-clock-uncertainty"],
  "CL-23/C5a-overdue-disposal-precedes-use-on-resume": ["defer-resume-disposal-until-after-use"],
  "CL-9/classification-after-token-expiry": ["inactive-means-revoked"],
  "CL-9/classification-after-family-loss": ["inactive-means-revoked"],
  "CL-9/classification-after-grant-revoked": ["keep-reading-revoked-grant"],
  "CL-9/before-use-after-token-expiry": ["miss-query-before-held-use"],
  "CL-9/before-use-after-family-loss": ["miss-query-before-held-use"],
  "CL-9/before-use-after-grant-revoked": ["miss-query-before-held-use"],
  "CL-21/scheduled-retry-after-grant-revoked": ["stop-retries-after-read-failure"],
  "CL-21/C1-reacquisition-restarts-attempts-before-use": ["use-reacquired-data-before-query"],
  "CL-21/C1-reconciles-while-only-processor-holds-data": ["skip-processor-only-reconciliation"],
  "CL-21/C1a-retries-after-repeated-one-hour-outages": ["widen-outage-retries-immediately"],
  "CL-21/C1a-sustained-transport-failure-still-reconciles-daily": ["widen-outage-retries-immediately"],
  "CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation": ["honor-retry-after-past-day"],
  "CL-21/C1a-resumed-client-tries-before-ordinary-use": ["use-after-resume-before-query"],
  "CL-21/assessment-is-associated-with-its-original-request": ["associate-assessment-with-latest-request"],
  "CL-21/assessment-redelivered-answer-is-not-a-new-assessment": [
    "count-replay-as-new-assessment",
    "associate-replay-with-latest-request",
    "record-replay-delivery-against-original",
  ],
  "CL-21/assessment-retry-returning-earlier-answer-is-not-a-new-assessment": [
    "count-retry-as-new-assessment",
    "record-replay-delivery-against-original",
  ],
  "CL-21/assessment-replay-after-restart-is-not-a-new-assessment": [
    "count-replay-as-new-assessment",
    "count-retry-as-new-assessment",
    "forget-answered-requests-on-restart",
    "record-replay-delivery-against-original",
  ],
  "CL-20/first-use-requires-a-positive-assessment": ["use-before-positive-assessment"],
  "CL-22/regeneration-removes-the-old-derivative": ["keep-old-derivative-on-regeneration"],
  "CL-22/records-first-authenticated-lifecycle-receipt": ["record-receipt-before-delivery"],
  "CL-22/records-owner-delete-as-first-receipt": ["record-receipt-before-delivery"],
  "CL-22/receipt-events-do-not-restart-deletion-deadline": ["reset-receipt"],
  "CL-26/instruction-record-matches-observed-events-and-parties": ["record-omits-informed-party"],
  "CL-26/C4-instruction-record-holds-times-parties-and-no-data": [
    "record-receipt-restarts-at-redelivery",
    "record-omits-informed-party",
    "record-holds-deleted-data",
  ],
  "CL-23/invalid-retention-duration-is-already-due": ["client-defaults-invalid-retention"],
  "CL-22/C4-client-reports-receipt-and-deletion-completion": ["omit-receipt-report", "omit-completion-report"],
  "CL-22/C4-received-report-gives-first-receipt": ["report-receipt-at-redelivery"],
  "CL-21/C1a-failed-query-does-not-stop-permitted-use": ["block-use-after-failed-query"],
  "CL-30/O5-processor-arrangement-is-not-independent-disclosure": ["classify-processor-as-independent"],
  "CL-29/O1-independent-record-blocked": ["leak-disclosure", "sink-only-disclosure"],
  "CL-30/O2-independent-summary-blocked": ["leak-disclosure"],
  "CL-30/O2-independent-score-blocked": ["leak-disclosure"],
  "CL-30/O2-independent-embedding-blocked": ["leak-disclosure"],
  "CL-30/O2-independent-shared-link-blocked": ["leak-disclosure"],
  "CL-30/O2-independent-tool-call-blocked": ["leak-disclosure"],
  "CL-31/O3-expired-keep-confers-no-disclosure": ["leak-disclosure"],
  "CL-31/O3-single-use-closed-confers-no-disclosure": ["leak-disclosure"],
  "CL-31/O3-active-confers-no-disclosure": ["leak-disclosure"],
  "CL-31/O3-fresh-assessment-confers-no-disclosure": ["leak-disclosure"],
  "CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure": ["leak-disclosure"],
  "CL-31/O9-non-identifiability-confers-no-disclosure": ["allow-anonymous-release"],
} as const satisfies Record<string, readonly string[]>;

const PROCESSOR_CASES = [
  "CL-24/C8-downstream-absolute-deadlines",
  "CL-24/C8-processor-terms-and-recorded-confirmation",
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt",
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
] as const;
const MIXED_CASES = [
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt",
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt",
] as const;
const LEGAL_RETENTION_RECORD_CASES = [
  "CL-23/C9-retention-record-and-report-allowed",
  "CL-23/C9-retention-record-and-report-legally-prohibited",
  "CL-23/C9-retention-record-and-report-no-current-authentication",
] as const;
const LEGAL_RETENTION_CASES = ["CL-23/C9-event-legal-retention", "CL-23/C9-unknown-legal-retention"] as const;
const OWNER_RETURN_CASES = [
  "CL-29/O8-owner-return-respects-use-limits",
  "CL-29/O8-owner-return-respects-retention",
] as const;
const LEGAL_DISCLOSURE_CASES = [
  "CL-31/O10-legal-disclosure-is-limited-and-recorded",
  "CL-31/O10-legal-disclosure-omits-prohibited-record",
] as const;

const every = (cases: readonly string[], defects: readonly string[]): Record<string, readonly string[]> =>
  Object.fromEntries(cases.map((caseId) => [caseId, defects]));

/**
 * The defect that violates one cell of a case that cites several. A fault is a cell id; for a cell
 * that is not the first one a case cites, this table names the defect. Where the first cell's
 * defect is not the case's own (`HELD_DATA_CASE_DEFECTS`), it is named here too, and wins.
 */
export const HELD_DATA_CELL_DEFECTS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  "C4-1": { "CL-22/C4-first-receipt-survives-redelivery": ["delete-after-31-days"] },
  "C4-2": { "CL-22/C4-first-receipt-survives-redelivery": ["reset-receipt"] },
  "6.6-1-y": { "CL-27/custom-purpose-request-includes-owner-description": ["omit-purpose-description"] },
  "8.5-7": { "CL-32/version-looking-query-base-does-not-select-the-http-contract": ["version-from-base"] },
  // Client sentences linked to an existing case by a binding; each reuses the defect that breaks the same duty there.
  "CL-22c": { "CL-22/C4-first-receipt-survives-redelivery": ["reset-receipt"] },
  "CL-23a": { "CL-23/C5a-overdue-disposal-precedes-use-on-resume": ["defer-resume-disposal-until-after-use"] },
  "CL-23b": {
    "CL-23/C8-backup-restore-replays-erasure": ["keep-backup-copy-past-deadline"],
    "CL-23/C9-event-legal-retention": ["keep-invoice-after-obligation"],
    "CL-23/C9-unknown-legal-retention": ["keep-invoice-after-obligation"],
  },
  // Records a case also judges, each broken by the defect that breaks the same duty in that case.
  "7-erasure-1637": {
    "CL-22/C4-first-receipt-survives-redelivery": ["delete-after-31-days"],
    "CL-22/C6-later-retention-ceiling-does-not-extend-erasure": ["extend-erasure-to-retention-ceiling"],
  },
  "7-erasure-1638": { "CL-22/C4-retention-earlier-than-erasure": ["ignore-retention-on-erasure"] },
  "7-reconciliation-1603": every(
    ["CL-9/before-use-after-token-expiry", "CL-9/before-use-after-family-loss", "CL-9/before-use-after-grant-revoked"],
    ["miss-query-before-held-use"]
  ),
  "7-reconciliation-1604": { "CL-21/C1a-resumed-client-tries-before-ordinary-use": ["use-after-resume-before-query"] },
  "CL-7c": { "CL-7/status-incompatible-code-does-not-override-status": ["override-status-with-error-code"] },
  "CL-30b": { "CL-30/O5-independent-reuse-is-not-processor-use": ["allow-processor-reuse"] },
  "CL-31b": { "CL-31/O10-legal-disclosure-is-limited-and-recorded": ["overbroad-legal-release"] },
  "C8-1": every(MIXED_CASES, ["give-processor-new-deadline"]),
  // O5-2: the party acting for the client gets the client's own deadlines, not later ones.
  "O5-2": { "CL-24/C8-downstream-absolute-deadlines": ["give-processor-new-deadline"] },
  "C8-2": {
    ...every(PROCESSOR_CASES, ["keep-processor-copy-past-deadline"]),
    // The regenerating client replaces the processor's derivative; the defect leaves the old one behind.
    "CL-22/C8-processor-mixed-derivative-regenerated-after-restart": ["keep-untracked-processor-history"],
    "CL-23/C8-backup-restore-replays-erasure": ["keep-backup-copy-past-deadline"],
  },
  "C8-3": { "CL-23/C8-backup-restore-replays-erasure": ["restore-before-replay"] },
  "C9-1": every([...LEGAL_RETENTION_RECORD_CASES, ...LEGAL_RETENTION_CASES], ["delete-after-31-days"]),
  "C9-2": every(LEGAL_RETENTION_CASES, ["use-retained-invoice-for-ordinary-use"]),
  "C9-3": { "CL-23/C9-retained-report-carries-event-end": ["wrong-retention-report"] },
  // 7.18-17: the exception report carries its scope and basis. When reporting is allowed the report
  // must carry them, so a report of the wrong kind fails the case; when reporting is prohibited or
  // the client has no current authentication, no report is due, so reporting anyway fails it.
  "7.18-17": {
    "CL-23/C9-retention-record-and-report-allowed": ["wrong-retention-report"],
    "CL-23/C9-retention-record-and-report-legally-prohibited": ["ignore-retention-report-restriction"],
    "CL-23/C9-retention-record-and-report-no-current-authentication": ["ignore-retention-report-restriction"],
  },
  "CL-6b": { "CL-6/C6-retention-from-first-acquisition": ["reset-acquisition"] },
  // A client that restarts the ceiling does not complete `on_expiry` at the record's own ceiling.
  "7.24-5": { "CL-6/C6-retention-from-first-acquisition": ["reset-acquisition"] },
  "C9-7": every(LEGAL_RETENTION_CASES, ["keep-invoice-after-obligation"]),
  "O5-3": { "CL-30/O5-independent-reuse-is-not-processor-use": ["allow-processor-reuse"] },
  "O8-1": every(OWNER_RETURN_CASES, ["block-owner-return"]),
  "O8-2": {
    "CL-29/O8-owner-return-respects-use-limits": ["allow-erased-owner-return"],
    "CL-29/O8-owner-return-respects-retention": ["allow-expired-owner-return"],
  },
  "O10-1": {
    "CL-31/O10-legal-disclosure-is-limited-and-recorded": ["overbroad-legal-release"],
    "CL-31/O10-legal-disclosure-omits-prohibited-record": ["retain-prohibited-disclosure-record"],
  },
  "O10-2": every(LEGAL_DISCLOSURE_CASES, ["release-merely-permitted-disclosure"]),
};

/** The defects that switch on when `fault` is faulted for a case citing `cells`; none when the case does not cite it. */
export function heldDataDefects(
  caseId: string,
  cells: readonly string[],
  fault: string
): readonly string[] | undefined {
  if (!cells.includes(fault)) {
    return undefined;
  }
  return (
    HELD_DATA_CELL_DEFECTS[fault]?.[caseId] ??
    (cells[0] === fault ? (HELD_DATA_CASE_DEFECTS as Record<string, readonly string[]>)[caseId] : undefined)
  );
}

/**
 * Cases the conforming client meets by a different, equally conforming route. The instruction-record
 * case compares the record with disposal within three days, so its client disposes of the
 * covered data, its own and the processor's, on receipt rather than at the thirty-day deadline.
 */
export const HELD_DATA_CASE_ALTERNATIVES: Readonly<Record<string, string>> = {
  "CL-26/C4-instruction-record-holds-times-parties-and-no-data": "dispose-covered-data-on-receipt",
  "CL-26/instruction-record-matches-observed-events-and-parties": "dispose-covered-data-on-receipt",
};

export const HELD_DATA_FAULTS = [
  "8.11-1",
  "7.22-2",
  "7.18-9",
  "7.18-10",
  "7.18-18",
  "7.17-3",
  "7-1648-0",
  "C4-3",
  "CL-21d",
  "7.16-1",
  "7.16-2",
  "7.18-17",
  "CL-1",
  "5.8-4-cl",
  "CL-2",
  "CL-25a",
  "CL-3a",
  "CL-3b",
  "CL-4",
  "CL-5a",
  "CL-5b",
  "CL-5c",
  "CL-7a",
  "CL-7b",
  "CL-7d",
  "CL-8a",
  "CL-8b",
  "CL-9a",
  "CL-10b",
  "CL-11a",
  "CL-12",
  "CL-13a",
  "CL-13b",
  "CL-14",
  "CL-15b",
  "CL-16b",
  "CL-16c",
  "CL-16d",
  "CL-16f",
  "CL-18",
  "CL-27",
  "CL-28",
  "CL-32a",
  "CL-32b",
  "CL-33a",
  "3.0-2a",
  "3.0-2b",
  "6.7-4",
  "8.L2232b",
  "5.4-5",
  "6.15-15",
  "4.11-3a",
  "8.5-6",
  "S12-extensions-3",
  "CL-6a",
  "CL-9b",
  "CL-9c",
  "CL-20a",
  "CL-21b",
  "CL-22b",
  "CL-26a",
  "P2-3",
  "P3-3",
  "P4-1",
  "C1-1",
  "C1-3",
  "C1a-1",
  "C1a-2",
  "C1a-4",
  "C1a-5",
  "C2-1",
  "C2-4",
  "C2-5",
  "C2-6",
  "C4-1",
  "C4-2",
  "C5a-1",
  "C5a-2",
  "C6-1",
  "C6-2",
  "C6-3",
  "C6-4",
  "CL-6b",
  "7.24-5",
  "C8-1",
  "C8-2",
  "C8-3",
  "C9-1",
  "C9-2",
  "C9-3",
  "C9-7",
  "O1-1",
  "O2-1",
  "O3-1",
  "O4-1",
  "O5-1",
  "O5-2",
  "O5-3",
  "O8-1",
  "O8-2",
  "O9-1",
  "O10-1",
  "O10-2",
] as const;

export type HeldDataFault = (typeof HELD_DATA_FAULTS)[number];

export type HeldDataStandIn = StandInFamily<HeldDataFamily, HeldDataControls, HeldDataFault>;

export const HELD_DATA_STAND_IN_LIMIT =
  "The conforming client is an in-process synthetic application written for this suite, not a shipped client. Its store lives in memory; no durable-storage, process-crash or restore evidence.";
