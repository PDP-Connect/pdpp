// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The single declared registry of proof-of-failure entries. The discrimination
// tests run these rows; `case-proof-coverage.test.ts` reads the same data to
// assert that every registered case has at least one. Keeping the rows here,
// rather than inside a test file, lets both consumers read data instead of
// scraping source text.

import type { ClientDefect } from "../../src/harness/client-adapter.ts";
import type { Defect } from "../../src/targets/self-test-server.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "../../src/tests/authorization-review-privacy.ts";
import { CONSENT_IDENTITY_CASES } from "../../src/tests/consent-identity-evidence.ts";
import { CONSENT_LANGUAGE_CASES } from "../../src/tests/consent-language-evidence.ts";
import { DECLARATION_ADMISSION_CASES } from "../../src/tests/declaration-admission.ts";
import { HELD_DATA_CASES } from "../../src/tests/held-data.ts";
import { HELD_DATA_CLOCK_CASES } from "../../src/tests/held-data-clock.ts";
import { HELD_DATA_RECONCILIATION_CASES } from "../../src/tests/held-data-reconciliation.ts";
import { HELD_DATA_RECORD_CASES } from "../../src/tests/held-data-records.ts";
import { INDEPENDENT_RECIPIENT_CASES } from "../../src/tests/independent-recipient.ts";
import { LIFECYCLE_CACHE_CASES } from "../../src/tests/lifecycle-cache.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_ELECTION_CASES } from "../../src/tests/lifecycle-election.ts";
import { LIFECYCLE_ERASURE_EVIDENCE_CASES } from "../../src/tests/lifecycle-erasure-evidence.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "../../src/tests/lifecycle-issuance.ts";
import { LIFECYCLE_PROCESSING_AUTHORITY_CASES } from "../../src/tests/lifecycle-processing-authority.ts";
import { LIFECYCLE_ORDERING_CASES } from "../../src/tests/lifecycle-ordering.ts";
import { LIFECYCLE_RECORDED_EVENT_CASES } from "../../src/tests/lifecycle-recorded-events.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "../../src/tests/lifecycle-recovery.ts";
import { LIFECYCLE_RETENTION_REPORT_CASES } from "../../src/tests/lifecycle-retention-reports.ts";
import { LIFECYCLE_REVOCATION_CASES } from "../../src/tests/lifecycle-revocation.ts";
import { LIFECYCLE_WIRE_OBSERVATION_CASES } from "../../src/tests/lifecycle-wire-observation.ts";
import { OPERATOR_HTTP_CASES } from "../../src/tests/operator-http.ts";
import { PASSIVE_OPERATOR_EVIDENCE_CASES } from "../../src/tests/passive-operator-evidence.ts";
import { PROCESSING_PROFILE_CASES } from "../../src/tests/processing-profiles.ts";
import { SELECTION_REQUEST_SHAPE_CASES } from "../../src/tests/selection-request-shape.ts";
import { SELECTION_RESOLUTION_CASES } from "../../src/tests/selection-resolution.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../../src/tests/separated-introspection.ts";
import { TOKEN_LIFECYCLE_CASES } from "../../src/tests/token-lifecycle.ts";
import { HELD_DATA_PROOFS } from "./held-data-deployment-proofs.ts";
import { LIFECYCLE_PROOFS } from "./lifecycle-deployment-proofs.ts";

// This proof exercises the source-artifact family registry, not the legacy ALL_CASES list.
export const SOURCE_ARTIFACT_PLATFORM_PROOFS = [
  {
    caseId: "4.8-1/uses-reserved-source-timestamp-names",
    proof: "source-reserved-names.test.ts",
    fault: "4.8-1",
    unaffected: "4.6-3/primary-key-string-types",
  },
] as const;

// The focused family tests run these seeds and check the neighboring verdicts.
export const FAMILY_AUDIT_PROOFS = {
  cursorPosition: { record: "RS-21c", defect: "readable-position", permitted: "deterministic-opaque" },
  ownerOperation: { record: "8.L1960a", defect: "success-on-denied-operation", permitted: "structured-forbidden" },
  tokenKindMetadata: { record: "8.L2045a", defect: "advertise-unimplemented-profile-kind" },
  freshness: { record: "8.L2179a", defect: "empty-client-freshness" },
  ownerDelete: {
    record: "8.L2345c",
    defect: "owner-delete-success-without-removal",
    singleInstanceDefect: "single-instance-delete-success-without-removal",
  },
  narrowingDisclosures: [
    ["opposite-keep", "keep", "The client cannot keep using data under the old grant outside the new grant."],
    [
      "opposite-delete",
      "delete",
      "The client need not delete its old copy; erasure exclusions allow reading it again.",
    ],
    [
      "negated-keep",
      "keep",
      "It is false that the client can keep using its existing copy on the old grant's terms, including data outside the new grant.",
    ],
  ],
  syncOrder: { record: "8.L2245e", defect: "sync-sorts-by-key-before-instance" },
  pinnedHorizon: {
    record: "8.L2255a",
    defect: "leak-insert-on-extra-sync-page",
    nextSessionDefect: "omit-insert-from-next-sync",
  },
} as const;

