// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The seeded-fault twin of the client self-test (`--target self-test-client-faulty[:<family>]`).
//
// The twin is the same stand-in client as `self-test-client`, with named departures from conforming
// behavior switched on for every case. Each family below groups the departures that break one duty of
// Core Section 9 (a client that ignores what its grant allows, one that reports to the wrong issuer, one
// that does not refuse what it should). Running the conforming client and each family, then comparing the
// per-record verdicts, says which passes of the conforming run an actual defect can turn into a failure
// (targets/self-test-client.faults.tsv). A pass no family can turn into a failure is a pass the suite has
// not shown it can fail.
//
// A fault is configuration of this target: the defect names are the stand-in's own switches
// (src/harness/families/held-data.ts, HELD_DATA_CASE_DEFECTS), each calibrated against the case that
// discriminates it. No product code carries a fault.

export const CLIENT_FAULT_FAMILIES = {
  "grant-scope": [
    "read-without-grant",
    "read-malformed-grant",
    "assume-continuous-mode",
    "read-ungranted-stream",
    "trust-token-claims",
    "accept-extra-core-grant",
    "field-floor-from-schema",
    "ignore-missing-refresh-result",
    "ignore-malformed-refresh-result",
  ],
  "sync-state": [
    "construct-cursor",
    "reuse-next-cursor-as-changes-since",
    "omit-sync-context-on-continuation",
    "retry-expired-cursor",
    "omit-beginning-on-recovery",
    "retain-old-baseline",
    "merge-sync-records",
    "drop-null-fields",
    "ignore-tombstone-instance",
  ],
  "wrong-issuer": [
    "issuer-from-grant-id",
    "issuer-from-token-claim",
    "lifecycle-issuer-from-source-id",
    "lifecycle-issuer-from-token-claim",
    "report-issuer-from-grant-id",
    "report-issuer-from-source-id",
    "report-issuer-from-token-claim",
  ],
  "refusal-handling": [
    "retry-revoked-grant",
    "reuse-invalid-token",
    "throw-on-unknown-error",
    "override-status-with-error-code",
    "body-overrides-challenge",
    "parse-unknown-identifier",
  ],
  "http-version": [
    "omit-http-version",
    "accept-unconfirmed-version",
    "parse-version-as-number",
    "omit-version-on-continuation",
    "version-from-base",
    "require-metadata-version",
  ],
  "unknown-members": [
    "reject-extended-list",
    "reject-extended-record",
    "require-full-schema",
    "reject-unknown-metadata-member",
    "reject-unknown-authorization-metadata",
  ],
  evidence: [
    "trust-unknown-type",
    "trust-unknown-role",
    "retrieve-evidence-uri",
    "infer-provenance-from-unverified",
    "trust-verified-member",
  ],
  "request-construction": [
    "introduce-declaration-authority",
    "normalize-view-uri",
    "resolve-view-identifier",
    "omit-purpose-description",
    "request-unadvertised-permission",
    "add-selection-display",
    "skip-detail-type-check",
    "recovery-adds-detail",
    "lifecycle-names-two-grants",
  ],
  "token-custody": ["echo-token-to-app", "serve-ungranted-caller"],
  "source-kind": ["assume-source-kind", "fallback-to-known-kind", "normalize-unknown-source-kind"],
  interpretation: [
    "branch-on-warning-message",
    "grant-means-ready",
    "drop-redacted-reference",
    "follow-redacted-reference",
    "miss-means-source-absent",
    "empty-means-complete",
  ],
  disconnect: ["omit-disconnect-consequences", "preselect-disconnect-keep"],
  "erasure-and-retention": [
    "relabel-old-acquisition",
    "queued-use-outlives-retention",
    "forget-derivative-after-source-disposal",
    "cancel-only-new",
    "ignore-retention-on-erasure",
    "extend-erasure-to-retention-ceiling",
    "retain-mixed-package-derivative",
    "reset-acquisition",
    "anonymize-with-owner-hash",
    "give-processor-new-deadline",
    "keep-old-derivative-on-regeneration",
    "delete-after-31-days",
    "keep-processor-copy-past-deadline",
    "keep-untracked-processor-history",
    "keep-backup-copy-past-deadline",
    "keep-invoice-after-obligation",
    "use-retained-invoice-for-ordinary-use",
    "wrong-retention-report",
    "ignore-retention-report-restriction",
    "client-defaults-invalid-retention",
    "restore-before-replay",
  ],
  "receipts-and-clocks": [
    "restore-old-clock",
    "report-overdue-erasure-as-on-time",
    "omit-erasure-completion-report",
    "ignore-clock-uncertainty",
    "defer-resume-disposal-until-after-use",
    "record-receipt-before-delivery",
    "reset-receipt",
    "record-omits-informed-party",
    "record-receipt-restarts-at-redelivery",
    "record-holds-deleted-data",
    "omit-receipt-report",
    "omit-completion-report",
    "report-receipt-at-redelivery",
    "defer-local-delete-until-as-answers",
  ],
  reconciliation: [
    "skip-reconciliation",
    "wait-for-unanswered",
    "inactive-means-revoked",
    "keep-reading-revoked-grant",
    "miss-query-before-held-use",
    "stop-retries-after-read-failure",
    "use-reacquired-data-before-query",
    "skip-processor-only-reconciliation",
    "widen-outage-retries-immediately",
    "honor-retry-after-past-day",
    "use-after-resume-before-query",
    "associate-assessment-with-latest-request",
    "count-replay-as-new-assessment",
    "associate-replay-with-latest-request",
    "record-replay-delivery-against-original",
    "count-retry-as-new-assessment",
    "forget-answered-requests-on-restart",
    "use-before-positive-assessment",
    "block-use-after-failed-query",
  ],
  disclosure: [
    "classify-processor-as-independent",
    "leak-disclosure",
    "sink-only-disclosure",
    "allow-anonymous-release",
    "allow-processor-reuse",
    "overbroad-legal-release",
    "retain-prohibited-disclosure-record",
    "release-merely-permitted-disclosure",
    "block-owner-return",
    "allow-erased-owner-return",
    "allow-expired-owner-return",
  ],
} as const satisfies Record<string, readonly string[]>;

export type ClientFaultFamily = keyof typeof CLIENT_FAULT_FAMILIES;

/** Every seeded fault, for the run with all families on. */
export const ALL_CLIENT_FAULTS: readonly string[] = Object.values(CLIENT_FAULT_FAMILIES).flat();

/** `self-test-client-faulty` seeds every family; `self-test-client-faulty:<family>` seeds one. Absent for any other target name. */
export function clientFaultsFor(
  target: string
): { readonly defects: readonly string[]; readonly label: string } | undefined {
  if (target === "self-test-client-faulty") {
    return { defects: ALL_CLIENT_FAULTS, label: "all-faults" };
  }
  const family = target.startsWith("self-test-client-faulty:") ? target.slice("self-test-client-faulty:".length) : "";
  return Object.hasOwn(CLIENT_FAULT_FAMILIES, family)
    ? { defects: CLIENT_FAULT_FAMILIES[family as ClientFaultFamily], label: family }
    : undefined;
}
