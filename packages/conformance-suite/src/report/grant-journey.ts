// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import type { Evidence } from "./result.ts";

/** The deployed client entry declared in kit configuration. */
export interface DeployedEntry {
  readonly authorizationEndpoint: string;
  readonly parEndpoint?: string;
  readonly ownerStep: string;
}

export interface RegisteredClient {
  readonly id: string;
  readonly redirectUri: string;
}

const CALLBACK_RESPONSE_FIELDS = ["code", "state", "iss", "session_state"];

/** Compare the registered URI and the redirect with OAuth response parameters removed. */
export function callbackDigest(value: string, isResponse = false): string | undefined {
  const url = URL.parse(value);
  if (!url || url.hash || url.username || url.password) return;
  if (isResponse) {
    if (url.searchParams.getAll("code").length !== 1) return;
    for (const field of CALLBACK_RESPONSE_FIELDS) url.searchParams.delete(field);
  } else if (CALLBACK_RESPONSE_FIELDS.some((field) => url.searchParams.has(field))) {
    // The response fields cannot be distinguished from registered query values.
    return;
  }
  url.search = url.searchParams.toString();
  return createHash("sha256").update(url.href).digest("hex");
}

/** Private fields extracted by the recorder before wire redaction. Credential values are digests. */
export interface GrantCapture {
  readonly sequence: number;
  readonly endpoint: string;
  readonly advertised?: { readonly entries: readonly string[]; readonly tokenEndpoint?: string };
  /** Set by the suite's own browser observer only. Adapter callbacks carry no such capture. */
  readonly ownerRun?: {
    readonly id: string;
    readonly task: string;
    readonly source: "browser-observer";
    readonly start?: true;
  };
  readonly pushedRequest?: string;
  readonly requestUri?: string;
  readonly returnedCode?: string;
  readonly requestState?: string;
  readonly redirectState?: string;
  readonly redeemedCode?: string;
  readonly tokenRequest?: string;
  readonly tokenClient?: string;
  readonly tokenCallback?: string;
  readonly redirectDestination?: string;
  readonly accessToken?: string;
  readonly refreshToken?: string;
  readonly redeemedRefreshToken?: string;
  readonly bearer?: string;
  readonly issuedGrants?: readonly string[];
  readonly requestedGrants?: readonly string[];
  readonly returnedGrant?: string;
}

const LINKS = {
  "issuance-missing": "the case has no captured issuance with a grant identity before the read",
  "grant-mismatch": "the grant used is different from the grant the captured journey issued",
  "identity-missing": "the deciding capture does not identify which grant it used",
  "owner-step-missing": "no captured on-screen owner script redirect produced the code used for issuance",
  "token-endpoint-unverified": "the issuance request does not match a token endpoint advertised by the product",
  "callback-unverified": "the captured owner redirect does not match the registered callback for the redeeming client",
  "entry-missing": "the recorded owner script did not start through an entry advertised by the product or declared in the kit",
} as const;
export type GrantRouteCode = keyof typeof LINKS;

const captured = (exchange: Evidence): GrantCapture | undefined =>
  exchange.wire?.captureId && exchange.wire.origin !== "kit-supplied" ? exchange.wire.grant : undefined;

function grantRead(exchange: Evidence, captures: readonly GrantCapture[]): boolean {
  const wire = exchange.wire;
  if (!wire) return false;
  const grant = captured(exchange);
  if (grant?.accessToken) return true;
  if (grant?.requestedGrants?.length || grant?.returnedGrant) return true;
  if (grant?.bearer && captures.some((row) => row.accessToken === grant.bearer || row.refreshToken === grant.bearer)) return true;
  // Old packs do not have the recorder's credential digest. They can identify a use, never prove its route.
  const resource = wire.request.target.startsWith("/v1/") ||
    (grant?.bearer !== undefined && /^\/pdpp\/v1\/(?:streams|blobs)(?:[/?]|$)/u.test(wire.request.target));
  return exchange.request.method === "GET" && resource &&
    [wire.request.headers, exchange.request.headers].some((headers) =>
      Object.keys(headers).some((name) => name.toLowerCase() === "authorization")
    );
}