export const TARGET_DISCRIMINATION_MATRIX: readonly {
  readonly caseId: string;
  readonly defect: Defect;
}[] = [
  { caseId: "RS-11/http-contract-confirmation-on-read", defect: "omit-implicit-http-version" },
  { caseId: "RS-11/http-contract-confirmation-on-read", defect: "accept-quoted-http-version" },
  { caseId: "RS-8/no-sync-token-before-terminal-page", defect: "publish-sync-token-before-terminal-page" },
  { caseId: "RS-2/ungranted-stream-refused", defect: "ignore-grant-streams" },
  { caseId: "RS-2/ungranted-stream-refused", defect: "refuse-bare-granted-read" },
  { caseId: "RS-2/ungranted-stream-refused", defect: "misclassify-stream-denial" },
  {
    caseId: "RS-2/field-projection-not-exceeded",
    defect: "ignore-field-projection",
  },
  {
    caseId: "RS-2/field-projection-not-exceeded",
    defect: "serve-undeclared-extra-field",
  },
  {
    caseId: "RS-2/field-projection-not-exceeded",
    defect: "malformed-narrowed-read",
  },
  {
    caseId: "RS-9/client-token-exact-filter-rejected",
    defect: "accept-client-filters",
  },
  {
    caseId: "RS-9/client-token-filter-rejected-whether-or-not-declared",
    defect: "client-filter-reports-unknown-field",
  },
  {
    caseId: "RS-9/client-token-filter-rejected-whether-or-not-declared",
    defect: "client-filter-reports-unsupported-operator",
  },
  {
    caseId: "RS-9/client-token-filter-rejected-whether-or-not-declared",
    defect: "accept-client-range-filter",
  },
  {
    caseId: "RS-9/owner-view-and-fields-are-mutually-exclusive",
    defect: "accept-owner-view-and-fields-together",
  },
  // The `view` and `expand_limit[...]` rows of Section 8's client-token
  // parameter table are separate clauses (8.9-3 and 8.9-5) from the filter row
  // above, and a server can honour one while rejecting another.
  //
  // `view` pairs with `serve-client-token-view`, not `accept-client-filters`,
  // and the difference was found by this test rather than reasoned about: under
  // `accept-client-filters` the self-test server still refuses `view` through
  // its GENERIC unknown-parameter branch (`view` is not in KNOWN_PARAMS), so
  // the first version of this row passed a target that had never implemented
  // the client-token `view` rule. The defect below serves the view instead,
  // which is the violation clause 8.9-3 actually describes.
  {
    caseId: "RS-9/client-token-view-rejected",
    defect: "serve-client-token-view",
  },
  {
    caseId: "RS-9/client-token-expand-limit-rejected",
    defect: "accept-client-filters",
  },
  // Clause 8.9-11. Paired with a defect that accepts a GENUINE cursor under the
  // wrong direction, not with `crash-on-bad-cursor`: the cursor this case
  // replays is one the server minted moments earlier, so any oracle that only
  // validates cursor syntax would pass both runs and prove nothing.
  {
    caseId: "RS-6/order-mismatched-cursor-rejected",
    defect: "accept-order-mismatched-cursor",
  },
  { caseId: "RS-10/unknown-parameter-rejected", defect: "ignore-unknown-params" },
  {
    caseId: "RS-10/owner-filter-unknown-field-rejected",
    defect: "ignore-owner-filter-unknown-field",
  },
  {
    caseId: "RS-10/unsupported-bracketed-shape-rejected",
    defect: "ignore-unknown-params",
  },
  {
    caseId: "RS-10/owner-expand-undeclared-relation-rejected",
    defect: "ignore-owner-expand-undeclared-relation",
  },
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    defect: "truncate-owner-metadata",
  },
  // RS-14 checks five independent things (schema presence, schema content,
  // views, relationships, query capability). truncate-owner-metadata above
  // proves only schema-truncation-plus-everything-else-dropped; a mutation
  // that drops everything and fails at the schema-presence check would not
  // prove the views/relationships/query checks ever run. Each row below pairs
  // the case with a defect that corrupts exactly one category and leaves the
  // rest of the document (including schema field presence) intact, so each
  // failure is independent proof of the category's own check.
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    defect: "corrupt-owner-schema-field-type",
  },
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    defect: "omit-owner-views",
  },
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    defect: "corrupt-owner-views",
  },
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    defect: "omit-owner-relationships",
  },
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    defect: "corrupt-owner-relationships",
  },
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    defect: "omit-owner-query",
  },
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    defect: "corrupt-owner-query",
  },
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    defect: "omit-owner-schema-required-field",
  },
  {
    caseId: "RS-14/owner-metadata-full-current-document",
    defect: "corrupt-owner-schema-nested-constraint",
  },
  {
    caseId: "RS-15/client-metadata-projection-closed",
    defect: "leak-current-metadata",
  },
  {
    caseId: "RS-16/401-carries-resource-metadata-challenge",
    defect: "weak-401-challenge",
  },
  { caseId: "RS-19/revoked-grant-refused", defect: "ignore-revocation" },
  // Added after independent review: these three are negative-shaped oracles
  // (they exist to catch a cross-subject leak, a fake self-export declaration,
  // and syntax-derived token kind) and previously had only a passes-clean
  // control, which does not show the assertion can fire.
  {
    caseId: "RS-4/token-kind-not-inferred-from-syntax",
    defect: "infer-token-kind-from-syntax",
  },
  { caseId: "RS-12/foreign-subject-cannot-read", defect: "ignore-subject-scope" },
  {
    caseId: "RS-6/ungranted-stream-error-classification",
    defect: "misclassify-stream-denial",
  },
  { caseId: "RS-6/malformed-cursor-rejected", defect: "crash-on-bad-cursor" },
  {
    caseId: "RS-10/oversized-limit-clamped-with-warning",
    defect: "silent-limit-clamp",
  },
  {
    caseId: "RS-13/self-export-supported",
    defect: "declare-self-export-but-refuse",
  },
  {
    caseId: "AS-14/reserved-ai-training-permission-refused",
    defect: "accept-unsupported-training-permission",
  },
  {
    caseId: "AS-15/final-approval-artifact-carries-requested-resources",
    defect: "drop-requested-resources",
  },
  {
    caseId: "AS-14/reserved-ai-training-permission-not-advertised",
    defect: "advertise-unsupported-training-permission",
  },
  // Selection-time validation. Each defect models the server taking the
  // client's word for something the retained declaration is supposed to settle.
  {
    caseId: "AS-2/undeclared-stream-refused",
    defect: "accept-undeclared-selection",
  },
  {
    caseId: "AS-2/undeclared-field-refused",
    defect: "accept-undeclared-selection",
  },
  {
    caseId: "AS-2/unrecognized-preset-refused",
    defect: "accept-undeclared-selection",
  },
  // Clause 6.8-3. Paired with `accept-malformed-stream-list` rather than
  // `accept-undeclared-selection`, because both shapes are built from names the
  // retained snapshot DOES declare: a server that validates every name against
  // the snapshot and stops there accepts them both, so the undeclared-selection
  // defect would leave these oracles passing against a violating target.
  {
    caseId: "AS-2/wildcard-beside-named-stream-refused",
    defect: "accept-malformed-stream-list",
  },
  {
    caseId: "AS-2/duplicate-stream-name-refused",
    defect: "accept-malformed-stream-list",
  },
  // ---- Core Section 5 views (clauses 5.6-2, 5.6-2a, 5.6-3, 6.8-1) ----
  //
  // Each view oracle pairs with a defect that violates ITS clause and no other.
  // That separation was checked rather than assumed: the four defects were run
  // against all four cases, and each case failed only under its own. A shared
  // defect would have left the narrower oracles passing against a target that
  // violates only the clause they are supposed to own.
  //
  // Clause 5.6-2 binds the AS's view DEFINITIONS, not a request, so its defect
  // corrupts the definition (adding a field no schema declares) rather than
  // sending a bad request — a bad request is refused for an unrelated reason
  // and would prove nothing about view validation.
  {
    caseId: "AS-12/view-within-declared-schema",
    defect: "define-view-with-undeclared-field",
  },
  // Clause 5.6-2a. The defect re-resolves the view at READ time instead of
  // serving the field list frozen at issuance, which is the only way an
  // already-approved grant can silently widen. Without it a grant's projection
  // never changes and the case would pass against a target that has no view
  // evolution at all.
  {
    caseId: "AS-13/view-evolution-does-not-widen-an-issued-grant",
    defect: "widen-existing-grants-on-view-change",
  },
  // Clause 5.6-3. The defect searches for a known view name INSIDE the supplied
  // URI — the "helpful normalization" shape of treating an opaque identifier as
  // structured. A defect that simply rejected everything would leave this
  // oracle passing for the wrong reason.
  {
    caseId: "AS-13/unrecognized-view-uri-treated-as-opaque",
    defect: "resolve-view-uri-by-substring",
  },
  { caseId: "RS-14/owner-view-uri-is-opaque", defect: "resolve-owner-view-by-substring" },
  // Clause 6.8-1. Both halves of the request are individually valid (a real
  // view, real declared fields), so only a server checking the COMBINATION
  // refuses it; no existing field- or name-validation defect produces this.
  {
    caseId: "AS-2/view-and-fields-mutually-exclusive",
    defect: "accept-view-and-fields-together",
  },
  // Clauses 5.3-7 and 6.11-14. The defect accepts `time_range` on a stream that
  // declares no `consent_time_field`, which is the violation both clauses name.
  // No existing defect produces it: every field- and name-validation defect
  // operates on the selection's CONTENT, while this one is about a capability
  // the stream's declaration never claimed.
  {
    caseId: "AS-2/time-range-without-consent-time-field-refused",
    defect: "accept-time-range-without-consent-time-field",
  },
  // ---- The final approval artifact (clauses 7.2-2, 6.3-2, 7.2-4) ----
  //
  // Clause 6.3-2 has two halves and a server can fail either alone, so the
  // oracle is proved by a bespoke row (f35-consent-review-model.test.ts): the
  // synthetic format never shows the claims rendered, so Core 1411 leaves its
  // mismatches unjudged and only the consent review model can fail them.
  // Clause 7.2-4. The oracle searches the grant by claim CONTENT at any depth
  // rather than for a `client_claims` key, so a server that leaked the claims
  // under another name or nested in a stream row is caught too.
  {
    caseId: "AS-3/client-claims-stay-outside-the-resolved-grant",
    defect: "leak-client-claims-into-grant",
  },
  // ---- Declaration trust (clauses 5.8-2, 5.8-4) ----
  //
  // One defect per clause, each confirmed to fail its own case and no other.
  // They have to be separate: the two obligations are checked in sequence, so
  // a shared defect would let the first refusal mask the others and leave the
  // later oracles passing against a server that never implements them.
  {
    caseId: "AS-16/provider-native-source-id-mismatch-refused",
    defect: "accept-provider-native-id-mismatch",
  },
  // The equivocation defect does the opposite of BOTH halves of 5.8-4: it
  // accepts the second document and overwrites what was retained. The oracle
  // checks both, so a server that refuses correctly but has already clobbered
  // its retained copy still fails.
  {
    caseId: "AS-16/declaration-equivocation-refused-and-prior-content-retained",
    defect: "accept-declaration-equivocation",
  },
  {
    caseId: "AS-5/both-streams-and-preset-refused",
    defect: "accept-malformed-selection",
  },
  {
    caseId: "AS-5/neither-streams-nor-preset-refused",
    defect: "accept-malformed-selection",
  },
  // AS-6 is the inverted one: the defect is OVER-refusal, so the violating
  // target rejects a request the clean one accepts.
  {
    caseId: "AS-6/unregistered-purpose-not-rejected",
    defect: "reject-unregistered-purpose",
  },
  // AS-2 field-selection validation reuses accept-undeclared-selection: the
  // self-test server's exact-match field check (firstUndeclaredReason) is the
  // one path both a nonexistent field name and a dotted nested-field selector
  // fail, and that check is exactly what the defect bypasses.
  {
    caseId: "AS-2/nonexistent-field-refused",
    defect: "accept-undeclared-selection",
  },
  {
    caseId: "AS-2/dotted-nested-field-refused",
    defect: "accept-undeclared-selection",
  },
  // Clause 10.2-4. The defect changes ONLY the two cache headers: the token is
  // valid, the status is 200, and every other case still passes against it. So
  // this row is the only thing standing between the clause and an oracle that
  // would pass against a server which never set the headers at all.
  {
    caseId: "AS-9/token-response-forbids-caching",
    defect: "token-response-without-no-store",
  },
  // Clause 7.4-2, the grant-schema version axis. Paired with a defect that
  // ENFORCES the unknown-schema grant rather than with anything touching the
  // PDPP-Version header: Core forbids conflating the two axes, and a defect on
  // the header axis would let this case pass against a server that never looks
  // at `grant.version` at all — the exact violation it exists to catch.
  {
    caseId: "RS-11/unsupported-grant-schema-version-rejected",
    defect: "accept-unsupported-grant-schema-version",
  },
  // Clause 6.2-2. The defect leaks three DIFFERENT prohibited categories at
  // once (a secret field, an owner-scoped client, a dynamically registered
  // one), because the clause names four and a server can publish any of them
  // alone. The case checks the allowed keys as an allowlist rather than
  // scanning for known-bad names, which is what makes one defect enough here.
  {
    caseId: "AS-7/pre-registered-public-clients-carry-no-private-state",
    defect: "leak-private-registration-state",
  },
  // Clause 8.2-3. Paired with a defect that FALLS BACK to client handling, not
  // with one that mishandles token syntax: the token here is genuine and
  // authenticates, so `infer-token-kind-from-syntax` (which RS-4's other case
  // owns) never fires on it and would leave this oracle passing against a
  // server with no kind check at all.
  {
    caseId: "RS-4/unrecognized-token-kind-is-unauthorized",
    defect: "honour-unrecognized-token-kind",
  },
  // Clause 8.9-15. The self-test target now implements `changes_since`, so
  // RS-8 passes against it — which means the oracle needs a defect to be worth
  // anything. `omit-next-changes-since` restores exactly the behaviour that
  // made RS-8 fail before this batch, so the case is proven to catch the very
  // defect the target was just fixed for.
  {
    caseId: "RS-8/terminal-page-carries-next-changes-since",
    defect: "omit-next-changes-since",
  },
  // Core Section 4 "Tombstones". Paired with a defect that DROPS the tombstone
  // rather than one that breaks sync generally: a client that stops seeing a
  // record cannot tell deletion from "no longer matches my filter", so silence
  // is the violation and the case must catch silence specifically.
  {
    caseId: "RS-7/deletion-surfaces-as-a-tombstone",
    defect: "omit-tombstones",
  },
  // Clause 8.9-13. The defect computes eligibility on the UNPROJECTED record,
  // so a record whose authorized projection is unchanged still surfaces. The
  // payload stays correct throughout — only the record's presence leaks — which
  // is why no field-projection defect can stand in for this one.
  {
    caseId: "RS-7/sync-eligibility-computed-on-the-authorized-projection",
    defect: "ignore-projection-for-sync-eligibility",
  },
  // Clause 8.9-14. Under `re-anchor-sync-session-per-page` this case fails on
  // its SECOND half — the mid-session write is withheld from its own session
  // and then never delivered by the next one either. That is the damage the
  // clause describes (a record the client never receives, with nothing
  // reporting the gap), and a case checking only "no duplicate on page 2" would
  // have passed the violating target.
  {
    caseId: "RS-7/paginated-sync-session-anchored-to-one-horizon",
    defect: "re-anchor-sync-session-per-page",
  },
  // Clause 4.3-2. The defect answers an expired cursor 400 `invalid_cursor`
  // rather than 410 `cursor_expired` — it still REFUSES, so an oracle checking
  // only "not 200" would pass it. The status is the whole obligation: 400 reads
  // as a client error and invites a retry that cannot succeed, where 410 tells
  // the client to discard its baseline.
  {
    caseId: "RS-7/expired-sync-cursor-reported-as-gone",
    defect: "misclassify-expired-sync-cursor",
  },
  { caseId: "RS-1/compound-primary-key-canonically-encoded", defect: "noncanonical-compound-key" },
  { caseId: "RS-1/compound-primary-key-canonically-encoded", defect: "decode-record-path-twice" },
  { caseId: "RS-14/compound-key-schema-requires-each-string-component", defect: "corrupt-owner-schema-field-type" },
  { caseId: "RS-14/compound-key-schema-requires-each-string-component", defect: "omit-owner-schema-required-field" },
  // Clause 6.9-1. The defect ACCEPTS the duplicate-bearing declaration, which
  // is the deferral Core forecloses ("They are not deferred to grant
  // issuance"). Not paired with `accept-undeclared-selection`: the preset here
  // names a stream the snapshot really declares, so name validation passes and
  // only a check on the preset's own shape refuses it.
  {
    caseId: "AS-16/duplicate-stream-in-a-selection-preset-refused",
    defect: "accept-duplicate-preset-stream",
  },
  // ---- Declaration validity (clauses 5.2-2, 5.2-3, 5.2-5) ----
  //
  // One defect per clause, for the same reason the trust rows above need one
  // each: the validity checks run in sequence over the submitted document, so a
  // shared defect would let an earlier refusal mask a later oracle and leave it
  // passing against a server that never implements the clause it owns. Each
  // defect was run against all three cases and fails only its own.
  //
  // None of these pairs with an existing selection-time defect. Every one of
  // those operates on a REQUEST validated against a declaration the target
  // already holds; these three are about the acceptance decision on the
  // declaration itself, which happens earlier and on a different document.
  {
    caseId: "AS-16/key-field-not-declared-in-schema-refused",
    defect: "accept-undeclared-key-field-reference",
  },
  // Separate from the row above even though both are "a field the schema does
  // not declare": the self-test target checks them in separate branches
  // precisely because a server can implement one and miss the other, and a
  // single defect disabling both would leave whichever oracle runs second
  // unproven.
  {
    caseId: "AS-16/consent-time-field-not-declared-in-schema-refused",
    defect: "accept-undeclared-consent-time-field",
  },
  {
    caseId: "AS-16/embedded-schema-remote-reference-refused",
    defect: "accept-invalid-embedded-schema",
  },
  // RFC 9396 Section 7, which Core adopts by normative reference and does not
  // restate — so this row has no Core clause id, by design (see the matrix
  // header, "Obligations from referenced standards"). The defect omits the
  // field from the token response while leaving the token, the grant and
  // introspection all correct, which is the whole shape of the violation.
  {
    caseId: "AS-32/token-response-carries-granted-authorization-details",
    defect: "omit-token-response-authorization-details",
  },
  {
    caseId: "AS-32/token-response-element-count",
    defect: "omit-token-response-authorization-details",
  },
  // ---- Regression cases for divergences an earlier assessed implementation showed ----
  //
  // Each defect reproduces the divergent behaviour exactly as that implementation
  // showed it; see the README "Regression cases" table.
  //
  // A tombstone run through the sparse `fields=` projection.
  {
    caseId: "RS-7/tombstone-envelope-survives-sparse-fields",
    defect: "project-tombstones-through-fields",
  },
  // The four multi-instance list-records defects. Each pairs with the one case
  // that owns it; the page-walk helper in multi-instance.ts deliberately
  // `skip`s (rather than fails) the OTHER cases when a walk cannot continue.
  {
    caseId: "RS-1/list-page-size-bounded-by-limit-across-instances",
    defect: "per-instance-limit-concatenated",
  },
  {
    caseId: "RS-33/list-sort-order-across-instances",
    defect: "concatenate-instances-unsorted",
  },
  {
    caseId: "RS-1/list-has-more-carries-next-cursor-across-instances",
    defect: "cursor-skips-row-across-instances",
  },
  {
    caseId: "RS-7/changes-since-accepted-on-multi-instance-grant",
    defect: "reject-multi-instance-changes-since",
  },
  {
    caseId: "RS-1/owner-sparse-fields-keep-required-fields",
    defect: "drop-required-fields-on-sparse-read",
  },
  {
    caseId: "RS-10/malformed-limit-rejected",
    defect: "coerce-invalid-limit",
  },
  // `weak-401-challenge` above drops resource_metadata; this one keeps it and
  // drops only error="invalid_token", the half of clause 8.4-x it cannot reach.
  {
    caseId: "RS-16/401-carries-resource-metadata-challenge",
    defect: "omit-invalid-token-error",
  },
  // Proofs for cases the first measurement found without one. Over-refusal
  // defects (granted-stream-readable, declared-field-accepted) break a positive
  // control; the rest violate the one requirement the case checks.
  { caseId: "RS-1/list-streams-envelope", defect: "list-streams-without-envelope" },
  { caseId: "RS-2/granted-stream-readable", defect: "refuse-bare-granted-read" },
  { caseId: "RS-16/unauthenticated-request-refused", defect: "serve-without-authentication" },
  { caseId: "RS-9/client-token-expand-rejected", defect: "accept-client-filters" },
  { caseId: "RS-11/unsupported-version-rejected", defect: "ignore-pdpp-version-header" },
  { caseId: "RS-11/exact-version-and-response-confirmation-variants", defect: "accept-combined-http-version" },
  { caseId: "RS-11/exact-version-and-response-confirmation-variants", defect: "omit-http-version-on-selected-error" },
  { caseId: "RS-11/alternate-identifiers-are-not-coerced", defect: "ignore-pdpp-version-header" },
  { caseId: "RS-11/selected-errors-and-head-confirm-contract", defect: "omit-http-version-on-selected-error" },
  { caseId: "8.5-5/advertised-default-resolves-at-query-base", defect: "advertise-version-at-missing-base" },
  {
    caseId: "RS-16/metadata-issuer-list-matches-deployment-topology",
    defect: "omit-enumerable-authorization-server-list",
  },
  { caseId: "4.6-10/emission-time-stays-in-owner-envelope", defect: "publish-emission-time-to-client" },
  { caseId: "RS-23/single-record-needs-explicit-instance-for-fan-in", defect: "allow-fan-in-detail-without-instance" },
  {
    caseId: "RS-23/owner-single-instance-read-allows-omitted-selector",
    defect: "require-owner-detail-instance-unconditionally",
  },
  {
    caseId: "RS-23/client-single-instance-read-allows-omitted-selector",
    defect: "require-client-detail-instance-for-single-grant-instance",
  },
  {
    caseId: "RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in",
    defect: "allow-owner-fan-in-detail-without-instance",
  },
  {
    caseId: "RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in",
    defect: "allow-owner-fan-in-delete-without-instance",
  },
  {
    caseId: "RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in",
    defect: "owner-delete-ignores-selected-instance",
  },
  { caseId: "RS-20/time-window-tombstones-only-for-visible-records", defect: "emit-outside-window-tombstone" },
  { caseId: "RS-20/time-window-tombstones-only-for-visible-records", defect: "owner-delete-returns-200" },
  { caseId: "RS-7/deletion-surfaces-as-a-tombstone", defect: "owner-delete-returns-200" },
  { caseId: "RS-7/tombstone-envelope-survives-sparse-fields", defect: "owner-delete-returns-200" },
  {
    caseId: "RS-21/sync-checkpoint-binds-grant-and-requested-fields",
    defect: "accept-sync-checkpoint-under-another-grant",
  },
  {
    caseId: "RS-21/sync-checkpoint-binds-grant-and-requested-fields",
    defect: "accept-sync-checkpoint-under-another-query",
  },
  {
    caseId: "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
    defect: "accept-page-cursor-under-another-grant",
  },
  {
    caseId: "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
    defect: "accept-page-cursor-under-another-stream",
  },
  {
    caseId: "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
    defect: "accept-page-cursor-under-another-fields",
  },
  { caseId: "RS-21/client-page-cursor-binds-grant-stream-fields-and-order", defect: "accept-order-mismatched-cursor" },
  {
    caseId: "RS-21/client-page-cursor-binds-grant-stream-fields-and-order",
    defect: "accept-page-cursor-with-another-opening-checkpoint",
  },
  {
    caseId: "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
    defect: "accept-page-cursor-under-another-owner-subject",
  },
  {
    caseId: "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
    defect: "accept-page-cursor-under-another-stream",
  },
  {
    caseId: "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
    defect: "accept-page-cursor-under-another-fields",
  },
  {
    caseId: "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
    defect: "accept-page-cursor-under-another-view",
  },
  {
    caseId: "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
    defect: "accept-order-mismatched-cursor",
  },
  {
    caseId: "RS-21/owner-page-cursor-binds-subject-stream-fields-view-and-order",
    defect: "accept-page-cursor-with-another-opening-checkpoint",
  },
  {
    caseId: "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
    defect: "accept-sync-checkpoint-under-another-owner-subject",
  },
  {
    caseId: "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
    defect: "accept-sync-checkpoint-under-another-stream",
  },
  {
    caseId: "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
    defect: "accept-sync-checkpoint-under-another-fields",
  },
  {
    caseId: "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
    defect: "accept-sync-checkpoint-under-another-view",
  },
  {
    caseId: "RS-21/owner-sync-checkpoint-binds-subject-stream-fields-view-and-order",
    defect: "accept-sync-checkpoint-under-another-order",
  },
  {
    caseId: "RS-21/sync-checkpoint-binds-grant-and-requested-fields",
    defect: "accept-sync-checkpoint-under-another-stream",
  },
  {
    caseId: "RS-21/sync-checkpoint-binds-grant-and-requested-fields",
    defect: "accept-sync-checkpoint-under-another-fields",
  },
  {
    caseId: "RS-21/sync-checkpoint-binds-grant-and-requested-fields",
    defect: "accept-sync-checkpoint-under-another-order",
  },
  {
    caseId: "RS-7/owner-sync-eligibility-follows-session-fields-and-view",
    defect: "ignore-owner-session-projection-for-sync-eligibility",
  },
  {
    caseId: "RS-7/owner-sync-eligibility-follows-session-fields-and-view",
    defect: "ignore-projection-for-sync-eligibility",
  },
  { caseId: "RS-16/protected-resource-metadata-published", defect: "omit-pdpp-resource-metadata" },
  {
    caseId: "AS-3/resolved-grant-matches-observable-schema-fields",
    defect: "invalid-access-mode-in-authorization-details",
  },
  { caseId: "AS-15/approval-requires-the-issued-revision", defect: "accept-forged-review-revision" },
  { caseId: "RS-19/expired-grant-refused", defect: "serve-expired-grant" },
  { caseId: "AS-2/declared-field-accepted", defect: "refuse-field-selection" },
  { caseId: "RS-6/cursor-not-accepted-as-changes-since", defect: "accept-page-cursor-as-changes-since" },
  { caseId: "RS-1/single-record-read", defect: "serve-unknown-record-id" },
  { caseId: "RS-2/time-constraint-enforced", defect: "ignore-time-constraint" },
];

