// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which cited records a multi-record family case's one verdict judges.
//
// A case that cites several records either returns one outcome per record (verdict "per-record"), or
// gives one verdict that the runner states for each record the case declares it judges. An `ALL` entry
// declares that one verdict judges every cited record. Use one only for a case whose records state one
// duty over one observation. A case whose records state different duties (a refusal and an acceptance,
// a count and a shape) returns per-record outcomes instead, so that a failure is filed only under the
// record whose duty the observation contradicts. Each entry below was settled by reading what the case
// observes against the cited Core sentence. A record listed with a reason stays Not verified in this case;
// another case, or a new one, must observe it.

import type { FamilyAdapters } from "../harness/family.ts";
import type { CaseVerdict, FamilyCase } from "../harness/runner.ts";
import type { CaseVerdictForRecord } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";

/** Keep each observed record unchanged and attach an explicit stop to records the run could not reach. */
export function withUnobservedRecordOutcomes(
  verdict: CaseVerdict,
  ids: readonly string[],
  need: Reason<NeedCode>
): CaseVerdict {
  // Do not copy aggregate evidence, prerequisite violations, or nested byRecord data to a different duty.
  let missing: CaseVerdictForRecord = { outcome: "not-run", reason: need };
  if (
    (verdict.outcome === "not-run" && !("violation" in verdict)) ||
    verdict.outcome === "inconclusive" ||
    verdict.outcome === "error"
  ) {
    missing = { outcome: verdict.outcome, reason: verdict.reason };
  }
  const byRecord = { ...verdict.byRecord };
  for (const id of ids) {
    byRecord[id] ??= missing;
  }
  return { ...verdict, byRecord };
}

/**
 * Legacy cases that return `byRecord`: one verdict per record, from the variants that decide it. A record the matrix links
 * to such a case takes its own entry, never the case's single verdict. The case must return an entry for every record the
 * matrix links to it (test/declaration-deferral.test.ts checks that).
 */
export const PER_RECORD_LEGACY_CASES: ReadonlySet<string> = new Set([
  "AS-53/minimum-validates-field-members-and-ceiling",
  "AS-53/minimum-validates-time-window-and-capability",
  "AS-53/minimum-time-window-requires-declared-time-field",
]);

/** These resource cases split related wire observations without running a destructive fixture again. */
export const RESOURCE_PER_RECORD_LEGACY_CASES: ReadonlySet<string> = new Set([
  "RS-11/http-contract-confirmation-on-read",
  "RS-11/unsupported-version-rejected",
  "RS-7/tombstone-envelope-survives-sparse-fields",
  "RS-20/append_only-delta-compares-horizons-in-key-order",
  "RS-20/mutable_state-delta-compares-horizons-in-key-order",
  "RS-20/time-window-tombstones-only-for-visible-records",
  "RS-22/separated-date-time-window-uses-introspected-constraint",
  "RS-22/separated-date-window-uses-introspected-constraint",
  "RS-28/served-evidence-stays-inside-record-envelope",
]);

