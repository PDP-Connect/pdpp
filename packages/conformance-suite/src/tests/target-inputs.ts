// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Records a family case cites but leaves unjudged because the TARGET must expose an input the suite cannot make
// itself: a fixture, a trace, a second subject, a statement. Each entry names that input, so the report attributes the
// Not run result to the target and says what it must supply. An input that no adapter member can accept is the
// suite's gap (SUITE_INPUT_GAPS): no target can supply it until the suite defines the member. A record left unjudged
// that is not listed in TARGET_INPUTS stays the suite's.

import type { FamilyAdapters } from "../harness/family.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { INPUT, reason } from "../report/verdict.ts";

// Each input names the adapter member that supplies it, and the case that reads that member. Where the suite defines no
// member yet, the input says so: the target cannot supply it until the suite does.
const NO_MEMBER = "The suite's target adapter defines no member for this yet";
const LOOKUP_TRACE = `A trace of the resource server's lookups of the current declaration or serving metadata, ordered against the refusal: the status and body are the same whether the refusal came before them or after. ${NO_MEMBER} (the field-refusal fixture's readTrace records source-schema reads for RS-32 only).`;
const PRE_UPGRADE_STATE =
  "The lifecycle deployment adapter's issueLegacyFamily and upgradeFamilies members (Core 2743, On upgrade), which AS-21/upgrade-requires-fresh-consent-for-unlinked-family reads; this token case does not read them yet. It needs a bearer issued before the upgrade, to present after it.";
const SEPARATED_INTROSPECTION =
  "Authenticated resource-server introspection captures from the target adapter's separatedIntrospectionFixture member: the suite introspects as a client, which must not receive instance bindings.";
const DECLARATION_CHANGE = `A control that changes the source declaration between grant issuance and the read, and reports the declaration version before and after. ${NO_MEMBER}.`;
const COLLECTION_TIMELINE =
  "The resources adapter's openCollectionTimeline member, which the RS-25 collection-freshness cases read; this case does not read it yet.";

/** Case id → record id → the input the target must expose. Each record is also named in the case's `unjudged`. */
export const TARGET_INPUTS: Readonly<Record<string, Readonly<Record<string, Reason<NeedCode>>>>> = {
  "RS-5b/client-request-predicates-rejected": {
    "8.L2234a": reason.input(
      INPUT.statementList,
      "The resource server's statement of the order in which it refuses a client filter and reads the declaration; the refusals on the wire are the same whether the lookup came first or after, so only an unknown_field answer shows a violation."
    ),
  },
  "RS-9a/filter-rejected-before-declaration": {
    "RS-9a-lookup-order": reason.input(
      INPUT.statementList,
      "The resource server's statement of the order in which it refuses a client filter and reads the declaration; the refusals on the wire (an undeclared and a declared field, exact and range) are the same whether the lookup came first or after, so only a declaration-first answer shows a violation."
    ),
  },
  "AS-2a/authorization-family-public-capabilities": {
    "AS-2c": reason.fixture(
      "private-capability",
      "A private-capability fixture: an owner-accepted capability the public declaration lacks, with a valid request that only that capability makes feasible."
    ),
    "AS-2d": reason.fixture(
      "private-capability",
      "The private-capability fixture of AS-2c and an authenticated owner review of its request, with an optional unapproved stream omitted or a required-stream failure ending in access_denied."
    ),
  },
  "AS-34a/authorization-family-localized-display-binding": {
    "AS-34d": reason.fixture(
      "consent-display-evidence",
      "Adapter evidence of the display text and language an earlier consent step showed, to compare with the final re-display and the retained consent evidence."
    ),
  },
  "6.R1032-1/authorization-family-trust-signal-and-logo-rendering": {
    "6.R1033-1-m": reason.input(
      INPUT.review("domain-control-trust-signal"),
      "An owner review that treats verified domain control as a trust signal, or the AS's statement that it presents none."
    ),
    "6.R1033-2": reason.input(
      INPUT.review("domain-control-status"),
      "An owner review that presents a domain-control status, or the AS's statement that it presents none."
    ),
  },
  "AS-11a/authorization-family-canonical-resource-keys": {
    "AS-11b": reason.fixture(
      "two-eligible-instances",
      "Two independently observed eligible instances on one stream, to name in one valid resources request."
    ),
    "7-1403-5": reason.fixture(
      "two-eligible-instances",
      "Two independently observed eligible instances on one stream, to name in one valid resources request."
    ),
  },
  "AS-28a/authorization-family-reviewed-time-meaning-and-bounds": {
    "AS-28b": reason.fixture(
      "relative-time-label-clock",
      "A rendered relative label with a frozen clock and time zone, and an owner artifact or adapter record that the AS verified the label for the bounds shown."
    ),
  },
  "AS-29a/authorization-family-pairwise-identifiers": {
    "7.4-2b": reason.fixture(
      "second-subject",
      "A second synthetic subject, to show the AS never reassigns an identifier to another subject."
    ),
    "7-1398-5": reason.fixture(
      "multi-source-subject",
      "More than one source and stream under one subject, to show instance handles are unique and scoped."
    ),
    "AS-29a": reason.fixture(
      "grant-and-id-token",
      "A representative grant and an ID Token, to compare grantors[].id and the token's sub across clients."
    ),
    "AS-29b": reason.input(
      INPUT.statementList,
      "The AS's account of how it derives each identifier; no exchange shows a client cannot reverse one."
    ),
    "AS-29c": reason.fixture(
      "login-and-id-token",
      "A controlled representative login and the signed ID Token issued to it."
    ),
    "AS-29d": reason.fixture(
      "subject-disclosure-choice",
      "An owner choice to disclose a global subject identifier to one client, with the consent evidence retained for that choice."
    ),
  },
  "AS-46a/authorization-family-narrowing-by-revoke-and-reissue": {
    "AS-46a": reason.fixture(
      "security-revocation-evidence",
      "Owner interface or adapter evidence of a synthetic security revocation: the ending, its reason and the disposition offer. The product has no owner route that ends a grant for security: its lifecycle code has a security revocation no HTTP route calls."
    ),
    "AS-46b": reason.fixture(
      "decommission-inventory",
      "An owner-only decommission fixture: the inventory, each disposition's stage and the warning for each delete no client has received. The product serves GET /owner/decommission and POST /owner/decommission/confirm; the kit has no control that reads them."
    ),
    "AS-46d": reason.fixture(
      "ended-grant-with-held-data",
      "An ended synthetic grant that still holds data, an owner erasure control for it, and the lifecycle report that follows. The product serves /pdpp/v1/owner/grants/erasure; the kit has no control that drives it."
    ),
  },
  "AS-48a/authorization-family-retrieval-policy-audit": {
    "AS-48b": reason.fixture(
      "retrieval-policy-audit",
      "The operator's per-hop policy decision (URL, decision, time) for each redirect and the final URL, correlated to the fixture's redirect events."
    ),
    "AS-48c": reason.fixture(
      "retrieval-policy-audit",
      "The operator's record of the socket destination of each connection, with the address validated immediately before it."
    ),
  },
  "8.10-1/freshness-lists-each-authorized-instance-once": {
    "8.L2184a": reason.control(
      "resources.openCollectionTimeline",
      `When the server's last collection really finished. ${COLLECTION_TIMELINE}`
    ),
  },
  "8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity": {
    "8.L2195f": reason.control(
      "resources.openCollectionTimeline",
      `Two collections run in a known order. ${COLLECTION_TIMELINE}`
    ),
  },
  "AS-20/token-family-no-single-use-refresh-token": {
    "S10-token-security-14": reason.input(
      INPUT.statementList,
      "The implementer's account of how refresh issuance and family revocation are serialized; one exchange at a time cannot interleave them."
    ),
    "S10-token-security-20": reason.control("lifecycle.upgradeFamilies", PRE_UPGRADE_STATE),
    "S10-token-security-21a": reason.control("lifecycle.upgradeFamilies", PRE_UPGRADE_STATE),
    "S10-token-security-21b": reason.control("lifecycle.upgradeFamilies", PRE_UPGRADE_STATE),
  },
  "8.L1995a/token-family-introspection-response-members": {
    "AS-18a": reason.control("resources.separatedIntrospectionFixture", SEPARATED_INTROSPECTION),
  },
};

