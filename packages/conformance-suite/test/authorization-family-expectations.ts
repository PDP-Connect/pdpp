// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Test helper (not a test file): what the clean authorization stand-in's issued grant is expected to judge.
// authorization-family.test.ts and authorization-no-par.test.ts both read it, so the PAR and no-PAR journeys
// are held to one set of expectations.

import { PROCESSING_ABSENCE_RECORDS } from "../src/tests/authorization-profile-absence.ts";

const EXPIRY_CASE = "6.16-21/authorization-family-review-and-issued-expiry";
const ALL_LISTED_TERMS = "7.3-4/authorization-family-issued-result-carries-every-listed-term";
export const MINIMUM_COLLECTION_STAND_IN_GAP = "6.15-18/minimum-independent-of-captured-collection-state";

/** Calibrate expiry and its neighboring non-expiry cases on AS policy, with no owner expiry control. */
const POLICY_EXPIRY_CASES = new Set([
  EXPIRY_CASE,
  ALL_LISTED_TERMS,
  "AS-3a/authorization-family-complete-grant-and-protected-delivery",
  "AS-15a/authorization-family-exact-review-and-stale-approval",
]);
export const policyExpiryForCase = (caseId: string): boolean => POLICY_EXPIRY_CASES.has(caseId);

/**
 * The case that asks what a client sees for a failure only the owner's accepted declaration decides (Core 1214, 1222). With
 * public acceptance the stand-in refuses that request before any review, so the case needs the owner-accepted stand-in,
 * as its own tests use (AS-27d passes the clean stand-in).
 */
const OWNER_ACCEPTANCE_CASES = new Set(["AS-27d/authorization-family-owner-declaration-failure-is-eligibility"]);
/** 7.3-4 compares the revision the final review names with the issued result's, so its review must name one. */
export const reportsReviewedRevisionForCase = (caseId: string): boolean =>
  caseId.startsWith("7.3-4/authorization-family-issued-result-carries-every-listed-term");
export const ownerAcceptsDeclarationForCase = (caseId: string): boolean => OWNER_ACCEPTANCE_CASES.has(caseId);

// Changing the stand-in's active election behavior is not an independent receipt for either passive case.
export const IDENTIFIER_ELECTION_STAND_IN_GAPS = [
  {
    caseId: "7.4-4/authorization-family-chosen-identifier-binding",
    requirementId: "7.4-4",
    code: "control:identifierElectionReceipt.initial",
    reason: /Separately witnessed authorized choice, issued grant, final approval and retained consent/u,
  },
  {
    caseId: "7.4-5/authorization-family-stable-identifier-election",
    requirementId: "7.4-5",
    code: "control:identifierElectionReceipt.continuity",
    reason: /opposite approved election orders, exact later same-lineage grants and independent change receipts/u,
  },
] as const;

export const isIdentifierElectionGapOnStandIn = (caseId: string) =>
  IDENTIFIER_ELECTION_STAND_IN_GAPS.some((gap) => gap.caseId === caseId);

// Conditional records the stand-in's issued grant shows absent their Core condition: not applicable on that grant.
// The processing-authority duties need a registered profile; none is registered, so they are Not applicable (Core 2660).
export const NOT_APPLICABLE_ON_STAND_IN = [
  "7-1389-5",
  "7-1391-6",
  ...PROCESSING_ABSENCE_RECORDS,
  "AS-37c",
  "AS-37d",
  // Core 2544 binds only an AS that shows a relative label for the time bounds; the stand-in's review shows none.
  "AS-28b",
  "C7-3",
  "C7-4",
  "C7-7",
] as const;

export const isNotApplicableOnStandIn = (caseId: string) =>
  NOT_APPLICABLE_ON_STAND_IN.some((record) => caseId.endsWith(`@${record}`));

/**
 * What the clean stand-in cannot give independent evidence for. Each result stays Not verified (cause: the target) and
 * names the evidence it lacks, never a pass: the suite now asks for that evidence and the stand-in supplies none. A
 * `record` entry names one record of a case that states its records apart; a `caseId` entry names a case that returns one
 * result. The reason pins the named gap, so a different Not verified is still a failure of the clean run.
 */