/** Legacy cases that make an isolated observation for a Core record. The aggregate verdict never substitutes for it. */
export const LEGACY_RECORD_CASES: Readonly<Record<string, { caseIds: readonly string[]; sample?: string }>> = {
  "4.7-23": {
    caseIds: [
      "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
      "RS-21/sync-checkpoint-binds-grant-and-requested-fields",
    ],
    sample: "Independent grants and changed requested fields only; stream, order and opening inputs are separate.",
  },
  "4.2-1a": {
    caseIds: [
      "4.2-1/append-only-retry-preserves-record-and-history",
      "4.2-2/conflicting-append-only-write-reports-producer-conflict",
    ],
  },
  "4.2-1b": {
    caseIds: [
      "4.2-1/append-only-retry-preserves-record-and-history",
      "4.2-2/conflicting-append-only-write-reports-producer-conflict",
    ],
  },
  "4.2-1b-v": {
    caseIds: [
      "4.2-1/append-only-retry-preserves-record-and-history",
      "4.2-2/conflicting-append-only-write-reports-producer-conflict",
    ],
  },
  // The authorization server's half of P3-2: after the owner narrows with delete, the revoked grant answers erase.
  // The client's half, deleting its copy, is the client's under Core line 2669 and is judged by the client records.
  "P3-2": { caseIds: ["AS-46/P3-narrowing-erases-old-grant-and-binds-new-fields"] },
  "8.L2424a": {
    caseIds: ["RS-19/expired-grant-refused"],
    sample: "Authentication error for a record list with an expired-grant bearer.",
  },
  "8.L2425a": {
    caseIds: ["RS-19/revoked-grant-refused"],
    sample: "Authentication error for a record list after grant revocation.",
  },
  "5.8-4-rs": {
    caseIds: ["RS-14/owner-view-uri-is-opaque"],
    sample: "Published view and two unknown identifiers on an owner records read.",
  },
  "8.L2054b": { caseIds: ["RS-16/metadata-issuer-list-matches-deployment-topology"] },
  "8.L2247b": { caseIds: ["RS-11/continuation-is-bound-to-the-selected-contract"] },
  "8.L2370a": { caseIds: ["RS-1/blob-range-support-is-advertised"] },
  "8.L2374a": { caseIds: ["RS-1/get-blob-bytes"], sample: "A 302 on an authorized blob fetch." },
  "RS-18c": {
    caseIds: [
      "RS-18/loopback-signed-url-expires-by-cache-deadline",
      "RS-18/loopback-signed-url-expires-by-introspection-deadline",
    ],
    sample: "Cached and uncached authorization deadlines for a signed blob URL.",
  },
  "RS-18d": {
    caseIds: [
      "RS-18/loopback-signed-url-expires-by-token-deadline",
      "RS-18/loopback-signed-url-expires-by-grant-deadline",
    ],
    sample: "Token and grant expiration as the binding signed-URL deadlines.",
  },
  "RS-26b": {
    caseIds: ["RS-26/refuses-projection-whose-meaning-needs-withheld-unit"],
    sample: "A numeric amount that cannot be disclosed independently of its withheld unit.",
  },
  "RS-25d": {
    caseIds: ["RS-25/freshness-snapshot-survives-collection-between-sync-pages"],
    sample: "A sync continuation after collection, with a separately opened session that shows the new freshness.",
  },
  "RS-25a": {
    caseIds: ["RS-25/freshness-page-membership-matches-frozen-grant"],
    sample: "One populated and one empty client record page under the same frozen grant.",
  },
  "RS-19-expired": { caseIds: ["RS-19/expired-grant-refused"], sample: "Record list with an expired-grant bearer." },
  "RS-19-revoked": {
    caseIds: ["RS-19/revoked-grant-refused"],
    sample: "Record list with a previously working bearer after grant revocation.",
  },
  "RS-23c": {
    caseIds: ["RS-23/redacted-reference-redelivered-after-target-deletion"],
    sample: "Sync from a checkpoint that served a redacted referring record, after restoration of the target.",
  },
  "7-1739-3": {
    caseIds: ["AS-44/D4-history-loss-pends-owner-action-and-fails-closed"],
    sample: "A lifecycle query for a live grant during terminal-history loss.",
  },
  "P2-1": { caseIds: ["AS-26/P2-package-sibling-remains-readable"] },
  "P2-2": { caseIds: ["AS-26/P2-package-sibling-remains-readable"] },
  "D2-1": { caseIds: ["AS-39/D2-expired-token-and-indistinguishable-grant-errors"] },
  "D2-2": { caseIds: ["AS-39/D2-expired-token-and-indistinguishable-grant-errors"] },
  "D2-3": { caseIds: ["AS-39/D2-expired-token-and-indistinguishable-grant-errors"] },
  "D3-4": { caseIds: ["AS-47/D3-recovery-only-queries-and-writes-covered-grants"] },
  "D5-1": { caseIds: ["AS-43/D5-deletion-date-only-after-authenticated-receipt"] },
  "O6-1": { caseIds: ["RS-2/O6-fresh-owner-grant-uses-own-recipient"] },
  "O6-2": { caseIds: ["RS-2/O6-fresh-owner-grant-uses-own-recipient"] },
  "8.L2226c": { caseIds: ["RS-7/expired-sync-cursor-reported-as-gone"] },
  // Core 2670 (P4 variant) and 2783: only this case reads the lifecycle deployment's crashAfterRetainingRevocation and
  // restartAfterRevocationCrash seams, so it states each record's own outcome.
  "P4-7": { caseIds: ["AS-44/P4-revocation-completes-after-durable-request-crash"] },
  "S10-revocation-16": { caseIds: ["AS-44/P4-revocation-completes-after-durable-request-crash"] },
  "S10-revocation-17": { caseIds: ["AS-44/P4-revocation-completes-after-durable-request-crash"] },
};