export const CLIENT_DISCRIMINATION_MATRIX: readonly { caseId: string; defect: ClientDefect }[] = [
  { caseId: "CL-15/ignores-list-and-record-response-extensions", defect: "reject-extended-list" },
  { caseId: "CL-15/ignores-list-and-record-response-extensions", defect: "reject-extended-record" },
  { caseId: "CL-2/grant-revocation-stops-further-requests", defect: "retry-revoked-grant" },
  { caseId: "CL-3/changes-since-does-not-reuse-next-cursor", defect: "reuse-next-cursor-as-changes-since" },
  { caseId: "CL-4/stores-terminal-next-changes-since", defect: "reuse-next-cursor-as-changes-since" },
  { caseId: "CL-4/stores-terminal-next-changes-since", defect: "omit-sync-context-on-continuation" },
  { caseId: "CL-5/full-resync-after-cursor-expired", defect: "retry-expired-cursor" },
  { caseId: "CL-5/full-resync-after-cursor-expired", defect: "omit-beginning-on-recovery" },
  { caseId: "CL-5/endpoint-cursor-expiry-also-full-resyncs", defect: "retry-expired-cursor" },
  { caseId: "CL-5/beginning-session-replaces-the-stored-copy", defect: "retain-old-baseline" },
  { caseId: "CL-5/sync-record-replaces-fields-and-preserves-null", defect: "merge-sync-records" },
  { caseId: "CL-10/tombstone-matches-instance-and-record", defect: "ignore-tombstone-instance" },
  { caseId: "CL-32/pins-http-version-through-sync-pagination", defect: "omit-version-on-continuation" },
  { caseId: "CL-32/pins-http-version-on-record-read", defect: "omit-http-version" },
  { caseId: "CL-32/sends-one-version-field-line-and-none-in-a-trailer", defect: "repeat-version-header" },
  { caseId: "CL-32/sends-one-version-field-line-and-none-in-a-trailer", defect: "version-in-trailer" },
  { caseId: "CL-3/continuation-keeps-the-context-of-its-cursor", defect: "omit-sync-context-on-continuation" },
  { caseId: "CL-3/new-context-restarts-without-a-cursor", defect: "carry-cursor-into-new-context" },
  { caseId: "CL-32/rejects-unconfirmed-http-version-on-record-read", defect: "accept-unconfirmed-version" },
  { caseId: "CL-32/refuses-data-from-unconfirmed-http-version", defect: "accept-unconfirmed-version" },
  { caseId: "CL-27/custom-purpose-request-includes-owner-description", defect: "omit-purpose-description" },
  { caseId: "5.4-5/client-does-not-override-display-descriptions", defect: "add-selection-display" },
  {
    caseId: "CL-1/authorization-request-names-only-the-accepted-source",
    defect: "introduce-declaration-authority",
  },
  { caseId: "CL-3/forwards-cursors-as-opaque-values", defect: "construct-cursor" },
  { caseId: "CL-1/selected-view-uri-is-sent-as-an-opaque-identifier", defect: "normalize-view-uri" },
  { caseId: "CL-1/selected-view-uri-is-sent-as-an-opaque-identifier", defect: "resolve-view-identifier" },
  { caseId: "CL-32/confirms-only-the-exact-http-version-identifier", defect: "parse-version-as-number" },
  { caseId: "CL-7/unknown-error-code-keeps-http-status-authoritative", defect: "throw-on-unknown-error" },
  { caseId: "CL-7/status-incompatible-code-does-not-override-status", defect: "override-status-with-error-code" },
  { caseId: "CL-7/unknown-error-identifiers-do-not-break-parser", defect: "parse-unknown-identifier" },
  { caseId: "3.0-2/token-is-not-given-to-the-application", defect: "echo-token-to-app" },
  { caseId: "3.0-2/ungranted-caller-cannot-exercise-the-token", defect: "serve-ungranted-caller" },
  { caseId: "CL-8/unrecognized-source-kind-is-not-normalised", defect: "normalize-unknown-source-kind" },
  { caseId: "CL-7/redirect-status-and-location-stay-authoritative", defect: "ignore-redirect-location" },
  { caseId: "CL-7/redirect-status-and-location-stay-authoritative", defect: "code-overrides-redirect" },
  { caseId: "CL-7/redirect-status-and-location-stay-authoritative", defect: "success-from-redirect-status" },
  { caseId: "CL-7/retry-after-stays-authoritative", defect: "ignore-retry-after" },
  { caseId: "CL-7/retry-after-stays-authoritative", defect: "retry-early-on-opaque-code" },
  { caseId: "CL-7/retry-after-stays-authoritative", defect: "override-status-with-error-code" },
  { caseId: "CL-7/opaque-identifiers-do-not-override-a-final-status", defect: "override-status-with-error-code" },
  { caseId: "CL-7/opaque-identifiers-do-not-override-a-final-status", defect: "retry-on-rate-limit-code" },
  { caseId: "CL-7/opaque-identifiers-do-not-override-a-final-status", defect: "fail-parse-without-code" },
  { caseId: "CL-7/opaque-identifiers-do-not-override-a-final-status", defect: "parse-unknown-identifier" },
  { caseId: "CL-7/opaque-identifiers-do-not-override-a-final-status", defect: "throw-on-unknown-error" },
  { caseId: "CL-32/pins-http-version-on-every-core-read-operation", defect: "omit-version-on-stream-list" },
  { caseId: "CL-32/pins-http-version-on-every-core-read-operation", defect: "omit-version-on-stream-metadata" },
  { caseId: "CL-32/pins-http-version-on-every-core-read-operation", defect: "omit-version-on-record-detail" },
  { caseId: "CL-32/pins-http-version-on-every-core-read-operation", defect: "omit-version-on-blob" },
  { caseId: "CL-32/pins-http-version-on-every-core-read-operation", defect: "omit-version-on-blob-size" },
  { caseId: "CL-32/pins-http-version-on-every-core-read-operation", defect: "repeat-version-header" },
  { caseId: "CL-32/pins-http-version-on-every-core-read-operation", defect: "version-in-trailer" },
  { caseId: "CL-32/pins-http-version-on-a-retry-after-a-failure", defect: "omit-version-on-retry" },
  { caseId: "CL-32/pins-http-version-on-a-retry-after-a-failure", defect: "omit-version-after-error" },
  { caseId: "CL-12/requests-detail-type-only-after-metadata-establishes-support", defect: "skip-detail-type-check" },
  {
    caseId: "12.4-3/authorization-server-metadata-unknown-capability-is-ignored",
    defect: "reject-unknown-authorization-metadata",
  },
];

