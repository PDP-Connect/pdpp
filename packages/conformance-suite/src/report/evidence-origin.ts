// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The provenance rule (ADAPTER-CONTRACT.md section 5), behind one migration flag. With the flag on, the result builder
// derives each deciding row's origin from the recorder's own captures, never from what a case or kit wrote on the row,
// and refuses a deciding outcome that does not rest on a captured product response. With the flag off nothing here runs
// and the assessment is unchanged. The flag is removed, and the rule is always on, once every product's kit passes with
// it on.

import type { AssertionEvidence, AssertionOutcome, Evidence } from "./result.ts";

/**
 * The client entry the deployed product offers, as the kit declares it (kit configuration, never kit code). A grant a
 * deciding row rests on must come through this entry, with the journey in the case's capture.
 */
export interface DeployedEntry {
  /** Path (or URL) of the authorization endpoint the deployed product serves for the owner's step. */
  readonly authorizationEndpoint: string;
  /** How the owner's step is completed in the deployed setup: the name of the on-screen script that does it. */
  readonly ownerStep: string;
  /** Path (or URL) of the pushed authorization request endpoint (RFC 9126), when the deployed entry starts with one. */
  readonly parEndpoint?: string;
}

/** The flag and the kit configuration it reads. Present means on. */
export interface ProvenanceEnforcement {
  readonly deployedEntry?: DeployedEntry;
}

export type ProvenanceRefusalKind = "grant-route" | "kit-supplied" | "no-capture" | "untagged";

export interface ProvenanceRefusal {
  readonly kind: ProvenanceRefusalKind;
  readonly text: string;
}

/**
 * The recorder's captures a verdict rests on: kept by the per-case recorder (only it attaches the `wire` copy) and not
 * marked as appended after the verdict.
 */
export function decidingCaptures(exchanges: readonly Evidence[] | undefined): readonly Evidence[] {
  return (exchanges ?? []).filter((exchange) => !exchange.appended && exchange.wire !== undefined);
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

const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:\/\//iu;

const pathOf = (target: string): string => {
  const path = ABSOLUTE_URL.test(target) ? new URL(target).pathname : target;
  return path.split("?", 1)[0] ?? path;
};

const hasAuthorization = (exchange: Evidence): boolean =>
  [exchange.wire?.request.headers ?? {}, exchange.request.headers].some((headers) =>
    Object.keys(headers).some((name) => name.toLowerCase() === "authorization")
  );

/** A read of the resource server (Core's `/v1/` surface) made with a bearer credential: a read under a grant. */
const isGrantRead = (exchange: Evidence): boolean =>
  exchange.request.method === "GET" &&
  exchange.wire !== undefined &&
  pathOf(exchange.wire.request.target).startsWith("/v1/") &&
  hasAuthorization(exchange);

const isCodeRedemption = (exchange: Evidence): boolean =>
  exchange.request.method === "POST" &&
  exchange.wire !== undefined &&
  pathOf(exchange.wire.request.target).endsWith("/token") &&
  (exchange.wire.request.body ?? "").includes("authorization_code") &&
  exchange.response.status === 200;

/**
 * Where the grants a result's deciding reads use came from, judged from the case's own capture: `undefined` when no
 * deciding row reads under a grant or the grant came through the declared entry, otherwise why not.
 */
export function grantRouteProblem(
  deciding: readonly Evidence[],
  captured: readonly Evidence[],
  entry: DeployedEntry | undefined
): string | undefined {
  if (!deciding.some(isGrantRead)) {
    return;
  }
  if (!entry) {
    return "it reads under a grant, and the kit declares no deployed entry (authorization endpoint, PAR endpoint, owner step) to check the grant's route against";
  }
  const paths = captured.flatMap((exchange) => (exchange.wire ? [pathOf(exchange.wire.request.target)] : []));
  if (!captured.some(isCodeRedemption)) {
    return "it reads under a grant whose issuance is not in this case's capture (a grant from setup, an earlier case or a fixture issuer)";
  }
  const authorize = pathOf(entry.authorizationEndpoint);
  const par = entry.parEndpoint && pathOf(entry.parEndpoint);
  const missing = [...(par && !paths.includes(par) ? [par] : []), ...(paths.includes(authorize) ? [] : [authorize])];
  if (missing.length === 0) {
    return;
  }
  const other = [...new Set(paths.filter((path) => path.endsWith("/authorize") && path !== authorize))];
  const through = other.length > 0 ? ` (it went through ${other.join(", ")})` : "";
  return `its grant was not obtained through the deployed entry: the capture has no request to ${missing.join(" or ")}${through}`;
}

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
  const route = grantRouteProblem(decidingCaptures(exchanges), exchanges, enforcement.deployedEntry);
  return route
    ? { kind: "grant-route", text: `The ${decided}: ${route}. Such a grant counts as kit-supplied.` }
    : undefined;
}
