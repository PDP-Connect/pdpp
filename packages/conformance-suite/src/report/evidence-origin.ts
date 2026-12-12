// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The provenance rule (ADAPTER-CONTRACT.md section 5), behind one migration flag. With the flag on, the result builder
// derives each deciding row's origin from the recorder's own captures, never from what a case or kit wrote on the row,
// and refuses a deciding outcome that does not rest on a captured product response. With the flag off nothing here runs
// and the assessment is unchanged. The flag is removed, and the rule is always on, once every product's kit passes with
// it on.

import type { DeployedEntry, GrantRouteCode, RegisteredClient } from "./grant-journey.ts";
import { grantRouteRefusal } from "./grant-journey.ts";
import type { AssertionEvidence, AssertionOutcome, Evidence } from "./result.ts";

export type { DeployedEntry } from "./grant-journey.ts";

/** The flag and the kit configuration it reads. Present means on. */
export interface ProvenanceEnforcement {
  readonly deployedEntry?: DeployedEntry;
  readonly productOrigins?: readonly string[];
  readonly registeredClients?: readonly RegisteredClient[];
}

export type ProvenanceRefusalKind = "grant-route" | "kit-supplied" | "no-capture" | "untagged";

export interface ProvenanceRefusal {
  readonly kind: ProvenanceRefusalKind;
  readonly grantRouteCode?: GrantRouteCode;
  readonly text: string;
}

/**
 * The recorder's captures a verdict rests on: kept by the per-case recorder (only it attaches the `wire` copy) and not
 * marked as appended after the verdict.
 */
export function decidingCaptures(exchanges: readonly Evidence[] | undefined): readonly Evidence[] {
  return (exchanges ?? []).filter((exchange) =>
    !exchange.appended && exchange.wire !== undefined && exchange.wire.origin !== "kit-supplied"
  );
}

/**
 * Each row with the origin the harness gives it. A row's own `product-capture` claim is dropped: only the recorder's
 * captures confer it. Callers must supply only trusted captures. An ID inside a serialized result establishes
 * membership, so a stored result needs independent proof before its captures can be passed here.
 */
export function boundOrigins(
  rows: readonly AssertionEvidence[],
  captures: readonly Evidence[]
): readonly AssertionEvidence[] {
  const ids = new Set(decidingCaptures(captures).flatMap(({ wire }) => wire?.captureId ?? []));
  return rows.map(({ origin, ...row }) => {
    if (origin === "kit-supplied") {
      return { ...row, origin };
    }
    if (row.appended) {
      return row;
    }
    const bound = Array.isArray(row.captureIds) && row.captureIds.length > 0 && row.captureIds.every((id) => ids.has(id));
    return bound ? { ...row, origin: "product-capture" as const } : row;
  });
}

/** Read-only diagnostic for the archived replay. */
export const grantRouteProblem = (
  deciding: readonly Evidence[],
  captures: readonly Evidence[],
  entry: DeployedEntry | undefined
): string | undefined => grantRouteRefusal(deciding, captures, entry)?.text;

const DECIDED_MUST = new Set(["must", "must-not"]);

/**
 * True for an outcome that settles a record: a pass, a not-applicable (an absent path included), an observed pass kept
 * beside a statement, and a fail on a duty below MUST (a kit-supplied fail on a SHOULD can move the claim). A MUST
 * fail is exempt: a kit gains nothing by failing its own product on a duty it must meet.
 */
export function decidesRecord(outcome: AssertionOutcome, level: string): boolean {
  switch (outcome.outcome) {
    case "pass":
    case "not-applicable":
      return true;
    case "not-run":
      return "observedPass" in outcome && outcome.observedPass === true;
    case "fail":
      return !DECIDED_MUST.has(level);
    default:
      return false;
  }
}

/** The rows a deciding outcome rests on: its evidence and, for an absent path, the discovery and refusal rows. */
export function decidingRowsOf(outcome: AssertionOutcome): readonly AssertionEvidence[] {
  const evidence = "evidence" in outcome ? (outcome.evidence ?? []) : [];
  const absent = outcome.outcome === "not-applicable" && outcome.absentPath;
  return [...evidence, ...(absent ? [absent.discovery, absent.refusal] : [])].filter((row) => !row.appended);
}

const sourcesOf = (rows: readonly AssertionEvidence[]) => [...new Set(rows.map(({ source }) => source))].join("; ");

/**
 * The refusal for a deciding outcome whose rows are already tagged by the harness, or `undefined` when it stands.
 * `exchanges` is every exchange the case recorded.
 */
export function provenanceRefusal(
  caseId: string,
  outcome: AssertionOutcome,
  level: string,
  exchanges: readonly Evidence[],
  enforcement: ProvenanceEnforcement
): ProvenanceRefusal | undefined {
  if (!decidesRecord(outcome, level)) {
    return;
  }
  const rows = decidingRowsOf(outcome);
  const decided = `${outcome.outcome === "not-run" ? "observed pass" : outcome.outcome} refused for ${caseId}`;
  const supplied = rows.filter(({ origin }) => origin === "kit-supplied");
  if (supplied.length > 0) {
    return {
      kind: "kit-supplied",
      text: `The ${decided}: its deciding evidence was supplied by the kit (${sourcesOf(supplied)}), not captured from the product's response.`,
    };
  }
  const route = grantRouteRefusal(
    decidingCaptures(exchanges), exchanges, enforcement.deployedEntry, enforcement.productOrigins, enforcement.registeredClients
  );
  if (route) {
    return {
      kind: "grant-route",
      grantRouteCode: route.code,
      text: `The ${decided}: ${route.text}. Such a grant counts as kit-supplied.`,
    };
  }
  const untagged = rows.filter(({ origin }) => origin === undefined);
  if (untagged.length > 0) {
    return {
      kind: "untagged",
      text: `The ${decided}: ${untagged.length} deciding row(s) (${sourcesOf(untagged)}) cite no response the suite captured from the product.`,
    };
  }
  if (!rows.some(({ origin }) => origin === "product-capture")) {
    return { kind: "no-capture", text: `The ${decided}: no deciding row rests on a captured product response.` };
  }
  return;
}