export const NOT_OBSERVABLE_ON_STAND_IN: readonly {
  readonly record?: string;
  readonly caseId?: string;
  readonly reason: RegExp;
}[] = [
  ...IDENTIFIER_ELECTION_STAND_IN_GAPS,
  // Whether the page keeps the data container distinct is a person's reading, not a difference between elements, and the
  // reading waits for a statement about the page's own data section. The stand-in's review page has no such section, so
  // the record names that missing capture (83b8529922 replaced the earlier "Human reading of data container" wording).
  { record: "6.R1069-1", reason: /rendered final-review capture with the data section to read/u },
  { record: "6.R1069-2", reason: /rendered final-review capture with the data section to read/u },
  // Core 2520 names the same four categories, so AS-7a also needs the data-container reading.
  { record: "AS-7a", reason: /rendered final-review capture with the data section to read/u },
  // Core 2547: which terms the retained recipient-terms id names is shown by no route; that arm is a statement slot.
  { record: "AS-31a", reason: /which terms the retained recipient-terms id and version name/u },
  // A rendered floor or an issued grant does not establish an independent exact-revision consent readback.
  { record: "6.11-12", reason: /Independent consent readback of the approved revision/u },
  // The stand-in's one issued grant lists one eligible instance.
  { record: "7-1398-4", reason: /at least two independently verified eligible instances/u },
  // One subject on one issuer: the client arm is an observed pass, and the subject and issuer arm is a statement slot.
  { record: "7.4-2b", reason: /only the subject or the issuer/u },
  { record: "7-1398-5", reason: /only the subject, the instance or the issuer/u },
  // The stand-in offers owner identifier election, but AS-29d still needs the independent choice and retained binding.
  { record: "AS-29d", reason: /An owner choice to disclose a global subject identifier/u },
  // The stand-in ends an approval after an eligibility change with a client callback, not an answer to the owner's own call.
  { record: "6.12-33", reason: /The owner's own answer to an approval after eligibility changed/u },
  // The ordinary stand-in neither captures independent owner readbacks nor changes a recorded collection declaration.
  {
    caseId: MINIMUM_COLLECTION_STAND_IN_GAP,
    reason: /Independent complete owner reads of an empty stream and declarations of both collection states/u,
  },
];

const notObservable = (caseId: string) =>
  NOT_OBSERVABLE_ON_STAND_IN.find((entry) =>
    entry.record === undefined ? entry.caseId === caseId : caseId.endsWith(`@${entry.record}`)
  );

/** The result is a gap the stand-in is known to leave, and it names that gap. */
export const isNotObservableOnStandIn = (caseId: string) => notObservable(caseId) !== undefined;
export const namesStandInGap = (caseId: string, text: string) => notObservable(caseId)?.reason.test(text) === true;

/**
 * The one result that stands for a case whose records are stated apart: any failure first, then any record that is
 * neither a pass nor not applicable, then a pass. A not-applicable record neither passes nor fails the case, so a
 * case that passes its other records passes.
 */
export function chooseCaseResult<Result extends { outcome: string }>(results: readonly Result[]): Result | undefined {
  return (
    results.find(({ outcome }) => outcome === "fail") ??
    results.find(({ outcome }) => outcome !== "pass" && outcome !== "not-applicable") ??
    results.find(({ outcome }) => outcome === "pass") ??
    results[0]
  );
}

// Cases that cite a record but read another surface than the fault changes, so the fault leaves them passing: the record
// is judged by more than one case, and the report fails it when either case fails (see pdpp-suite-r2-integration.test.ts).
// AS-3a reads the client_display and policy_uri of the issued grant; the consent faults change the retained consent artifact.
export const READS_ANOTHER_SURFACE: Readonly<Record<string, readonly string[]>> = {
  "AS-6a": ["AS-6a/authorization-family-extension-purpose"],
  "7-1379-5": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
  "7-1379-7": ["AS-3a/authorization-family-complete-grant-and-protected-delivery"],
  "AS-31a": ["AS-31a/authorization-family-request-commitments-and-retention-shape"],
  // The historical render fault double-escapes the text. Core 946 requires an inert result, not exact typography.
  "5.10-8": ["5.10-8/authorization-family-inert-client-review-text"],
  // The fault removes the declared wording; 5.R879-1 cannot tell that from other words, so it is listed unobservable below.
  "5.R879-1": ["5.R879-1/authorization-family-consent-time-meaning-rendered"],
  // The seeded fault changes the floor only on the minimum-fixture exchange; this case approves a plain request after a
  // declaration revision, and its own fault test is "6.11-9 fails when the grant approved after a later declaration revision".
  "6.11-9": ["6.11-9/authorization-family-required-fields-from-reviewed-declaration-not-later-revision"],
};

// AS-3a judges the issued grant for a purpose code outside Appendix A (7-1383-5). Under AS-6a the server issues no such
// grant to inspect. A refusal alone also does not reveal whether the cause was local policy or registry membership.
export const UNOBSERVABLE_UNDER: Readonly<Record<string, readonly string[]>> = {
  // The fault refuses the valid hosted client, so the verified-domain review the trust case reads for 6.R1033-1-m and
  // 6.R1033-2 does not exist; those two records read Not run, which AS-50a (the admission itself) fails.
  "AS-50a": ["6.R1032-1/authorization-family-trust-signal-and-logo-rendering"],
  // c9e17090d8: a same-owner repeat that the product answered differently decides nothing, so the fault that varies the answer
  // per request leaves AS-57a Not verified rather than failed.
  "AS-57a": ["AS-57a/authorization-family-matched-private-selection-variants"],
  // The case reports "not measurable as shipped" when introspection carries no required_fields, which the AS-51a fault removes.
  "AS-51a": ["AS-51d/authorization-family-frozen-floor-survives-declaration-revision"],
  // Core 916 permits a publisher's out-of-schema view suggestion, so the AS-12 fault leaves the view-membership case unjudged.
  "AS-12": ["AS-12/authorization-family-declared-view-field-membership"],
  // 1db888ecb7: AS-7a needs a separate absent-link control review before it judges the policy and terms links.
  "6.1-7": ["AS-7a/authorization-family-attributed-claims-and-requester-display"],
  "AS-6a": [
    "AS-3a/authorization-family-complete-grant-and-protected-delivery",
    "AS-6a/authorization-family-extension-purpose",
  ],
  // Without ui_locales_supported the AS-authored prose has no locale fallback to show, so the language half is unobservable.
  "6.5-2": ["6.R1057-1/authorization-family-server-access-mode-prose-and-language"],
  // The empty review of this fault gives the empty-floor case no stream row to read, so it stays Not verified.
  "S11-data-minimization-2": ["AS-51c/authorization-family-empty-required-floor-is-explicit"],
  // Issuance still carries the expiry; without the review's value there is nothing to compare it with.
  "6.16-21": [ALL_LISTED_TERMS],
  // Omitted purpose does not show unsafe rendering under Core 946; the other purpose obligations still decide.
  "6.R1091-2": ["5.10-8/authorization-family-inert-client-review-text"],
  // Core 879 accepts the declared meaning in other words, so a review that omits the declared text is left for a human
  // reading (Not verified) rather than failed.
  "5.R879-1": ["5.R879-1/authorization-family-consent-time-meaning-rendered"],
};

// A server that offers no pushed requests has no pushed endpoint whose answers the 6.12-25 case could judge (Core 1232).
export const NOT_APPLICABLE_UNDER: Readonly<Record<string, readonly string[]>> = {
  "S10-grant-integrity-2": ["6.12-25/authorization-family-pushed-request-binding-answers"],
};

// A fault that drops the minimum leaves a below-minimum selection accepted, so the case that watches the
// refusal of such a selection also sees the wrong decision. Other shared observations are listed below.
export const ALSO_OBSERVED_BY: Readonly<Record<string, readonly string[]>> = {
  "AS-30a": ["AS-30d/authorization-family-unmet-minimum-is-access-denied"],
  // Core 7-1379-5: a retained client_display cut to nothing differs from the reviewed one, so the exact-review case sees it too.
  "7-1379-5": ["AS-15a/authorization-family-exact-review-and-stale-approval"],
  // The AS-1 fault accepts a lone unknown detail type (eb345be519 made the probe one entry). The detail-metadata case sends
  // the same unknown-type request, so it also sees the wrong decision.
  "AS-1": ["AS-33/authorization-family-detail-metadata"],
  // The 6.11-5 fault accepts a request that pairs resources with several handles, the probe AS-11b and 7-1403-5 send.
  "6.11-5": ["AS-11a/authorization-family-canonical-resource-keys"],
  // The AS-31a fault ignores a retention duration of P1M. The grammar case owns that probe (AS-31b, 7.24-2, 7.24-3);
  // the commitments case no longer sends it, so the fault no longer fails that case (Core 7.24).
  "AS-31a": ["7.24-3/authorization-family-retention-duration-is-whole-days"],
  // The AS-27b fault accepts a publicly invalid time bound, which is the probe AS-27c refuses, so AS-27c also sees it.
  // It also stores the time_range on a stream with no consent_time_field, the time half of 5.3-7.
  "AS-27b": [
    "AS-27c/authorization-family-public-validation-error-only-for-public-invalidity",
    "5.3-7/authorization-family-unsupported-selection-parameter",
    // 8a347f2546 and 15e8d35ff0: AS-27d no longer changes the owner's eligibility; it sends an untimed stream's time_range for
    // an owner whose state is unchanged, so the AS-27b fault (which grants that time_range) is what it sees, not AS-27c's.
    "AS-27d/authorization-family-owner-declaration-failure-is-eligibility",
  ],
  // The AS-53a fault fails the optional stream that names an ineligible instance; the public-capabilities case reads the same
  // ineligible-stream measurement (measureIneligibleStreams) and sees the same wrong decision.
  "AS-53a": ["AS-2a/authorization-family-public-capabilities"],
  // The 6.6-6 fault accepts an unknown detail member. The public-capabilities case sends that request as one of AS-2a's
  // public invalidities (Core 1222), so it sees the wrong decision too.
  "6.6-6": ["AS-2a/authorization-family-public-capabilities"],
  // The AS-3a fault puts the reviewed claims into the grant, which the 7.2-16 case searches for, and which AS-7c
  // (Core 2520: claims stay out of the resolved grant and RS enforcement) also searches the token response and
  // introspection for.
  "AS-3a": [
    "7.2-16/authorization-family-claims-and-bound-display-text-stay-outside-the-grant",
    "AS-7a/authorization-family-attributed-claims-and-requester-display",
  ],
  // The AS-24a fault reuses the active grant's id for a later approval of the same terms, so the old grant's retained
  // consent evidence is replaced by the later snapshot, which AS-16a's consent-evidence arm reads (Core 2532).
  "AS-24a": ["AS-16a/authorization-family-retained-declaration-through-issuance"],
  // The 7.4-1 fault also gives both clients one grantor identifier, which the representative-grantor case reads.
  "7.4-1": ["7-1390-10/authorization-family-representative-grantor-ids-are-pairwise"],
  // The 7-1390-10 fault makes grantors[].id the same for both clients; the pairwise case reads the representative grants for
  // AS-29a's correlated grantor and ID Token subjects and sees the same wrong identifier.
  "7-1390-10": ["AS-29a/authorization-family-pairwise-identifiers"],
  // The dedicated expiry case sees the issued expiry omitted or changed independently of AS-3a's delivery duty.
  "7.3-4": [EXPIRY_CASE],
  "6.16-13": [ALL_LISTED_TERMS],
  // The fixture's historical narrowing switch removes the narrowing disposition disclosure
  // in Core 2562; it is witnessed under AS-46c.
  "AS-46c": [
    "AS-46c/authorization-family-narrowing-by-revoke-and-reissue",
    "7.12-2/authorization-family-narrowing-explains-delete",
    "P3-1/authorization-family-prefinal-narrowing-disposition-effects",
  ],
  "P3-1": [
    "AS-46c/authorization-family-narrowing-by-revoke-and-reissue",
    "7.12-3/authorization-family-narrowing-explains-keep",
  ],
  "7.12-1": ["AS-46c/authorization-family-narrowing-by-revoke-and-reissue"],
  "7.12-2": [
    "AS-46c/authorization-family-narrowing-by-revoke-and-reissue",
    "P3-1/authorization-family-prefinal-narrowing-disposition-effects",
  ],
  "7.12-3": [
    "AS-46c/authorization-family-narrowing-by-revoke-and-reissue",
    "P3-1/authorization-family-prefinal-narrowing-disposition-effects",
  ],
  "7.15-10": ["AS-46c/authorization-family-narrowing-by-revoke-and-reissue"],
  // The AS-14a fault accepts an unsupported permission, which the AS-33 metadata case refuses (Core 6.9).
  // AS-56d states the same closed rules as an independent-recipient permission request, which the fault accepts.
  "AS-14a": [
    "AS-33/authorization-family-detail-metadata",
    "AS-56a/authorization-family-independent-recipient-disclosure",
  ],
  // Core 6.R1091-2 omits the reviewed description, changing the exact-review and commitments observations.
  "6.R1091-2": [
    "AS-15a/authorization-family-exact-review-and-stale-approval",
    "AS-31a/authorization-family-request-commitments-and-retention-shape",
  ],
  "O7-2": ["AS-14a/authorization-family-closed-processing-permissions"],
  // The 6.9-7 fault advertises and accepts the reserved identifier, which the AS-14a processing case also observes.
  "6.9-7": ["AS-14a/authorization-family-closed-processing-permissions"],
  // Review-side and grant-side faults that change terms the grant also carries: the cases that compare the
  // review with the issued grant, or the artifact with the review, observe the same disagreement.
  // The S11-data-minimization-2 fault empties the structured shown streams the review observation returns.
  // Every case that reads the structured shown streams (wildcard expansion, exact review, retained declaration, resolution,
  // required-fields review) sees the same empty review.
  "S11-data-minimization-2": [
    "AS-4/authorization-family-expanded-wildcard-and-preset",
    "AS-15a/authorization-family-exact-review-and-stale-approval",
    "AS-16a/authorization-family-retained-declaration-through-issuance",
    "AS-30a/authorization-family-field-and-time-minima",
    "AS-51a/authorization-family-required-fields-in-review-and-results",
    "6.13-1/authorization-family-retained-selection-expansion-at-review",
  ],
  // A review that shows the wrong term also fails the resolution record AS-30a, which judges the valid narrowing's final review.
  "7.2-6": [
    "AS-4/authorization-family-expanded-wildcard-and-preset",
    "AS-16a/authorization-family-retained-declaration-through-issuance",
    "AS-30a/authorization-family-field-and-time-minima",
  ],
  "6.16-11": ["AS-31a/authorization-family-request-commitments-and-retention-shape"],
  // The issued result must carry exactly the permissions requested and the expiry seen in final review (Core 7.3-4).
  "AS-36d": ["7.3-4/authorization-family-issued-result-carries-every-listed-term"],
  "6.8-24a": ["7.3-4/authorization-family-issued-result-carries-every-listed-term"],
  "7.2-8": ["AS-31a/authorization-family-request-commitments-and-retention-shape"],
  // 1db888ecb7: the requester-presentation case compares the policy and terms links the owner page showed with the grant's.
  "7.2-9": [
    "AS-3a/authorization-family-complete-grant-and-protected-delivery",
    "6.1-7/authorization-family-observable-requester-presentation",
  ],
  // AS-51a reads the issued grant's frozen schema-required floor, so a fault that drops or alters it also fails AS-51a.
  "6.11-9": ["AS-51a/authorization-family-required-fields-in-review-and-results"],
  "6.14-5": ["AS-51a/authorization-family-required-fields-in-review-and-results"],
  "7.2-12": ["AS-15a/authorization-family-exact-review-and-stale-approval"],
  // AS-5c sends a stream with neither fields nor view, the same invalid shape the 6.R1210-1 fault accepts (Core 6.R1210-1).
  "6.R1210-1": ["AS-5a/authorization-family-one-selection-form"],
  // Core 6.R1034-2 renders the client's logo in consent; the trust case judges that logo as Core 6.R1034-1 does.
  "6.R1034-2": ["6.R1032-1/authorization-family-trust-signal-and-logo-rendering"],
};