function matchesEntry(endpoint: string, entry: string | undefined, productOrigins: readonly string[]): boolean {
  if (!entry) return false;
  if (!entry.startsWith("/")) return endpoint === entry.split("?")[0];
  const url = URL.parse(endpoint);
  return url !== null && (!productOrigins.length || productOrigins.includes(url.origin)) &&
    url.pathname === entry.split("?")[0];
}

function routeForIssuance(
  issued: GrantCapture,
  captures: readonly GrantCapture[],
  entry: DeployedEntry | undefined,
  productOrigins: readonly string[],
  registeredClients: readonly RegisteredClient[]
): GrantRouteCode | undefined {
  const productCapture = (row: GrantCapture) => !productOrigins.length ||
    productOrigins.includes(URL.parse(row.endpoint)?.origin ?? "");
  const metadata = captures.filter((row) =>
    productCapture(row) && row.sequence < issued.sequence &&
    row.advertised?.tokenEndpoint !== undefined && row.advertised.tokenEndpoint === issued.tokenRequest
  );
  if (metadata.length === 0) return "token-endpoint-unverified";
  const advertisedEntry = (row: GrantCapture) => metadata.some((document) =>
    document.sequence < row.sequence && document.advertised?.entries.includes(row.endpoint)
  );
  const redirects = captures.filter((row) =>
    row.sequence < issued.sequence && row.ownerRun?.source === "browser-observer" &&
    (!entry || row.ownerRun.task === entry.ownerStep) &&
    row.returnedCode !== undefined && row.returnedCode === issued.redeemedCode
  );
  if (redirects.length === 0) return "owner-step-missing";
  const callbacks = registeredClients
    .filter(({ id }) => id === issued.tokenClient)
    .flatMap(({ redirectUri }) => callbackDigest(redirectUri) ?? []);
  const registered = redirects.filter((redirect) =>
    redirect.redirectDestination && callbacks.includes(redirect.redirectDestination) &&
    (!issued.tokenCallback || issued.tokenCallback === redirect.redirectDestination)
  );
  if (registered.length === 0) return "callback-unverified";
  for (const redirect of registered) {
    const start = captures.find((row) =>
      row.ownerRun?.source === "browser-observer" && row.ownerRun.start && row.ownerRun.id === redirect.ownerRun?.id && row.sequence <= redirect.sequence
    );
    if (!start) continue;
    if (start.requestState && start.requestState !== redirect.redirectState) return "owner-step-missing";
    if (matchesEntry(start.endpoint, entry?.authorizationEndpoint, productOrigins) || advertisedEntry(start)) return;
    if (start.requestUri && captures.some((row) =>
      row.sequence < start.sequence && row.pushedRequest === start.requestUri &&
      (matchesEntry(row.endpoint, entry?.parEndpoint, productOrigins) ||
        advertisedEntry(row))
    )) return;
  }
  return "entry-missing";
}

export function grantRouteRefusal(
  deciding: readonly Evidence[],
  exchanges: readonly Evidence[],
  entry: DeployedEntry | undefined,
  productOrigins: readonly string[] = [],
  registeredClients: readonly RegisteredClient[] = []
): { readonly code: GrantRouteCode; readonly text: string } | undefined {
  const captures = exchanges.flatMap((exchange) => captured(exchange) ?? []);
  return grantUseRefusal(deciding.filter((row) => grantRead(row, captures)), captures, entry, productOrigins, registeredClients);
}