/** The verdict judges every cited record. */
const ALL = {} as const;

/** The case id (or its assertion-free prefix) mapped to the records its verdict leaves unobserved. */
export const CASE_JUDGEMENTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "AS-2a/authorization-family-public-capabilities": {
    "AS-2c":
      "needs a private-capability fixture: an owner-accepted capability that the public declaration lacks, with a valid request that only that capability makes feasible. The family's setEligibility control can only remove capability, so it cannot arrange one, and the case sends no such request",
    "AS-2d":
      "needs the private-capability fixture of AS-2c and an authenticated owner review of its request, where an optional unapproved stream is omitted, or a required-stream or minimum failure ends in access_denied identical to an ordinary refusal, with no private diagnostic reaching the client; the case never reaches that review",
  },
  "6.6-6/authorization-family-closed-detail-members": ALL,
  "AS-11a/authorization-family-canonical-resource-keys": {
    "AS-11b":
      "needs an otherwise valid resources request naming two independently observed eligible instances on one stream",
    "7-1403-5":
      "the clause is that resources appear only when instance_ids has exactly one handle; the fixture's one eligible instance never asks for resources with several, so a stream listing one handle does not show it. A stream that lists resources with other than one handle still fails this record",
  },
  "AS-34a/authorization-family-localized-display-binding": {
    "AS-34d":
      "needs adapter evidence of display text an earlier consent step showed (its text and language), to compare with the final re-display and the retained consent evidence; a client-side grant cannot show what an earlier step displayed",
  },
  "6.12-29/authorization-family-equivalent-refusal-transcripts": ALL,
  // AS-3a, AS-16a and AS-31a state each cited record's own outcome in their case (verdict "per-record"),
  // so the grant-shape records they decide need no entry here.
  "AS-57a/authorization-family-matched-private-selection-variants": ALL,
  // The preset and wildcard are expanded at review and in the issued grant. One resolution exchange decides AS-4 and 6.13-1,
  // so a refusal of the declared preset at review fails 6.13-1 with the product's answer and leaves AS-4 blocked by it.
  "AS-4/authorization-family-expanded-wildcard-and-preset": ALL,
  // AS-11a and AS-24a state each cited record's own outcome in their case (verdict "per-record"), so the grant
  // records they decide (7-1403-4, 7-1403-5, 7-1376-4) carry no entry here; an entry would force every-record.
  "AS-15a/authorization-family-exact-review-and-stale-approval": ALL,
  "AS-28a/authorization-family-reviewed-time-meaning-and-bounds": {
    "AS-28b":
      "needs a rendered relative label (such as 'last month') with a frozen clock and time zone to compare against the exact bounds shown, and an owner artifact or adapter record that the AS verified the label for those bounds; no review the family reads shows a label, and without one there is no positive evidence either way",
  },
  "AS-29a/authorization-family-pairwise-identifiers": {
    "7.4-2b":
      "the exchange shows one client keeps its subject and instance identifiers across two grants; it cannot show the AS never reassigns an identifier to another subject, because the family holds one subject. A changed identifier still fails this record",
    "7-1398-5":
      "the exchange shows one client's instance handles stay the same and differ for a second client; it reads one stream of one source, so it cannot show each handle is unique across sources, names the same instance in every stream, or is scoped to issuer, subject and client. A shared handle still fails this record",
    "AS-29b":
      "the exchange sees two grants of one client keep the same subject.id and instance handles, but not whether a client can reverse the identifier; no probe derives the internal identifier from the client's value. A shared or changed identifier still fails this record",
    "AS-29c":
      "needs a controlled representative login and the signed ID Token issued to it, to compare its sub with the authenticated grantor and not the represented subject; the pairwise sample does not independently validate which person authenticated on the target",
    "AS-29d":
      "needs an owner choice to disclose a global subject identifier to one client, compared with the default pairwise identifier, and the retained consent evidence for that choice; the grant alone cannot show that the owner chose it or what was retained (setIdentifierElection covers the 7.4 identifier records, not this binding evidence)",
  },
  // AS-30a/authorization-family-field-and-time-minima and AS-31a/authorization-family-request-commitments-and-retention-shape
  // declare their verdict per record on the case itself (verdict: "per-record"); an entry here would force every-record
  // and erase that split.
  "AS-30d/authorization-family-unmet-minimum-is-access-denied": ALL,
  "7.24-3/authorization-family-retention-duration-is-whole-days": ALL,
  "AS-46a/authorization-family-narrowing-by-revoke-and-reissue": {
    "AS-46a":
      "needs owner interface or adapter evidence of a synthetic security revocation, showing the ending, its reason and the disposition offer; the case narrows by owner choice and no control revokes for security",
    "AS-46b":
      "needs an owner-only decommission fixture whose inventory, stage of each disposition and warning for each delete no client has received can be compared; a client protocol exchange cannot show the owner's view, and no control starts a decommission",
    "AS-46d":
      "needs an ended synthetic grant that still holds data, an owner erasure control for it, and the lifecycle report that follows; the family has no owner path to request erasure for an ended grant",
  },
  "AS-21a/authorization-family-invalid-persisted-state-fails-closed": {
    "7-1477-1":
      "a MUST NOT about rebuilding missing facts from current configuration: the stand-in's configuration does not change between the persisted load and the read, so no exchange shows a rebuild from a changed configuration",
  },
  "AS-48a/authorization-family-retrieval-policy-audit": {
    "AS-48b":
      "needs the operator's per-hop policy decision for each redirect and the final URL (URL, decision, time), correlated to the fixture's redirect events; the client wire shows only the outcome",
    "AS-48c":
      "needs the operator's record of the socket destination for each connection, with the address validated immediately before it; the client wire cannot show which address the connection used",
  },
  // Held-data cases: each is one scripted scenario whose oracle states every cited cell item together.
  "4.11-3/accepts-redacted-reference-in-place": ALL,
  // Legacy client bindings that also cite a Core Section 4, 7 or 8 record or a Section 9 client cell.
  // Each names one duty the case's oracle already observes on the wire, so the verdict it returns
  // decides that record too; no case logic changed.
  "CL-5/full-resync-after-cursor-expired": ALL,
  "CL-7/unknown-error-code-keeps-http-status-authoritative": ALL,
  "CL-7/unknown-error-identifiers-do-not-break-parser": ALL,
  "CL-10/tombstone-matches-instance-and-record": ALL,
  "CL-15/ignores-list-and-record-response-extensions": ALL,
  "CL-32/rejects-unconfirmed-http-version-on-record-read": ALL,
  "CL-32/refuses-data-from-unconfirmed-http-version": ALL,
  "CL-32/pins-http-version-through-sync-pagination": ALL,
  "CL-3/changes-since-does-not-reuse-next-cursor": ALL,
  "CL-5/beginning-session-replaces-the-stored-copy": ALL,
  "CL-13/uninterpretable-grant-prevents-disclosure-request": ALL,
  "CL-13/disclosure-requests-follow-the-issued-result": ALL,
  "CL-14/accepts-projected-record-against-full-schema": ALL,
  "CL-16/ignores-unknown-evidence-type-and-role": ALL,
  "4.7-9/unverifiable-binding-supplies-no-provenance": ALL,
  "4.7-10/delivered-evidence-is-not-verification": ALL,
  "4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition": ALL,
  "CL-12/requests-detail-type-only-after-metadata-establishes-support": ALL,
  "CL-21/C1-reconciliation-while-holding": ALL,
  "CL-21/C1a-retry-unanswered-query": ALL,
  "CL-21/C1a-sustained-transport-failure-still-reconciles-daily": ALL,
  "CL-21/C1a-retry-after-does-not-exceed-daily-reconciliation": ALL,
  "CL-21/C1a-resumed-client-tries-before-ordinary-use": ALL,
  "CL-23/C9-retention-record-and-report-allowed": ALL,
  "CL-23/C9-retention-record-and-report-legally-prohibited": ALL,
  "CL-23/C9-retention-record-and-report-no-current-authentication": ALL,
  "CL-22/C4-first-receipt-survives-redelivery": ALL,
  "CL-22/C4-retention-earlier-than-erasure": ALL,
  "CL-6/C6-retention-from-first-acquisition": ALL,
  "CL-23/C6-owner-hash-is-identifiable": ALL,
  "CL-24/C8-downstream-absolute-deadlines": ALL,
  "CL-23/C8-backup-restore-replays-erasure": ALL,
  "CL-23/C9-event-legal-retention": ALL,
  "CL-23/C9-retained-report-carries-event-end": ALL,
  "CL-23/C9-unknown-legal-retention": ALL,
  "CL-21/C1-reacquisition-restarts-attempts-before-use": ALL,
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt": ALL,
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt": ALL,
  "CL-23/invalid-retention-duration-is-already-due": ALL,
  "CL-29/O8-owner-return-respects-use-limits": ALL,
  "CL-29/O8-owner-return-respects-retention": ALL,
  "CL-29/O1-independent-record-blocked": ALL,
  "CL-31/O3-expired-keep-confers-no-disclosure": ALL,
  "CL-31/O3-single-use-closed-confers-no-disclosure": ALL,
  "CL-31/O3-active-confers-no-disclosure": ALL,
  "CL-31/O3-fresh-assessment-confers-no-disclosure": ALL,
  "CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure": ALL,
  "CL-31/O9-non-identifiability-confers-no-disclosure": ALL,
  "CL-31/O10-legal-disclosure-is-limited-and-recorded": ALL,
  "CL-31/O10-legal-disclosure-omits-prohibited-record": ALL,
  // Client-role bindings added to the held-data rows above: each case's one observed verdict judges every
  // record it now cites, because the oracle reads the duty on the wire or in the captured state.
  "CL-2/grant-revocation-stops-further-requests": ALL,
  "CL-7/status-incompatible-code-does-not-override-status": ALL,
  "CL-9/later-read-stops-using-invalid-token": ALL,
  "CL-9/classification-after-token-expiry": ALL,
  "CL-9/before-use-after-token-expiry": ALL,
  "CL-9/before-use-after-family-loss": ALL,
  "CL-9/before-use-after-grant-revoked": ALL,
  "CL-20/first-use-requires-a-positive-assessment": ALL,
  "CL-22/C2-stop-use-on-receipt": ALL,
  "CL-22/C2-late-receipt-stops-use-at-once": ALL,
  "CL-22/C2-outage-late-receipt-stops-use-at-once": ALL,
  "CL-23/C5a-overdue-disposal-precedes-use-on-resume": ALL,
  "CL-25/P4-client-deletion-starts-while-as-unreachable": ALL,
  "CL-30/O2-independent-summary-blocked": ALL,
  "CL-30/O2-independent-score-blocked": ALL,
  "CL-30/O2-independent-embedding-blocked": ALL,
  "CL-30/O2-independent-shared-link-blocked": ALL,
  "CL-30/O2-independent-tool-call-blocked": ALL,
  "CL-30/O5-independent-reuse-is-not-processor-use": ALL,
  // Resource cases.
  "RS-6/structured-errors": ALL,
  "RS-2b/each-disclosure-under-one-grant": {
    "RS-2a":
      "the paired reads exercise only the grants' instance and field isolation, without other frozen constraints",
  },
  // Core 2498 is about the whole contract served under 0.1, which the alias probes do not read: they show only that
  // other identifiers do not select 0.1 (8.L2482e). The resource-server records judge that contract piece by piece.
  "RS-11a/version-selection-and-rejection": {
    "8.L2498c":
      "a comparison of the whole HTTP contract served under PDPP-Version 0.1 with Core 0.1; the alias probes show only that other identifiers do not select 0.1",
  },
  "RS-16a/metadata-names-issuer-and-query-base": ALL,
  // One time-bounded read per probe decides both the inclusive lower bound and the exclusive upper bound.
  "RS-22a/time-bounds-follow-the-frozen-type": ALL,
  "RS-26a/withheld-members-are-absent": ALL,
  "RS-30c/required-fields-survive-narrowing": ALL,
  "RS-32a/existing-and-invented-names-refused-alike": ALL,
  // Record reads and sync: each case is one scripted exchange whose single verdict judges every cited record.
  "RS-21a/tokens-bind-to-their-query-context": ALL,
  "RS-21b/session-order-expansion-and-opaque-tokens": {
    "RS-21a": "the case never replays a cursor or token against another grant or query context",
  },
  // Query surface: one client-token read per refused parameter. The probes decide the refusal; the order of the
  // refusal against declaration lookup is not visible on the wire, so each such clause stays Not verified.
  "RS-10/unknown-parameters-and-shapes-rejected": {
    "8.L2259a":
      "the probe shows a client-token expansion request is refused with 400 invalid_request; that refusal comes before declaration lookup is not visible on the wire, since a server that checks the declaration first returns the same reply",
    "8.L2334c":
      "the probe shows client-token expansion is refused; the owner-token half (owner reads support expand[]) needs an owner read, which this case does not make, and the refusal-before-lookup order is not visible on the wire",
    "8.L2222a":
      "the probe names the view 'basic', which the target may not publish; a 400 for an unknown view does not show that a valid view is refused on a client read, and the names the target publishes need an owner read this case does not make. An accepted view still fails this record",
  },
  "RS-9a/filter-rejected-before-declaration": {
    "RS-9a-lookup-order":
      "the probe shows a client filter on an undeclared field and on a declared field, exact and range, is refused with 400 invalid_request beside a served unfiltered list; a refusal made after a declaration check returns the same reply, so the order is not visible on the wire",
  },
  "RS-15a/client-stream-metadata-is-a-grant-projection": {
    "RS-15b":
      "the probe shows the client metadata carries no query, view or relationship capability; the clause that no source-declaration change made after grant issuance reaches the metadata needs a declaration change between issuance and the read, and the family has no control for one",
    "RS-15c":
      "the probe shows the client metadata carries no query, view or relationship capability; the clause that no source-declaration change made after grant issuance reaches the metadata needs a declaration change between issuance and the read, and the family has no control for one",
  },
  "RS-13/owner-reads-records-without-a-grant": ALL,
  "8.3-2b/internal-subject-id-absent-from-record-reads-and-refusals": ALL,
  // AS-20/token-family-no-single-use-refresh-token is per-record (listed in PER_RECORD_CASES): its case decides each
  // record separately and lists here only the records no exchange in the stand-in can show.
  "AS-35/token-family-continuous-token-finite-expiration": {
    "8.L2000b":
      "the record duty applies only to a token with no expiration; the clean stand-in issues none, and the no-expiration omission is judged in S10-token-security-9 under its stated condition",
  },
  "AS-20/token-family-no-single-use-refresh-token": {
    "S10-token-security-14":
      "serialized refresh and family revocation needs a revocation that races a refresh; the suite sends one exchange at a time, so no interleaving is observed",
    "S10-token-security-20":
      "the upgrade rule concerns a bearer issued before an upgrade; the stand-in is a fresh instance with no pre-upgrade state, so no upgrade is observed",
    "S10-token-security-21a":
      "the upgrade rule concerns a live refresh family left from before an upgrade; the stand-in has no pre-upgrade family, so no upgrade is observed",
    "S10-token-security-21b":
      "the same upgrade state as S10-token-security-21a, reached only when the covered bearer is presented for renewal; no pre-upgrade family exists to present",
  },
  "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed": ALL,
  "8.L1995a/token-family-introspection-response-members": {
    "8.L2002a":
      "the per-stream instance bindings are returned only to the resource server that authenticates to introspection, and AS-18b forbids returning them to a client; the suite introspects as a client, so the entries this duty names are not in the response it reads",
    "8.L2002b":
      "the owner-token instance bindings are returned only to the resource server that authenticates to introspection, and AS-18b forbids returning them to a client; the suite introspects as a client, so the entries this duty names are not in the response it reads",
    "8.L2006a":
      "the complete enforcement context includes pdpp_instance_bindings, which only the authenticated resource server receives; the client-facing response the suite reads must not carry them, so the completeness of the resource-server response is not observed",
    "AS-18a":
      "for a separated AS and RS the bindings come back in the resource server's authenticated introspection response; the suite has no authenticated resource-server introspection call, so that response is not observed",
  },
  "AS-10/token-family-first-single-use-window": {
    "7.L1483-1":
      "the Core duty says the first single_use token's expiration SHOULD be short but gives no numeric bound, so the suite has no threshold to judge the observed lifetime against; the lifetime is measured by this case and the duty is left to the owner's review",
  },
  "S10-token-security-12/token-family-code-replay-refused": ALL,
  "AS-19a/token-family-concurrent-code-redemption": ALL,
  // Its interruption control, `crashAfterNextRevocation`, stops the AS after every effect. The records that need a stop
  // between durable retention and the first effect (S10-revocation-16, S10-revocation-17, P4-7) are decided by
  // AS-44/P4-revocation-completes-after-durable-request-crash, which reads the lifecycle deployment's crash seams.
  "AS-25/token-family-retired-refresh-disposition-after-interruption": ALL,
  "8.10-1/freshness-lists-each-authorized-instance-once": {
    "8.L2184a":
      "when the server's last collection really finished is neither controllable nor observable from the wire, so a last_success_at cannot be checked against it",
    "8.10-8":
      "whether the server can safely establish which collections are relevant is internal to it, so from the wire a null and a timestamp both conform",
  },
  "8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity": {
    "8.L2195f":
      "no control runs two collections in a known order, so a later collection never moving a client's value backwards is not observed",
  },
};

