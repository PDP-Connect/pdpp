// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Records a family case cites but leaves unjudged because the TARGET must expose an input the suite cannot make
// itself: a fixture, a trace, a second subject, a statement. Each entry names that input, so the report attributes the
// Not verified result to the target and says what it must supply. A record left unjudged that is not listed here is
// one this suite could still observe: it stays the suite's.

import type { FamilyAdapters } from "../harness/family.ts";
import type { FamilyCase } from "../harness/runner.ts";

// Core 2658: an observation the wire cannot show comes from "a declared deployment adapter". Each input below names the
// observation that adapter reports, so a target owner knows what to declare.
const ADAPTER = "A declared deployment adapter (Core 2658)";
const LOOKUP_TRACE = `${ADAPTER} that reports the resource server's lookups of the current declaration or serving metadata, with their order against the refusal: the status and body are the same whether the refusal came before them or after.`;
const PRE_UPGRADE_STATE =
  "A declared upgrade fixture (Core 2743, On upgrade): a bearer credential issued by a pre-upgrade build of the target, retained across the upgrade and supplied by the target's launcher, which restarts the target on the upgraded build over the same durable store, to present after it.";
const SEPARATED_INTROSPECTION = `${ADAPTER} that reports authenticated resource-server introspection captures (the target adapter's separatedIntrospectionFixture member): the suite introspects as a client, which must not receive instance bindings.`;
const DECLARATION_CHANGE = `${ADAPTER} that changes the source declaration between grant issuance and the read, and reports the declaration version before and after.`;