function grantUseRefusal(
  deciding: readonly Evidence[],
  captures: readonly GrantCapture[],
  entry: DeployedEntry | undefined,
  productOrigins: readonly string[],
  registeredClients: readonly RegisteredClient[]
): { readonly code: GrantRouteCode; readonly text: string } | undefined {
  const issuances = new Map<GrantCapture, {
    readonly grants: readonly string[];
    readonly problem?: GrantRouteCode;
  }>();
  const refreshes = new Map<string, GrantCapture>();
  for (const capture of [...new Set(captures)].sort((a, b) => a.sequence - b.sequence)) {
    if (!capture.accessToken) continue;
    const parent = capture.redeemedRefreshToken ? refreshes.get(capture.redeemedRefreshToken) : undefined;
    const prior = parent ? issuances.get(parent) : undefined;
    const grants = capture.issuedGrants ?? prior?.grants ?? [];
    let problem: GrantRouteCode | undefined;
    if (!capture.redeemedRefreshToken) {
      problem = routeForIssuance(capture, captures, entry, productOrigins, registeredClients);
    } else if (!prior || parent?.tokenRequest !== capture.tokenRequest) {
      problem = "issuance-missing";
    } else if (grants.some((id) => !prior.grants.includes(id))) {
      problem = "grant-mismatch";
    } else {
      problem = prior.problem;
    }
    issuances.set(capture, { grants, ...(problem && { problem }) });
    if (capture.refreshToken) refreshes.set(capture.refreshToken, capture);
  }

  for (const exchange of deciding) {
    const read = captured(exchange);
    const issuance = read && issuances.get(read);
    if (issuance) {
      const code = issuance.problem ?? (!issuance.grants.length ? "identity-missing" : undefined);
      if (code) return { code, text: LINKS[code] };
      continue;
    }
    const identities = [...new Set([...(read?.requestedGrants ?? []), ...(read?.returnedGrant ? [read.returnedGrant] : [])])];
    if (!read || !(read.bearer || identities.length)) {
      const code = "identity-missing";
      return { code, text: LINKS[code] };
    }
    const earlier = [...issuances].filter(([row, issuance]) => issuance.grants.length && row.sequence < read.sequence);
    // A package may cover many grants. A verdict naming several must prove each of them.
    for (const identity of identities.length ? identities : [undefined]) {
      const matching = earlier.filter(([issued, proof]) =>
        (!read.bearer || issued.accessToken === read.bearer || issued.refreshToken === read.bearer) &&
        (identity === undefined || proof.grants.includes(identity))
      );
      const problems = matching.map(([, proof]) => proof.problem);
      if (problems.includes(undefined)) continue;
      const code = problems.includes("entry-missing") ? "entry-missing" :
        problems[0] ?? (earlier.length ? "grant-mismatch" : "issuance-missing");
      return { code, text: LINKS[code] };
    }
  }
  return;
}

/** Check the grants read by the restart helper, including reads that do not use a resource bearer. */
export function restartGrantProblem(
  before: readonly Evidence[],
  after: readonly Evidence[],
  captures: readonly Evidence[],
  entry: DeployedEntry | undefined,
  productOrigins: readonly string[] = [],
  registeredClients: readonly RegisteredClient[] = []
): { readonly code: string; readonly text: string } | undefined {
  const identityOf = (row: Evidence) => {
    const facts = row.response.status >= 200 && row.response.status < 300 ? captured(row) : undefined;
    return facts?.returnedGrant ?? facts?.requestedGrants ?? facts?.bearer ?? [];
  };
  const first = new Set(before.flatMap(identityOf));
  const second = new Set(after.flatMap(identityOf));
  if (!first.size || !second.size) {
    return { code: "restart-grant-capture-missing", text: "The read-back must capture the grant identity before and after restart." };
  }
  if (first.size !== second.size || [...first].some((id) => !second.has(id))) {
    return { code: "restart-grant-mismatch", text: "The read-back cited a different grant after restart." };
  }
  const reads = [...before, ...after].filter((row) => identityOf(row).length > 0);
  const route = grantUseRefusal(reads, captures.flatMap((row) => captured(row) ?? []), entry, productOrigins, registeredClients);
  return route && { code: `grant-route:${route.code}`, text: route.text };
}
