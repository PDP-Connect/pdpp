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
const SEPARATED_INTROSPECTION =
  "Authenticated resource-server introspection captures from the target adapter's separatedIntrospectionFixture member: the suite introspects as a client, which must not receive instance bindings.";
/** What AS-18a needs from the target: the suite makes no authenticated resource-server introspection call itself. */
export const SEPARATED_INTROSPECTION_NEED = reason.control(
  "resources.separatedIntrospectionFixture",
  SEPARATED_INTROSPECTION
);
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
    // Core 2187: a server that cannot establish safely which operations are relevant reports null. Whether it can is
    // internal to it, so a null and a timestamp both conform on the wire and only its own statement decides.
    "8.10-8": reason.input(
      INPUT.statementList,
      "The resource server's statement of whether it can establish safely which collections are relevant to a stream; a null last_success_at and a timestamp both conform on the wire, so only that statement shows a violation."
    ),
  },
  "8.L2195a/client-freshness-is-coarsened-to-one-declared-granularity": {
    "8.L2195f": reason.control(
      "resources.openCollectionTimeline",
      `Two collections run in a known order. ${COLLECTION_TIMELINE}`
    ),
  },
  "AS-18a/token-family-separated-introspection-authenticates-the-rs": {
    "AS-18a": SEPARATED_INTROSPECTION_NEED,
  },
};

/**
 * Case id → record id → an input no target can supply yet, because the suite's target adapter has no member to accept
 * it. These records stay unjudged as the suite's gap, not the target's: the suite must define the member first.
 */
export const SUITE_INPUT_GAPS: Readonly<Record<string, Readonly<Record<string, string>>>> = {};

/**
 * Case id → records whose need above is the implementer's statement and whose case observed the part an exchange can
 * show (the refusals on the wire). The pass stays as measured; the statement covers the lookup order only.
 */
const STATEMENT_RESIDUE: Readonly<Record<string, readonly string[]>> = {
  "RS-5b/client-request-predicates-rejected": ["8.L2234a"],
  "RS-9a/filter-rejected-before-declaration": ["RS-9a-lookup-order"],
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
    ...(STATEMENT_RESIDUE[testCase.caseId] && { statementResidue: STATEMENT_RESIDUE[testCase.caseId] }),
    unjudged: {
      ...testCase.unjudged,
      ...gaps,
      ...(inputs && Object.fromEntries(Object.entries(inputs).map(([id, need]) => [id, need.text]))),
    },
  };
}