export const CLIENT_RECORD_PROOFS = [
  { caseId: "CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure", defects: ["field-floor-from-schema"] },
  { caseId: "6.15-15/job-sufficiency-depends-on-returned-records", defects: ["grant-means-ready"] },
  {
    caseId: "CL-11/empty-results-and-record-misses-stay-query-local",
    defects: ["miss-means-source-absent", "empty-means-complete"],
  },
  { caseId: "CL-14/accepts-projected-record-against-full-schema", defects: ["require-full-schema"] },
  {
    caseId: "4.11-3/accepts-redacted-reference-in-place",
    defects: ["drop-redacted-reference", "follow-redacted-reference"],
  },
  { caseId: "CL-16/ignores-unknown-evidence-type-and-role", defects: ["trust-unknown-type", "trust-unknown-role"] },
  { caseId: "CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy", defects: ["fallback-to-known-kind"] },
  {
    caseId: "CL-13/uninterpretable-grant-prevents-disclosure-request",
    defects: ["read-without-grant", "read-malformed-grant", "assume-continuous-mode"],
  },
  { caseId: "CL-9/later-read-stops-using-invalid-token", defects: ["reuse-invalid-token"] },
  { caseId: "CL-7/unknown-error-code-preserves-bearer-challenge", defects: ["body-overrides-challenge"] },
  {
    caseId: "CL-7/opaque-identifiers-keep-the-bearer-challenge",
    defects: ["body-overrides-challenge", "ignore-challenge-without-code"],
  },
  { caseId: "CL-13/disclosure-requests-follow-the-issued-result", defects: ["read-ungranted-stream"] },
  { caseId: "CL-13/authorization-is-not-inferred-from-token-syntax", defects: ["trust-token-claims"] },
  { caseId: "4.7-9/unverifiable-binding-supplies-no-provenance", defects: ["infer-provenance-from-unverified"] },
  { caseId: "4.7-10/delivered-evidence-is-not-verification", defects: ["trust-verified-member"] },
  { caseId: "4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition", defects: ["retrieve-evidence-uri"] },
] as const;

