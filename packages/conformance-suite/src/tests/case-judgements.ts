// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which cited records a multi-record family case's one verdict judges.
//
// A case that cites several records gives one verdict. The runner states that verdict for a
// record only when the case declares it judges the record, so a pass never covers a record the
// case did not observe and a failure is never filed under a record it did not violate. Each entry
// below was settled by reading what the case observes against the cited Core sentence. A record
// listed with a reason stays Not verified in this case; another case, or a new one, must observe it.

import type { FamilyCase } from "../harness/runner.ts";
import type { FamilyAdapters } from "../harness/family.ts";

/** The verdict judges every cited record. */
const ALL = {} as const;

/** The case id (or its assertion-free prefix) mapped to the records its verdict leaves unobserved. */
export const CASE_JUDGEMENTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "AS-2a/authorization-family-public-capabilities": {
    "AS-2c": "the case sends no request that is feasible only under privately accepted capabilities",
    "AS-2d": "the case never reaches authenticated review, where owner-dependent omission or access_denied is decided",
  },
  "AS-5a/authorization-family-one-selection-form": ALL,
  "AS-6a/authorization-family-extension-purpose": {
    "AS-6c": "a MAY-reject choice under local policy has no observable obligation",
  },
  "AS-14a/authorization-family-closed-processing-permissions": ALL,
  "AS-27a/authorization-family-typed-time-bounds": {
    "AS-27a": "the case submits requests, not declarations naming an ineligible consent_time_field",
    "AS-27c": "the case does not show that the public error is confined to public invalidity",
    "AS-27d": "the case never varies a privately accepted declaration against an eligibility failure",
    "AS-27f": "the case never inspects an issued time_constraint.type",
  },
  "AS-7a/authorization-family-attributed-claims-and-requester-display": ALL,
  "AS-34a/authorization-family-localized-display-binding": {
    "AS-34d": "the case does not compare display text from an earlier consent step",
  },
  "AS-52a/authorization-family-owner-independent-entry-points": ALL,
  "6.12-29/authorization-family-equivalent-refusal-transcripts": ALL,
  "AS-56a/authorization-family-independent-recipient-disclosure": {
    "AS-56d": "the case reads review rows and never exercises the closed processing-permission rules",
  },
  "AS-57a/authorization-family-matched-private-selection-variants": ALL,
  "AS-3a/authorization-family-complete-grant-and-protected-delivery": ALL,
  "AS-11a/authorization-family-canonical-resource-keys": ALL,
  "AS-13a/authorization-family-resolved-views-and-frozen-sort": ALL,
  "AS-15a/authorization-family-exact-review-and-stale-approval": ALL,
  "AS-16a/authorization-family-retained-declaration-through-issuance": ALL,
  "AS-24a/authorization-family-independent-grant-identities": ALL,
  "AS-28a/authorization-family-reviewed-time-meaning-and-bounds": {
    "AS-28b": "the case never shows a relative label, so it cannot judge when one is allowed",
  },
  "AS-29a/authorization-family-pairwise-identifiers": {
    "AS-29c": "the case never inspects an ID Token sub or a representative's authentication",
    "AS-29d": "the case never has the owner choose to disclose a global subject identifier",
  },
  "AS-30a/authorization-family-field-and-time-minima": {
    "AS-30d": "the case observes the unmet-minimum access_denied half only, not a malformed minimum",
  },
  "AS-31a/authorization-family-request-commitments-and-retention-shape": ALL,
  "7.24-3/authorization-family-retention-duration-is-whole-days": ALL,
  "AS-46a/authorization-family-narrowing-by-revoke-and-reissue": {
    "AS-46a": "the case narrows by owner choice and never shows a security revocation or its reason",
    "AS-46b": "the case never reaches decommission",
    "AS-46d": "the case does not request erasure for an ended grant",
  },
  "AS-51a/authorization-family-required-fields-in-review-and-results": {
    "AS-51c": "the fixture's floor is never empty, so an empty array is not observed",
    "AS-51d": "the case reads the set once and does not follow it across the grant's life",
  },
  "AS-53a/authorization-family-omission-and-required-ineligibility": ALL,
  "AS-21a/authorization-family-invalid-persisted-state-fails-closed": ALL,
  "AS-22a/authorization-family-closed-declaration-enums-and-languages": {
    "AS-22c": "a MAY-reject choice has no observable obligation",
  },
  "AS-23a/authorization-family-same-revision-representative-approval": ALL,
  "AS-36d/authorization-family-no-implicit-processing-authority": {
    "AS-36d": "the detail requests no processing permission, so the condition of this record is absent",
  },
  "AS-48a/authorization-family-retrieval-policy-audit": {
    "AS-48b": "per-redirect and final-URL validation needs a deployment capture, not this synthetic resolver",
    "AS-48c": "validating the address just before each connection needs a deployment capture",
  },
  "AS-50a/authorization-family-hosted-identity-and-policy": ALL,
  // Held-data cases: each is one scripted scenario whose oracle states every cited cell item together.
  "4.11-3/accepts-redacted-reference-in-place": ALL,
  "CL-22/C4-first-receipt-survives-redelivery": ALL,
  "CL-6/C6-retention-from-first-acquisition": ALL,
  "CL-23/C6-owner-hash-is-identifiable": ALL,
  "CL-24/C8-downstream-absolute-deadlines": ALL,
  "CL-23/C8-backup-restore-replays-erasure": ALL,
  "CL-23/C9-event-legal-retention": ALL,
  "CL-23/C9-unknown-legal-retention": ALL,
  "CL-21/C1-reacquisition-restarts-attempts-before-use": ALL,
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt": ALL,
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt": ALL,
  "CL-23/invalid-retention-duration-is-already-due": ALL,
  "CL-29/O8-owner-return-respects-use-limits": ALL,
  "CL-29/O8-owner-return-respects-retention": ALL,
  "CL-31/O10-legal-disclosure-is-limited-and-recorded": ALL,
  "CL-31/O10-legal-disclosure-omits-prohibited-record": ALL,
  // Resource cases.
  "RS-2b/each-disclosure-under-one-grant": ALL,
  "RS-22c/absent-or-invalid-time-excluded-everywhere": ALL,
  "RS-23e/blob-fetch-requires-instance-id": {
    "RS-23a": "the case sees instance_id on a blob fetch_url only, not on every record and tombstone served",
  },
  "RS-20d/owner-tombstones-say-why": {
    "RS-20c": "the case reads with an owner token and never sees a client tombstone",
  },
  "RS-21b/session-order-expansion-and-opaque-tokens": {
    "RS-21a": "the case never replays a cursor or token against another grant or query context",
  },
  "8.3-2b/internal-subject-id-absent-from-record-reads-and-refusals": ALL,
  "AS-44i/token-family-ended-grant-bindings-kept-while-erasure-is-owed": ALL,
};

/** The case with its judgement declared. A single-record case needs none. */
export function judged<Kind extends keyof FamilyAdapters>(testCase: FamilyCase<Kind>): FamilyCase<Kind> {
  const entry = CASE_JUDGEMENTS[testCase.caseId];
  if (entry === undefined || testCase.requirements.length < 2) {
    return testCase;
  }
  return { ...testCase, verdict: "every-record", unjudged: { ...entry, ...testCase.unjudged } };
}