/** Case id → record id → the input the target must expose. Each record is also named in the case's `unjudged`. */
export const TARGET_INPUTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "AS-2a/authorization-family-public-capabilities": {
    "AS-2b": `${ADAPTER} that reports the retained SourceDeclaration snapshot that the resolution and the grant each used, to show they are the same snapshot (Core 2515).`,
    "AS-2c":
      "A private-capability fixture: an owner-accepted capability the public declaration lacks, with a valid request that only that capability makes feasible.",
    "AS-2d":
      "The private-capability fixture of AS-2c and an authenticated owner review of its request, with an optional unapproved stream omitted or a required-stream failure ending in access_denied.",
  },
  "AS-5a/authorization-family-one-selection-form": {
    "AS-5a": `${ADAPTER} that reports the binding-neutral Source validation verdict for a request with both selection forms and for one with neither (Core 2518); the OAuth mapping alone does not identify the Source verdict.`,
  },
  "AS-34a/authorization-family-localized-display-binding": {
    "AS-34d":
      "Adapter evidence of the display text and language an earlier consent step showed, to compare with the final re-display and the retained consent evidence.",
  },
  "6.R1032-1/authorization-family-trust-signal-and-logo-rendering": {
    "6.R1033-1-m":
      "An owner review that treats verified domain control as a trust signal, or the AS's statement that it presents none.",
    "6.R1033-2": "An owner review that presents a domain-control status, or the AS's statement that it presents none.",
  },
  "AS-11a/authorization-family-canonical-resource-keys": {
    "AS-11b": "Two independently observed eligible instances on one stream, to name in one valid resources request.",
  },
  "AS-28a/authorization-family-reviewed-time-meaning-and-bounds": {
    "AS-28b":
      "A rendered relative label with a frozen clock and time zone, and an owner artifact or adapter record that the AS verified the label for the bounds shown.",
  },
  "AS-29a/authorization-family-pairwise-identifiers": {
    "7.4-2b": "A second synthetic subject, to show the AS never reassigns an identifier to another subject.",
    "7-1398-5": "More than one source and stream under one subject, to show instance handles are unique and scoped.",
    "AS-29a": "A representative grant and an ID Token, to compare grantors[].id and the token's sub across clients.",
    "AS-29b": "The AS's account of how it derives each identifier; no exchange shows a client cannot reverse one.",
    "AS-29c": "A controlled representative login and the signed ID Token issued to it.",
    "AS-29d":
      "An owner choice to disclose a global subject identifier to one client, with the consent evidence retained for that choice.",
  },
  "AS-46a/authorization-family-narrowing-by-revoke-and-reissue": {
    "AS-46a":
      "Owner interface or adapter evidence of a synthetic security revocation: the ending, its reason and the disposition offer.",
    "AS-46b":
      "An owner-only decommission fixture: the inventory, each disposition's stage and the warning for each delete no client has received.",
    "AS-46d":
      "An ended synthetic grant that still holds data, an owner erasure control for it, and the lifecycle report that follows.",
  },
  "AS-21a/authorization-family-invalid-persisted-state-fails-closed": {
    "7-1477-1": `${ADAPTER} that changes the deployment's configuration between the persisted-state load and the read.`,
  },
  "AS-48a/authorization-family-retrieval-policy-audit": {
    "AS-48b":
      "The operator's per-hop policy decision (URL, decision, time) for each redirect and the final URL, correlated to the fixture's redirect events.",
    "AS-48c":
      "The operator's record of the socket destination of each connection, with the address validated immediately before it.",
  },
  "RS-5b/client-request-predicates-rejected": { "8.L2234a": LOOKUP_TRACE },
  "RS-9a/filter-rejected-before-declaration": { "RS-9a-lookup-order": LOOKUP_TRACE },
  "RS-10/unknown-parameters-and-shapes-rejected": { "8.L2259a": LOOKUP_TRACE, "8.L2334c": LOOKUP_TRACE },
  "RS-15a/client-stream-metadata-is-a-grant-projection": {
    "8.L2110g": DECLARATION_CHANGE,
    "RS-15b": DECLARATION_CHANGE,
    "RS-15c": DECLARATION_CHANGE,
  },
  "8.10-1/freshness-lists-each-authorized-instance-once": {
    "8.L2184a": `${ADAPTER} that reports when the server's last collection really finished, or lets the suite control it.`,
    "8.10-8": `${ADAPTER} that reports the server's own record of which collections it can establish as relevant to a stream.`,
  },
  "8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity": {
    "8.L2195f": `${ADAPTER} that runs two collections in a known order.`,
  },
  "AS-20/token-family-no-single-use-refresh-token": {
    "S10-token-security-14":
      "The implementer's account of how refresh issuance and family revocation are serialized; one exchange at a time cannot interleave them.",
    "S10-token-security-20": PRE_UPGRADE_STATE,
    "S10-token-security-21a":
      "A declared upgrade fixture (Core 2743, On upgrade): a live refresh family with no persisted bearer linkage, issued by a pre-upgrade build of the target and supplied by the target's launcher, which restarts the target on the upgraded build over the same durable store.",
    "S10-token-security-21b":
      "A declared upgrade fixture (Core 2743, On upgrade): a live refresh family with no persisted bearer linkage, issued by a pre-upgrade build of the target and supplied by the target's launcher, which restarts the target on the upgraded build over the same durable store; the suite then presents the covered bearer for renewal.",
  },
  "8.L1995a/token-family-introspection-response-members": {
    "8.L2002a": SEPARATED_INTROSPECTION,
    "8.L2002b": SEPARATED_INTROSPECTION,
    "8.L2006a": SEPARATED_INTROSPECTION,
    "AS-18a": SEPARATED_INTROSPECTION,
  },
};

/** The case with the inputs the target must expose declared on it, each also kept in `unjudged`. */
export function withTargetInputs<Kind extends keyof FamilyAdapters>(testCase: FamilyCase<Kind>): FamilyCase<Kind> {
  const inputs = TARGET_INPUTS[testCase.caseId];
  if (inputs === undefined) {
    return testCase;
  }
  return { ...testCase, targetInputs: inputs, unjudged: { ...testCase.unjudged, ...inputs } };
}