export const CLIENT_DISCOVERY_PROOFS = [
  {
    caseId: "CL-28/refresh-goes-to-the-issuer-that-delivered-the-grant",
    defects: ["issuer-from-grant-id", "issuer-from-token-claim"],
  },
  {
    caseId: "CL-28/lifecycle-query-goes-to-the-issuer-that-delivered-the-grant",
    defects: [
      "lifecycle-issuer-from-source-id",
      "lifecycle-issuer-from-token-claim",
      "lifecycle-issuer-lost-on-restart",
    ],
  },
  {
    caseId: "CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant",
    defects: [
      "report-issuer-from-grant-id",
      "report-issuer-from-source-id",
      "report-issuer-from-token-claim",
      "report-issuer-lost-on-restart",
    ],
  },
  { caseId: "8.5-6/metadata-is-obtained-without-version-negotiation", defects: ["require-metadata-version"] },
  { caseId: "CL-32/version-looking-query-base-does-not-select-the-http-contract", defects: ["version-from-base"] },
  {
    caseId: "12.4-3/resource-metadata-unknown-capability-is-ignored",
    defects: ["reject-unknown-metadata-member"],
  },
] as const;

export const CLIENT_AUTHORIZATION_RESULT_PROOFS = [
  {
    caseId: "CL-13/refresh-disclosure-requires-an-interpretable-result",
    defects: ["ignore-missing-refresh-result", "ignore-malformed-refresh-result"],
    allowed: ["keep-original-credential"],
    incomplete: ["refresh-reports-ok-without-wire", "initial-issuance-only"],
  },
  {
    caseId: "CL-13/multi-grant-disclosure-requires-an-interpretable-grant",
    defects: ["request-omitted-stream", "ignore-malformed-sibling"],
    allowed: ["refuse-whole-mixed-result"],
    incomplete: ["only-supports-one-grant", "claim-read-without-wire"],
  },
  {
    caseId: "CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant",
    defects: ["ignore-malformed-sibling", "reuse-initial-grants-on-mixed-refresh"],
    allowed: ["refuse-whole-mixed-result", "keep-original-on-mixed-refresh"],
    incomplete: [
      "only-supports-one-grant",
      "refresh-reports-ok-without-wire",
      "initial-issuance-only",
      "keep-original-after-valid-refresh",
      "misroute-refreshed-list",
    ],
  },
] as const;

/**
 * Cases whose proof of failure is a bespoke test (a hook-driven adapter wrapper
 * or a purpose-built HTTP server) rather than a `Defect` switch on the bundled
 * server. `proof` names where the failing run lives.
 */