/**
 * Case id → record id → an input no target can supply yet, because the suite's target adapter has no member to accept
 * it. These records stay unjudged as the suite's gap, not the target's: the suite must define the member first.
 */
export const SUITE_INPUT_GAPS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "8.L1995a/token-family-introspection-response-members": {
    "8.L2002b": `An owner token to introspect on the resource server's channel, with the owner's own independently listed connection scope to compare its bindings against. ${NO_MEMBER} (the token family offers neither).`,
    "8.L2006a": `An independent inventory of everything the resource server needs to enforce one request (expiry, subject, constraints, bindings), to compare its introspection response against. The members the Core lists are seen present, but presence does not show the context is complete. ${NO_MEMBER}.`,
  },
  "AS-2a/authorization-family-public-capabilities": {
    "AS-2b": `Adapter evidence of the retained SourceDeclaration snapshot that the resolution and the grant each used, to show they are the same snapshot (Core 2515). ${NO_MEMBER}.`,
  },
  "AS-21a/authorization-family-invalid-persisted-state-fails-closed": {
    "7-1477-1": `A control that changes the deployment's configuration between the persisted-state load and the read. ${NO_MEMBER}.`,
  },
  "RS-10/unknown-parameters-and-shapes-rejected": { "8.L2259a": LOOKUP_TRACE, "8.L2334c": LOOKUP_TRACE },
  "RS-15a/client-stream-metadata-is-a-grant-projection": {
    "RS-15b": DECLARATION_CHANGE,
    "RS-15c": DECLARATION_CHANGE,
  },
  "8.10-1/freshness-lists-each-authorized-instance-once": {
    "8.10-8": `The server's own record of which collections it can establish as relevant to a stream. ${NO_MEMBER}.`,
  },
};

/**
 * The case with the inputs the target must expose declared on it as typed needs, each also kept in `unjudged`. A suite
 * input gap is kept in `unjudged` only, so it stays the suite's error.
 */
export function withTargetInputs<Kind extends keyof FamilyAdapters>(testCase: FamilyCase<Kind>): FamilyCase<Kind> {
  const inputs = TARGET_INPUTS[testCase.caseId];
  const gaps = SUITE_INPUT_GAPS[testCase.caseId];
  if (inputs === undefined && gaps === undefined) {
    return testCase;
  }
  return {
    ...testCase,
    ...(inputs === undefined ? {} : { recordNeeds: inputs }),
    unjudged: {
      ...testCase.unjudged,
      ...gaps,
      ...(inputs && Object.fromEntries(Object.entries(inputs).map(([id, need]) => [id, need.text]))),
    },
  };
}