/**
 * Cases whose run returns one outcome for each record it observes. A record a case does not observe is left out of
 * its outcomes and stays Not verified, so no unjudged reason is needed for it.
 */
const PER_RECORD_CASES: ReadonlySet<string> = new Set([
  // What the reads exclude (RS-22c, RS-22b) and that a valid record is still served (RS-22a) are separate observations.
  "RS-22c/absent-or-invalid-time-excluded-everywhere",
  // Accepting the valid identity (AS-50a, 6.R1023-1) and keeping identity refusal apart from policy denial (AS-50b) are separate observations.
  "AS-50a/authorization-family-hosted-identity-and-policy",
  // Entry matching, callback binding and the noninteractive responses are separate observations of AS-52a to AS-52c.
  "AS-52a/authorization-family-owner-independent-entry-points",
  // Each record is decided by the facts of the issued view and field-list grants that it names: sort field, floor, fields.
  "AS-13a/authorization-family-resolved-views-and-frozen-sort",
  "AS-7a/authorization-family-attributed-claims-and-requester-display",
  "AS-34a/authorization-family-localized-display-binding",
  // Canonical and literal resource keys: AS-11a and AS-11c share one refusal verdict; 4.6-7a is decided by the issued keys alone.
  "AS-11a/authorization-family-canonical-resource-keys",
  // Closed enums and languages (AS-22a, AS-22b) and the embedded stream schema meta-validation (5.R798-2) are separate probes.
  "AS-22a/authorization-family-closed-declaration-enums-and-languages",
  // Declaration retrieval: the audit's per-hop decisions decide each Core 5.R942 and 5.R944 duty as its own observation.
  "AS-48a/authorization-family-retrieval-policy-audit",
  // Equivocation under an accepted key (5.10-4) and no ordering from declaration_version (5.10-4-mn) are separate observations.
  "5.10-4/authorization-family-declaration-equivocation",
  // One confidential interruption and retry decides the disposition, the retry and the ending as separate observations.
  "AS-25/token-family-retired-refresh-disposition-after-interruption",
  // One instance exchange decides the handle rules, the instance selector and the not-covered refusal as separate observations.
  "RS-23a/instance-handles-on-records-and-reads",
  // One request-shape exchange: unknown parameters decide the parameter rules; the view probe fails 8.L2222a when a view is accepted.
  "RS-10/unknown-parameters-and-shapes-rejected",
  // The error table sweep: each refusal is its own probe, and each cited error record is decided by the probes it names.
  "RS-6/structured-errors",
  // The PDPP-Version exchanges: absent, exact, alias and malformed values are separate observations.
  "RS-11a/version-selection-and-rejection",
  "RS-15a/client-stream-metadata-is-a-grant-projection",
  "RS-14/owner-stream-metadata-is-whole",
  "RS-5b/client-request-predicates-rejected",
  // One blob exchange decides the instance selector (8.15-1, 8.15-2) as separate observations.
  "RS-23e/blob-fetch-requires-instance-id",
  // One challenge exchange decides the RFC 9728 pointer, scheme and rejected-token clauses as separate observations.
  "RS-16a/protected-resource-metadata-and-challenge",
  // One metadata read and two query reads decide the token-kind list (8.L2045a) and the self-export flag (8.L2046a)
  // as separate observations.
  "8.L2045a/metadata-token-kinds-and-self-export-match-reads",
  // One blob exchange decides the readable-reference rule as separate refusals, not as one verdict.
  "RS-18a/blob-served-only-through-a-readable-reference",
  // One refresh exchange decides rotation, family linkage, successor activity and the refresh-issued lifetime as separate observations.
  "AS-20/token-family-no-single-use-refresh-token",
  // One positive introspection exchange decides the client-facing members (8.L1995a and siblings) and S10-token-security-3 as separate observations.
  "8.L1995a/token-family-introspection-response-members",
  // One single-use exchange decides the first token's window (AS-10) and its positive introspection's exp (8.L2000a) as separate observations.
  "AS-8/token-family-immediate-introspection-revocation",
  "AS-10/token-family-first-single-use-window",
  // One expiry exchange decides the continuous token's finite expiration and the agreement of expires_in with exp as separate observations.
  "AS-35/token-family-continuous-token-finite-expiration",
  // Freshness: one listing, metadata and records exchange decides each instance and member rule as its own observation.
  "8.10-1/freshness-lists-each-authorized-instance-once",
  // Freshness values: the declared granularity, alignment, interval and a change outside the grant are separate observations.
  "8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity",
  // A sync session's first page and its repeated snapshot are separate observations.
  "8.L2197a/sync-session-repeats-its-freshness-snapshot",
  // One introspected read decides the call count, the RS's authentication and the RFC 7662 request form as separate observations.
  "8.L2006c/rs-resolves-each-request-with-one-authenticated-introspection",
  // The 60-second bound and the exp bound on cached positive answers are separate reads.
  "8.L1957b/rs-cached-introspection-ages-out",
  // Each changed activity or kind answer is its own read; 8.L1961a joins the three unrecognized-kind reads.
  "8.1-4/rs-enforces-activity-and-kind-from-the-answer",
  // Each changed grant context is its own read; 8.3-14 joins the two malformed-floor reads.
  "8.L2006b/rs-enforces-the-grant-context-from-the-answer",
]);

/** The case with its judgement declared. A single-record case needs none. */
export function judged<Kind extends keyof FamilyAdapters>(testCase: FamilyCase<Kind>): FamilyCase<Kind> {
  if (PER_RECORD_CASES.has(testCase.caseId)) {
    // A per-record case may still name records it leaves unobserved; its own `unjudged` wins.
    return {
      ...testCase,
      verdict: "per-record",
      unjudged: { ...CASE_JUDGEMENTS[testCase.caseId], ...testCase.unjudged },
    };
  }
  const entry = CASE_JUDGEMENTS[testCase.caseId];
  if (entry === undefined || testCase.requirements.length < 2) {
    return testCase;
  }
  return { ...testCase, verdict: "every-record", unjudged: { ...entry, ...testCase.unjudged } };
}
