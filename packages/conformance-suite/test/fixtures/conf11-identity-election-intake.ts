// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ElectionObservation } from "./plan10-identity-election.ts";

type Choice = "chosen" | "pairwise";
type Gate = { readonly status: "synthetic-fixture"; readonly rule: "7.4-4" | "7.4-5" } |
  { readonly status: "missing"; readonly reason: string };
type GrantObservation = {
  readonly lineageAlias: string;
  readonly grantDigest: string;
  readonly issuedSubject: string;
};
interface LaterObservation {
  readonly clientAlias: string;
  readonly first: Choice;
  readonly second: Choice;
  readonly beforeOrder: number;
  readonly afterOrder: number;
  readonly before: GrantObservation;
  readonly after: GrantObservation;
}
type OptionalFact = { readonly state: "unavailable" } |
  { readonly state: "witnessed-not-applicable"; readonly sourceAlias: string };

const alias = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/u.test(value);
const digest = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

export function inspectInitialElectionFixture(observed: ElectionObservation | null | undefined): Gate {
  if (!observed?.review) return { status: "missing", reason: "initial-review" };
  if (!observed.artifact) return { status: "missing", reason: "initial-approval" };
  if (!observed.retained) return { status: "missing", reason: "initial-retained" };
  const { clientId, subjectId } = observed.review;
  if (!alias(clientId) || !alias(subjectId) || observed.issuedSubject !== subjectId ||
    [observed.artifact, observed.retained].some(item => item.clientId !== clientId || item.subjectId !== subjectId)) {
    return { status: "missing", reason: "initial-binding" };
  }
  return { status: "synthetic-fixture", rule: "7.4-4" };
}

/** Compares already supplied fictional observations. Does not issue a grant, identity, or token. */
export function inspectLaterElectionFixture(clients: readonly LaterObservation[]): Gate {
  const [a, b] = clients;
  if (clients.length !== 2 || !a || !b || !alias(a.clientAlias) || !alias(b.clientAlias) || a.clientAlias === b.clientAlias)
    return { status: "missing", reason: "two-clients" };
  if (a.first === b.first ||
    clients.some(row => !((row.first === "chosen" && row.second === "pairwise") ||
      (row.first === "pairwise" && row.second === "chosen")))) {
    return { status: "missing", reason: "opposite-authored-orders" };
  }
  const seen = new Set<string>();
  for (const { before, after, beforeOrder, afterOrder } of clients) {
    if (!alias(before.lineageAlias) || before.lineageAlias !== after.lineageAlias ||
      !alias(before.issuedSubject) || before.issuedSubject !== after.issuedSubject ||
      !digest(before.grantDigest) || !digest(after.grantDigest) || before.grantDigest === after.grantDigest ||
      seen.has(before.grantDigest) || seen.has(after.grantDigest) ||
      !Number.isSafeInteger(beforeOrder) || !Number.isSafeInteger(afterOrder) ||
      beforeOrder < 0 || beforeOrder >= afterOrder) {
      return { status: "missing", reason: "later-binding" };
    }
    seen.add(before.grantDigest);
    seen.add(after.grantDigest);
  }
  if (a.before.lineageAlias === b.before.lineageAlias) return { status: "missing", reason: "later-binding" };
  return { status: "synthetic-fixture", rule: "7.4-5" };
}

/** A coverage map for fixture planning, never an assertion about a real identity provider. */
export function identityFixtureCoverage(optional: OptionalFact) {
  const sourced = optional.state === "witnessed-not-applicable" && alias(optional.sourceAlias);
  return [
    { rule: "7-1398-5", fixture: "Plan 10 E independent instance boundary inventory", state: "fixture-only" },
    { rule: "7.4-2b", fixture: "Plan 10 E independently scoped comparisons", state: "fixture-only" },
    { rule: "AS-29a", fixture: "Plan 10 E scoped artifact binding and witnessed absence",
      state: sourced ? "witnessed-not-applicable" : "unavailable",
      reason: sourced ? "fixture-source-declared-inapplicable" : "no-attributable-fixture-fact",
      ...(sourced ? { sourceAlias: optional.sourceAlias } : {}) },
  ] as const;
}