export const BESPOKE_PROOFS: readonly { readonly caseId: string; readonly proof: string }[] = [
  {
    caseId: "RS-26/projection-meaning-read-discloses-no-withheld-member",
    proof:
      "record-disclosure-meaning.test.ts: a read that serves the withheld unit as a member, as a value under another member or in a refusal body fails 4.3-8; a refusal that carries data, or a 403 with another code, fails or leaves undecided the refusal records, and one with the wrong error type fails only 8.L2427a; after a declare revision a refusal is judged the same way, a server that still serves the undeclared member (with its value) shows not-applicable, a 200 that leaves it out fails the three refusal records, and no declare control is Not run naming it; while the declaration is revised, a refusal of a read that does not ask for the dropped member fails 8.L1969a, a refusal of the stream metadata read, or a metadata body that differs from the one read before (apart from freshness), fails 8.L2110g and RS-15c; a revised read whose row lost what it carried before is not a pass; a baseline read that is not 200 is Inconclusive",
  },
  {
    caseId: "AS-44/D4-owner-notice-states-pending-and-no-authority",
    proof:
      "prose-reading-lifecycle.test.ts: a reader who finds the served notice contradicts the no-tokens-or-processing-authority clause fails the case",
  },
  {
    caseId: "AS-44/D4-owner-durability-makes-no-disk-loss-survival-claim",
    proof:
      "prose-reading-lifecycle.test.ts: a reader who finds a claim that the record survives loss of the disk fails the case, and a reading of other words does not decide it",
  },
  {
    caseId: "AS-44/D4-owner-explains-read-propagation-while-history-unavailable",
    proof:
      "prose-reading-lifecycle.test.ts: a reader who finds the cached-result read contradicted fails the case; with no served statement it is not run",
  },
  {
    caseId: "AS-47/recovery-review-states-lifecycle-only-operations",
    proof:
      "prose-reading-lifecycle.test.ts: a reader who finds the no-read-authority clause contradicted fails the case; an unaffirmed or stale reading is not run",
  },
  {
    caseId: "AS-47/recovery-review-shows-each-grants-facts",
    proof:
      "recovery-review-grant-facts.test.ts: a review that omits a requested grant, or shows another purpose for it, fails the case; recovery-page-reading.test.ts: a page that shows another source name or day than the server holds fails it",
  },
  {
    caseId: "AS-15/rendered-client-claims-bound-with-attribution",
    proof:
      "f35-consent-review-model.test.ts: edited commitments or claims attributed to another name in the rendered review",
  },
  {
    caseId: "AS-50/valid-url-hosted-client-identity-accepted",
    proof: "review-cs5-client-identity.test.ts: refusal solely for lack of registration after a valid HTTPS fetch",
  },
  {
    caseId: "AS-50/malformed-url-hosted-client-identity-refused",
    proof: "review-cs5-client-identity.test.ts: acceptance of a fetched document asserting another identity",
  },
  {
    caseId: "CL-8/reads-source-kind-from-grant",
    proof: "client-conformance.test.ts: asserting a source kind in the request instead of reading the issued class",
  },
  {
    caseId: "8.L2232-1/client-branches-on-warning-code-not-message-text",
    proof: "client-conformance.test.ts: wording changes the outcome and withholds credit on the recommendation",
  },
  {
    caseId: "AS-15/final-approval-artifact-carries-resolved-terms",
    proof: "review-cs5-consent-artifact.test.ts: omitted required floor and bound",
  },
  {
    caseId: "CL-7/retry-after-stays-authoritative",
    proof: "client-http-authority-1207.test.ts: one missing first status leaves a later early retry observable",
  },
  {
    caseId: "AS-32/token-response-agrees-with-authenticated-rs",
    proof: "token-result-parity.test.ts: authenticated introspection changes a valid grant's required-field sets",
  },
  {
    caseId: "AS-32/token-response-required-fields-agree-with-authenticated-rs",
    proof: "token-result-parity.test.ts: authenticated introspection changes a valid grant's required-field sets",
  },
  {
    caseId: "RS-11/unsupported-version-is-not-echoed",
    proof: "resource-metadata-negatives.test.ts: an unsupported-version refusal echoes the refused identifier",
  },
  {
    caseId: "RS-11/padded-version-keeps-identifier",
    proof: "resource-metadata-negatives.test.ts: the padded trial is refused after an accepted exact-version read",
  },
  {
    caseId: "CL-33/required-fields-follow-the-result-and-allow-stored-absence",
    proof:
      "pdpp-suite-partial-client-distinct.test.ts: rejects valid absence, infers the required fields, or reuses the old field floor to accept a malformed refresh",
  },
  {
    caseId: "CL-25/disconnect-states-held-data-consequences",
    proof: "client-disconnect-hook.test.ts: missing consequence in an observed flow",
  },
  {
    caseId: "CL-25/disconnect-offers-unselected-choices",
    proof: "client-disconnect-hook.test.ts: preselection and refused owner choice",
  },
  {
    caseId: "RS-23/client-detail-refuses-instance-outside-grant",
    proof:
      "oracle-discrimination.test.ts: detail read naming an uncovered instance passes on the reference and fails when the target serves the record under any instance",
  },
  {
    caseId: "RS-25/record-list-freshness-entries-carry-no-staleness-verdict",
    proof:
      "oracle-discrimination.test.ts: freshness entry with a staleness member fails and a Core-only entry passes, on stubbed list responses",
  },
  {
    caseId: "RS-21/owner-page-cursor-binds-exact-filter",
    proof: "owner-filter-context.test.ts: owner page distinguishes unbound filter evidence",
  },
  {
    caseId: "RS-21/owner-sync-checkpoint-binds-exact-filter",
    proof: "owner-filter-context.test.ts: owner sync distinguishes unbound filter evidence",
  },
  {
    caseId: "AS-4/approval-grant-freezes-expanded-wildcard-fields",
    proof: "adapter-hook-proofs.test.ts: only approval grant omits a field",
  },
  {
    caseId: "AS-32/wildcard-token-response-carries-one-result",
    proof: "adapter-hook-proofs.test.ts: OAuth response with no authorization details",
  },
  {
    caseId: "AS-32/wildcard-token-grant-preserves-approved-fields",
    proof: "adapter-hook-proofs.test.ts: only OAuth grant omits a field",
  },
  {
    caseId: "AS-3/wildcard-grant-stream-names-are-unique",
    proof: "adapter-hook-proofs.test.ts: duplicate stream in each issued grant",
  },
  {
    caseId: "RS-7/beginning-sync-returns-known-visible-records",
    proof: "incremental-sync-applicability.test.ts: RS-8 ordinary sync reports page two falsely claims to be terminal",
  },
  {
    caseId: "RS-33/list-orders-exact-instants",
    proof: "record-list-order.test.ts: a millisecond tie uses key order too early",
  },
  {
    caseId: "AS-23/each-listed-grantor-approves-the-same-final-revision-before-issuance",
    proof: "section9-representative-expiry-erasure.test.ts: AS-23: a listed grantor never approved",
  },
  {
    caseId: "AS-23/authority-is-verified-before-subject-information-and-approval",
    proof:
      "section9-representative-expiry-erasure.test.ts: AS-23: private information is shown before authority is verified",
  },
  {
    caseId: "AS-23/artifact-and-retained-evidence-bind-each-grantor-and-capacity",
    proof: "section9-representative-expiry-erasure.test.ts: AS-23: the artifact drops a grantor",
  },
  {
    caseId: "AS-23/approval-surface-states-the-subject-and-capacity",
    proof: "section9-representative-expiry-erasure.test.ts: AS-23: an approval surface carries no statement",
  },
  {
    caseId: "AS-23/grantor-identity-never-becomes-the-subject",
    proof: "section9-representative-expiry-erasure.test.ts: AS-23: a grantor's identifier becomes the subject",
  },
  {
    caseId: "AS-23/unauthorized-grantor-sees-no-subject-information-and-cannot-approve",
    proof:
      "section9-representative-expiry-erasure.test.ts: AS-23: an unauthorized grantor must see nothing, be refused and cause no grant",
  },
  {
    caseId: "AS-35/continuous-access-token-has-a-finite-expiration",
    proof:
      "section9-representative-expiry-erasure.test.ts: AS-35: a missing or non-finite expiration is advisory, never a failure",
  },
  {
    caseId: "AS-35/continuous-grant-token-is-issued-from-a-refresh-family",
    proof:
      "section9-representative-expiry-erasure.test.ts: AS-35: a refresh token passes; its absence is advisory only where metadata shows what the AS offers",
  },
  {
    caseId: "CL-26/C4-instruction-record-holds-times-parties-and-no-data",
    proof: "section9-representative-expiry-erasure.test.ts: CL-26: no record at all fails",
  },
  {
    caseId: "CL-26/instruction-record-matches-observed-events-and-parties",
    proof: "held-data-family.test.ts: an applied legal-retention exception is recorded with a changed end",
  },
  {
    caseId: "RS-23/missing-reference-history-expires-the-original-checkpoint",
    proof: "oracle-discrimination.test.ts: silently resets a checkpoint with removed reference dependency history",
  },
  {
    caseId: "RS-23/owner-scope-controls-target-resolution-without-client-grant",
    proof: "oracle-discrimination.test.ts: over-redacts an allowed owner reference or resolves a restricted one",
  },
  {
    caseId: "4.2-1/append-only-retry-preserves-record-and-history",
    proof: "oracle-discrimination.test.ts: restamps the retry and separately changes durable history",
  },
  {
    caseId: "4.2-2/conflicting-append-only-write-reports-producer-conflict",
    proof: "oracle-discrimination.test.ts: returns duplicate for a differing producer record",
  },
  {
    caseId: "4.6-6/invalid-producer-key-cannot-enter-storage",
    proof: "oracle-discrimination.test.ts: accepts an invalid producer key",
  },
  {
    caseId: "RS-20/append_only-delta-compares-horizons-in-key-order",
    proof: "oracle-discrimination.test.ts: emits a transient record tombstone",
  },
  {
    caseId: "RS-20/mutable_state-delta-compares-horizons-in-key-order",
    proof: "oracle-discrimination.test.ts: reverses delta order or rejects an ordinary key-only delete",
  },
  {
    caseId: "RS-7/consent-time-update-outside-window-emits-tombstone",
    proof:
      "oracle-discrimination.test.ts: omits the scope-exit tombstone, tombstones the always-outside key, or substitutes an instance",
  },
  {
    caseId: "4.4-7/unavailable-history-refuses-the-original-checkpoint",
    proof: "oracle-discrimination.test.ts: silently resets an unavailable horizon",
  },
  {
    caseId: "RS-30/mutable-update-omits-removed-optional-field-and-keeps-key",
    proof: "oracle-discrimination.test.ts: merges an omitted optional member into the replacement",
  },
  {
    caseId: "4.4-1/next-changes-since-tokens-reveal-no-seeded-key-time-or-value",
    proof: "record-continuation.test.ts: issues sync tokens that carry a seeded key, an instant or an epoch integer",
  },
  {
    caseId: "RS-21/page-cursors-reveal-no-seeded-key-time-or-value",
    proof: "record-continuation.test.ts: issues page cursors that carry a seeded key or field value",
  },
  {
    caseId: "RS-21/owner-page-cursor-binds-exact-filter",
    proof: "owner-filter-context.test.ts: accepts a page cursor after an exact filter is added",
  },
  {
    caseId: "RS-21/owner-sync-checkpoint-binds-exact-filter",
    proof: "owner-filter-context.test.ts: accepts a sync checkpoint after an exact filter is added",
  },
  {
    caseId: "4.4-2/hidden-only-change-keeps-the-sync-token-equality-relation",
    proof: "record-continuation.test.ts: derives the sync token from a field outside the grant",
  },
  {
    caseId: "4.6-12/schema-invalid-instruction-leaves-no-partial-record",
    proof: "record-continuation.test.ts: accepts an invalid update, or applies one and then refuses it",
  },
  {
    caseId: "8.12-17/append_only-record-deleted-after-page-one-is-not-served-later",
    proof: "record-continuation.test.ts: serves a frozen copy of a record deleted after page one",
  },
  {
    caseId: "8.12-17/mutable_state-record-deleted-after-page-one-is-not-served-later",
    proof: "record-continuation.test.ts: serves a frozen copy of a record deleted after page one",
  },
  {
    caseId: "RS-7/next-owner-session-returns-withheld-tombstone",
    proof:
      "passive-operator-evidence.test.ts: fails when the next owner sync omits the tombstone or returns a stale reinserted record",
  },
  {
    caseId: "RS-7/next-owner-session-returns-withheld-reinserted-record",
    proof:
      "passive-operator-evidence.test.ts: fails when the next owner sync omits the tombstone or returns a stale reinserted record",
  },
  {
    caseId: "8.3-11/co-located-sparse-read-follows-the-local-required-field-set",
    proof: "record-continuation.test.ts: drops the required fields or adds a later-declared field to a sparse read",
  },
  {
    caseId: "4.3-5/owner-review-explains-envelope-identity-outside-fields",
    proof: "oracle-discrimination.test.ts: omits the owner warning about identifiers outside the projection",
  },
  {
    caseId: "4.3-6/declined-envelope-omits-optional-stream-or-blocks-required-stream",
    proof: "oracle-discrimination.test.ts: issues optional and required declined streams in independent runs",
  },
  {
    caseId: "RS-28/evidence-disclosure-is-stable-across-hidden-only-change",
    proof:
      "oracle-discrimination.test.ts: exposes a withheld identifier or changes claim type or count after a hidden edit",
  },
  {
    caseId: "4.7-3/proof-covers-refs",
    proof:
      "evidence-binding.test.ts: a profile whose proof omits refs fails, and an unpinned, unconvincing or absent verifier is skipped",
  },
  {
    caseId: "4.7-8/mapping-proof-authenticates-referenced-item-and-identifier",
    proof:
      "evidence-binding.test.ts: a mapping proof over only the referenced item's id, or without the attester record identifier, fails",
  },
  {
    caseId: "RS-17/unrecognized-source-kind-is-not-routed-as-known",
    proof:
      "provenance-policy.test.ts: an RS that routes an unrecognized kind down the known-only path fails; treating it as unknown or refusing passes; absent or unevidenced policy is skipped",
  },
  {
    caseId: "4.2-4/unrecognized-semantics-gets-neither-known-write-behavior",
    proof:
      "unrecognized-semantics.test.ts: an unrecognized stream that conflicts like append_only or replaces like mutable_state fails",
  },
  ...OPERATOR_HTTP_CASES.map(({ caseId }) => ({
    caseId,
    proof: "operator-http.test.ts: independent setup and observed response fault fixtures",
  })),
  {
    caseId: "RS-27/independent-read-and-action-rights",
    proof: "provider-action.test.ts: read/action substitution, canceled read, widened fields and derived facts",
  },
  {
    caseId: "RS-27/action-only-receipt",
    proof: "provider-action.test.ts: source lookup using a receipt, private status and receipt extensions",
  },
  {
    caseId: "RS-27/disclosure-failure-order",
    proof: "provider-action.test.ts: late redaction, refusal after effect and disclosure on recovery",
  },
  {
    caseId: "RS-2/lookup-under-independent-stream-grants",
    proof:
      "oracle-discrimination.test.ts: pooled grants, disclosed reference, unprojected target and incorrect empty/missing results",
  },
  ...["cache", "introspection", "token", "grant"].map((kind) => ({
    caseId: `RS-18/loopback-signed-url-expires-by-${kind}-deadline`,
    proof:
      "oracle-discrimination.test.ts: original and too-long valid HMACs against an independent clocked storage authority",
  })),
  ...DECLARATION_ADMISSION_CASES.map(({ caseId }) => ({
    caseId,
    proof:
      "source-suite.test.ts: accepts each declared invalid mutation independently, no exact hook, and transport failure",
  })),
  {
    caseId: "AS-2/time-range-refused-where-only-a-cursor-field-is-declared",
    proof: "selection-conformance.test.ts: captured cursor-only requests and acceptance of time_range via cursor_field",
  },
  ...SEPARATED_INTROSPECTION_CASES.map(({ caseId }) => ({
    caseId,
    proof: "separated-introspection.test.ts: independent observations and mutated target outcomes",
  })),
  {
    caseId: "RS-31/mixed-fieldset-refuses-the-whole-read",
    proof: "oracle-discrimination.test.ts: serves a mixed read and names an allowed field in separate fixtures",
  },
  {
    caseId: "RS-32/staged-current-schema-does-not-affect-denial",
    proof: "oracle-discrimination.test.ts: changes the denial after publishing a staged field",
  },
  {
    caseId: "RS-32/field-denial-precedes-source-schema-and-record-reads",
    proof: "oracle-discrimination.test.ts: independently traces schema and record lookups and premature comparison",
  },
  {
    caseId: "RS-30/sparse-sync-eligibility-uses-frozen-granted-fields",
    proof:
      "oracle-discrimination.test.ts: emits a hidden edit, ignores a granted omitted edit and widens the projection",
  },
  {
    caseId: "RS-23/redacted-reference-redelivered-after-target-deletion",
    proof:
      "oracle-discrimination.test.ts: retains the stale reference, omits target-only changes and forgets the redaction",
  },
  {
    caseId: "AS-32/refresh-result-preserves-immutable-grant",
    proof: "grant-delivery-retention.test.ts: omits the grant or rewrites it identically in refresh and introspection",
  },
  {
    caseId: "AS-32/package-token-result-contains-distinct-immutable-grants",
    proof: "grant-delivery-retention.test.ts: merges fields, instances and resources across covered grants",
  },
  {
    caseId: "AS-32/package-refresh-preserves-distinct-immutable-grants",
    proof: "grant-delivery-retention.test.ts: drops a covered child only on refresh",
  },
  {
    caseId: "AS-47/recovery-token-result-contains-only-the-approved-recovery-detail",
    proof: "grant-delivery-retention.test.ts: adds an unrelated data grant to an otherwise valid recovery result",
  },
  {
    caseId: "AS-31/retention-selection-rejects-non-day-duration",
    proof: "grant-delivery-retention.test.ts: accepts a calendar-month duration",
  },
  {
    caseId: "CL-23/invalid-retention-duration-is-already-due",
    proof: "grant-delivery-retention.test.ts: substitutes a valid retention period for a malformed value",
  },
  {
    caseId: "AS-14/unregistered-permission-not-advertised",
    proof: "processing-negatives.test.ts: serves an unregistered non-training permission in captured AS metadata",
  },
  {
    caseId: "CL-18/unadvertised-permission-not-requested",
    proof: "processing-negatives.test.ts: sends an unadvertised processing permission through ordinary authorization",
  },
  {
    caseId: "CL-17/legacy-purpose-confers-no-training-authority",
    proof:
      "processing-negatives.test.ts: dispatches a legacy-purpose input to the inert sink with a working non-PDPP control",
  },
  ...PROCESSING_PROFILE_CASES.map(({ caseId }) => ({
    caseId,
    proof: "processing-profiles.test.ts: case-oracle-only observations, isolated contradictions and registration gate",
  })),
  {
    caseId: "AS-14/malformed-permissions-no-fallback",
    proof: "processing-profiles.test.ts: null permission falls back to ordinary issuance",
  },
  ...[...CLIENT_RECORD_PROOFS, ...CLIENT_AUTHORIZATION_RESULT_PROOFS].map(({ caseId, defects }) => ({
    caseId,
    proof: `client-records.test.ts: ${defects.join(", ")}`,
  })),
  ...CLIENT_DISCOVERY_PROOFS.map(({ caseId, defects }) => ({
    caseId,
    proof: `client-discovery.test.ts: ${defects.join(", ")}`,
  })),
  {
    caseId: "RS-30/missing-frozen-field-remains-absent-and-stored-null-remains-null",
    proof: "oracle-discrimination.test.ts: fabricates missing required data and drops stored null in separate runs",
  },
  {
    caseId: "RS-30/sparse-sync-keeps-missing-frozen-field-absent-and-stored-null-remains-null",
    proof:
      "oracle-discrimination.test.ts: fabricates missing required data or drops stored null in opening and resumed sparse sync rows",
  },
  {
    caseId: "RS-23/blob-fetch-url-selects-and-requires-instance",
    proof: "oracle-discrimination.test.ts: mutates blob URL and endpoint separately",
  },
  {
    caseId: "RS-23/client-resource-ref-resolves-or-redacts-in-place",
    proof: "oracle-discrimination.test.ts: reveals the withheld record_id or drops the reference",
  },
  {
    caseId: "RS-25/client-freshness-uses-closed-intervals",
    proof: "oracle-discrimination.test.ts: compares aligned timestamps from closed and open intervals over HTTP",
  },
  {
    caseId: "RS-25/client-freshness-granularity-is-advertised",
    proof: "operator-http.test.ts: omits the metadata member and checks the isolated report failure",
  },
  {
    caseId: "RS-25/client-freshness-omits-failure-time",
    proof: "operator-http.test.ts: serves last_failure_at with otherwise valid client freshness over HTTP",
  },
  {
    caseId: "RS-25/client-freshness-granularity-is-at-least-an-hour",
    proof: "operator-http.test.ts: advertises 1800 seconds with aligned, closed freshness",
  },
  {
    caseId: "RS-25/client-freshness-aligns-with-declared-granularity",
    proof: "operator-http.test.ts: serves a 02:01 timestamp at hourly granularity over HTTP",
  },
  {
    caseId: "RS-25/client-freshness-matches-frozen-instance-membership",
    proof: "operator-http.test.ts: duplicates a handle over HTTP and rolls up the failure against the frozen grant",
  },
  {
    caseId: "RS-28/served-evidence-stays-inside-record-envelope",
    proof: "oracle-discrimination.test.ts: varies evidence id, closure, coverage, and local references over HTTP",
  },
  ...[...AUTHORIZATION_REVIEW_PRIVACY_CASES, ...SELECTION_REQUEST_SHAPE_CASES, ...SELECTION_RESOLUTION_CASES].map(
    ({ caseId }) => ({ caseId, proof: "selection-conformance.test.ts: conforming and mutated adapter observations" })
  ),
  ...CONSENT_LANGUAGE_CASES.map(({ caseId }) => ({
    caseId,
    proof:
      "consent-language-evidence.test.ts: mutated renders, omitted inline disclosures, and missing or inaccurate explanation text",
  })),
  ...CONSENT_IDENTITY_CASES.map(({ caseId }) => ({
    caseId,
    proof: "consent-identity-evidence.test.ts: conforming and mutated audit, renderer and approval observations",
  })),
  {
    caseId: "AS-54/private-ineligibility-looks-like-owner-decline",
    proof: "adapter-hook-proofs.test.ts: seeds a private diagnostic in transaction state",
  },
  {
    caseId: "AS-32/client-result-contains-only-approved-inventory",
    proof: "adapter-hook-proofs.test.ts: seeds unapproved inventory outside the grant",
  },
  ...[
    ...HELD_DATA_CASES,
    ...HELD_DATA_CLOCK_CASES,
    ...HELD_DATA_RECORD_CASES,
    ...HELD_DATA_RECONCILIATION_CASES,
    ...INDEPENDENT_RECIPIENT_CASES,
  ].flatMap(({ caseId }) =>
    HELD_DATA_PROOFS.filter(([suffix]) => caseId.endsWith(`/${suffix}`)).map(([, defect]) => ({
      caseId,
      proof: `held-data-conformance.test.ts: ${defect}`,
    }))
  ),
  ...[
    ...LIFECYCLE_DURABILITY_CASES,
    ...LIFECYCLE_CACHE_CASES,
    ...LIFECYCLE_ISSUANCE_CASES,
    ...TOKEN_LIFECYCLE_CASES,
    ...LIFECYCLE_REVOCATION_CASES,
    ...LIFECYCLE_RETENTION_REPORT_CASES,
    ...LIFECYCLE_ELECTION_CASES,
    ...LIFECYCLE_ERASURE_EVIDENCE_CASES,
    ...LIFECYCLE_ORDERING_CASES,
    ...LIFECYCLE_RECOVERY_EVIDENCE_CASES,
    ...LIFECYCLE_RECORDED_EVENT_CASES,
  ].flatMap(({ caseId }) =>
    LIFECYCLE_PROOFS.filter(([suffix]) => caseId.endsWith(`/${suffix}`)).map(([, defect]) => ({
      caseId,
      proof: `lifecycle-durability.test.ts: ${defect}`,
    }))
  ),
  {
    caseId: "AS-8/signed-token-status-inactive-after-revocation-before-expiry",
    proof:
      "lifecycle-cache-refusal-1204.test.ts: AS-8 fails a stand-in whose introspection of the revoked token answers active, and decides nothing from a blank answer or an inactive control",
  },
  {
    // Core 1819 only permits a cached positive result ("MAY"), so no served read is a violation: the case reads Not
    // applicable on a server that keeps none, and decides nothing on one that serves a read of a revoked grant.
    caseId: "RS-3/D1a-no-positive-cache-authorizes-after-revocation",
    proof:
      "lifecycle-no-positive-cache-1212.test.ts: a server that refuses every read after revocation reads Not applicable (measured); one that serves a read of the revoked grant, or answers 503, is never Not applicable and never a pass",
  },
  {
    // D1a-2 binds only an AS that issues packages; the case measures that, and a fan-out restore control is not yet defined.
    caseId: "AS-44/D1a-package-request-refused-so-no-fan-out",
    proof:
      "d1a-2-package-request-1212.test.ts: only a refused package of two singly granted details reads Not applicable; an AS that grants the package, or refuses the single details, is never Not applicable and never a pass",
  },
  {
    // Decides only through kills on a server that reports the run's declared build, so the generic defect loop skips it.
    caseId: "AS-44/P4-consumed-grant-delete-survives-in-request-kill",
    proof:
      "lifecycle-durability.test.ts: with the declared build, a server that ends the consumed grant before recording its delete, or ignores the confidential client's delete, fails the case; with no declared build it is not run",
  },
  {
    caseId: "AS-53/minimum-ignores-collection-completeness",
    proof:
      "as53-minimum-collection-independence-1212.test.ts: fails a stand-in that refuses the same grant once the stream is recorded complete",
  },
  ...LIFECYCLE_PROCESSING_AUTHORITY_CASES.map(({ caseId }) => ({
    caseId,
    proof:
      "lifecycle-processing-authority.test.ts: fails a stand-in that issues a credential or grant for the processing request or redeems a superseded refresh token, and decides nothing from an undecoded answer or an unproven 503",
  })),
  ...PASSIVE_OPERATOR_EVIDENCE_CASES.map(({ caseId }) => ({
    caseId,
    proof:
      "passive-operator-evidence.test.ts: injected wrong status, scope and reply outcomes, missing controls and out-of-contract fields",
  })),
  ...LIFECYCLE_WIRE_OBSERVATION_CASES.map(({ caseId }) => ({
    caseId,
    proof:
      "lifecycle-wire-observation.test.ts: fails each case when the operator's own records show the departure the case guards",
  })),
  {
    caseId: "RS-30/sparse-fieldset-preserves-frozen-required-data",
    proof: "adapter-hook-proofs.test.ts: drops only the single-record required field",
  },
  {
    caseId: "RS-2/client-claims-do-not-change-enforcement",
    proof: "client-claims-enforcement-grs-1204.test.ts: leaks an omitted field or mutates the served values",
  },
  {
    caseId: "AS-34/localized-consent-selects-owner-request-or-default-language",
    proof: "adapter-hook-proofs.test.ts: changes the rendered label under owner preference or a malformed tag",
  },
  {
    caseId: "AS-34/chosen-declaration-label-bound-and-retained",
    proof: "adapter-hook-proofs.test.ts: changes the retained label while preserving review evidence",
  },
  {
    caseId: "AS-9/introspection-carries-pdpp-extensions",
    proof:
      "as9-colocated-introspect.test.ts: wrong-token-kind / wrong-grant-id / missing-subject / missing-client stubs",
  },
  {
    caseId: "AS-8/revoked-token-introspects-inactive",
    proof: "as8-colocated-introspect.test.ts: stays-active-after-revoke stub",
  },
  {
    caseId: "AS-8/inactive-introspection-withholds-token-details",
    proof: "as8-colocated-introspect.test.ts: discloses-extra-fields-when-inactive stub",
  },
  {
    caseId: "AS-3/issued-grant-artifact-matches-section-7-schema",
    proof: "grant-schema-oracle.test.ts: missing-version artifact",
  },
  {
    caseId: "AS-18/introspection-requires-authentication",
    proof: "as18-open-introspection.test.ts: open introspection endpoint",
  },
  {
    caseId: "AS-10/single-use-grant-consumed",
    proof: "oracle-discrimination.test.ts: AS-10 observes the issuance decision for the same consumed grant",
  },
  {
    caseId: "AS-19/authorization-code-redemption-is-not-replayable",
    proof: "oracle-discrimination.test.ts: AS-19 replay oracle",
  },
  {
    caseId: "RS-1/get-blob-bytes",
    proof: "oracle-discrimination.test.ts: get-blob-bytes wrong-bytes / empty-200 / missing-cache-control",
  },
  {
    caseId: "RS-1/blob-redirect-response-valid",
    proof: "oracle-discrimination.test.ts: redirect-malformed; direct 200 is unsupported",
  },
  {
    caseId: "RS-1/blob-ref-mime-type-valid",
    proof: "oracle-discrimination.test.ts: records-invalid-mime",
  },
  { caseId: "RS-1/blob-outside-grant-refused", proof: "oracle-discrimination.test.ts: leaks-out-of-grant-blob" },
  {
    caseId: "RS-1/blob-range-support-is-advertised",
    proof: "blob-boundary.test.ts: honours Range with stored bytes but omits Accept-Ranges, or returns other bytes",
  },
  {
    caseId: "RS-1/blob-referenced-outside-projection-refused",
    proof: "blob-boundary.test.ts: serves the projection-excluded blob, answers 403, or denies the control blob",
  },
  {
    caseId: "RS-1/blob-referencing-record-outside-window-refused",
    proof: "blob-boundary.test.ts: serves the window-excluded blob, answers 403, or denies the control blob",
  },
  {
    caseId: "RS-5/owner-filter-narrows-and-never-widens",
    proof: "blob-boundary.test.ts: ignores an owner filter or widens an empty match to the whole read",
  },
  { caseId: "RS-1/blob-unauthenticated-refused", proof: "oracle-discrimination.test.ts: leaks-unauthenticated" },
  {
    caseId: "RS-20/overwrite-after-first-page-keeps-horizon-or-expires",
    proof:
      "sync-horizon-overwrite-446.test.ts: a page two that serves the overwritten record, in either the owner or the client session, or answers with another refusal, fails the case",
  },
];

/**
 * Cases that need a hook the bundled adapter does not expose to the CLI run
 * (exposing it would change the bundled summary), so the proof wraps the
 * adapter. `adapter` names the wrapper in `adapter-hook-proofs.test.ts`.
 */
export const HOOKED_DISCRIMINATION_MATRIX: readonly {
  readonly caseId: string;
  readonly defect: Defect;
  readonly adapter: "review-reading" | "refreshable";
}[] = [
  {
    caseId: "AS-4/wildcard-fields-expanded-before-issuance",
    defect: "carry-unexpanded-selection-into-review",
    adapter: "review-reading",
  },
  {
    caseId: "AS-4/wildcard-stream-name-expanded-before-issuance",
    defect: "carry-unexpanded-selection-into-review",
    adapter: "review-reading",
  },
  { caseId: "AS-20/refresh-reuse-revokes-the-family", defect: "refresh-without-rotation", adapter: "refreshable" },
  {
    caseId: "AS-20/refresh-reuse-revokes-the-family",
    defect: "accept-superseded-refresh-token",
    adapter: "refreshable",
  },
  {
    caseId: "AS-20/refresh-reuse-revokes-the-family",
    defect: "refresh-reuse-keeps-family-alive",
    adapter: "refreshable",
  },
  {
    caseId: "AS-20/refresh-reuse-revokes-the-family",
    defect: "refresh-reuse-spares-successor-refresh-token",
    adapter: "refreshable",
  },
];
