// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Request-log readers shared by client cases.

import type {
  CapturedClientSession,
  ClientActionResult,
  ClientRequest,
  ClientSelection,
  ClientUnderTest,
} from "../harness/client-adapter.ts";
import { issuedTokenMatches } from "../harness/client-adapter.ts";
import {
  FIXTURE_AS_PATHS,
  FIXTURE_SELECTION,
  parseAuthorizationDetails,
  requestedDetail,
} from "../harness/client-oauth.ts";
import { captureHeaders } from "../harness/http-evidence-shape.ts";
import type { Evidence } from "../report/result.ts";

const STREAM = "fixture_stream";

export function requestAfter(client: ClientUnderTest, index: number) {
  return client.fixture.requestLog().slice(index);
}

/** Compare request actions privately. Credential values never enter the report. */
export function requestAction(request: ClientRequest) {
  return [
    request.method,
    request.path,
    request.queryString ?? request.query,
    request.headers.authorization,
    request.headers["pdpp-version"],
    request.versionFieldLines,
    request.versionInTrailer,
  ] as const;
}

/** Core §8 binds the cursor to these query members, the selected version, and the grant. */
export function cursorContext(request: ClientRequest) {
  const query = new URLSearchParams(request.queryString ?? request.query);
  const bound = [...query].filter(
    ([name]) =>
      name === "view" ||
      name === "changes_since" ||
      name === "expand[]" ||
      name.startsWith("expand_limit[") ||
      name.startsWith("filter[")
  );
  bound.sort(
    ([left, leftValue], [right, rightValue]) => left.localeCompare(right) || leftValue.localeCompare(rightValue)
  );
  return {
    path: request.path,
    version: request.headers["pdpp-version"],
    fields: query.get("fields")?.split(",").sort(),
    order: query.get("order") ?? "desc",
    bound,
  };
}

/** Refresh may replace the token without changing the immutable grant behind a page cursor. */
export function sameObservedGrant(client: ClientUnderTest, first: ClientRequest, next: ClientRequest) {
  const initial = first.headers.authorization;
  const later = next.headers.authorization;
  if (!(initial && later)) {
    return false;
  }
  if (initial === later) {
    return true;
  }
  const grants = client.fixture.issuedAuthorizations?.() ?? [];
  const firstGrant = grants.find(({ accessToken }) => `Bearer ${accessToken}` === initial)?.grant;
  const laterGrant = grants.find(({ accessToken }) => `Bearer ${accessToken}` === later)?.grant;
  return firstGrant && laterGrant
    ? firstGrant.grant_id === laterGrant.grant_id && firstGrant.source.id === laterGrant.source.id
    : undefined;
}

/** Project only finished fixture exchanges. Never include raw path parameters, tokens or bodies. */
export function observedRecordReads(
  requests: readonly ClientRequest[],
  observation: string
): readonly Evidence[] | undefined {
  if (!requests.length || requests.some(({ responseStatus }) => responseStatus === undefined)) {
    return undefined;
  }
  return requests.flatMap(({ method, path, headers, responseStatus }) =>
    responseStatus === undefined
      ? []
      : [
          {
            // The route shape of the path the client actually requested, and the names of the headers it sent.
            request: { method, url: routeShape(path).shape, headers: captureHeaders(headers) },
            response: { status: responseStatus, headers: {}, body: observation },
          },
        ]
  );
}
/** The fixture saw one token exchange and the client reported its successful status. */
export function completedAuthorizationEvidence(
  client: ClientUnderTest,
  start: number,
  issued: number,
  result: ClientActionResult
): Evidence | undefined {
  const tokenPosts = requestAfter(client, start).filter(
    (request) => request.method === "POST" && request.path === FIXTURE_AS_PATHS.token
  );
  if (
    !result.ok ||
    result.status !== 200 ||
    tokenPosts.length !== 1 ||
    (client.fixture.issuedAuthorizations?.().length ?? 0) !== issued + 1
  ) {
    return undefined;
  }
  return {
    request: { method: "POST", url: FIXTURE_AS_PATHS.token, headers: captureHeaders(tokenPosts[0]?.headers ?? {}) },
    response: { status: result.status, headers: {}, body: "<observed fixture authorization; credential body omitted>" },
  };
}

/**
 * The request's parameters in every form the fixture records them: the query (kept on a POST too),
 * a form-encoded body, or a JSON object body whose members are strings or the structure itself.
 */
export function requestParams(request: ClientRequest): URLSearchParams {
  const params = new URLSearchParams(request.queryString ?? request.query);
  const { body } = request;
  if (typeof body === "string") {
    for (const [name, value] of new URLSearchParams(body)) {
      params.append(name, value);
    }
  } else if (typeof body === "object" && body !== null && !Array.isArray(body)) {
    for (const [name, value] of Object.entries(body)) {
      params.append(name, typeof value === "string" ? value : JSON.stringify(value));
    }
  }
  return params;
}

export function dataAccessDetails(requests: readonly ClientRequest[]) {
  const details: ClientSelection[] = [];
  let complete = true;
  for (const request of requests) {
    const parameters = requestParams(request).getAll("authorization_details");
    if (parameters.length === 0) {
      continue;
    }
    const decoded = parameters.flatMap((raw) => parseAuthorizationDetails(raw) ?? []);
    const expected = decoded.filter(({ type }) => type === FIXTURE_SELECTION.type);
    complete &&= parameters.length === 1 && decoded.length === 1 && expected.length === 1;
    details.push(...expected);
  }
  return { details, complete };
}

/** The selection a case hands `authorize`: the client's own when it can name only its catalog's sources, else the fixture's. */
export function givenSelection(client: ClientUnderTest): ClientSelection {
  return structuredClone(client.selection ?? FIXTURE_SELECTION);
}

export function selectionAttempts(client: ClientUnderTest, start: number) {
  return selectionExchanges(client, start).map(({ detail }) => detail);
}

export function selectionExchanges(client: ClientUnderTest, start: number) {
  const given = givenSelection(client) as { source?: { id?: string }; streams?: { name?: string }[]; type?: unknown };
  const givenStream = given.streams?.[0]?.name ?? STREAM;
  return requestAfter(client, start).flatMap((request) => {
    if (request.path !== FIXTURE_AS_PATHS.authorization && request.path !== FIXTURE_AS_PATHS.par) {
      return [];
    }
    const detail = requestedDetail(requestParams(request));
    const source = detail?.source as { id?: string } | undefined;
    return detail !== undefined &&
      detail.type === given.type &&
      source?.id === given.source?.id &&
      Array.isArray(detail.streams) &&
      detail.streams.some((row) => row?.name === givenStream)
      ? [{ detail, request }]
      : [];
  });
}

/**
 * Whether the client says its action results carry the peer's own status and error code. When it
 * does not (it answers its caller in its own envelope), a duty about what it surfaces cannot be
 * read from the result; the cases judge what it sent to the peer instead.
 */
export const surfacesPeerOutcome = (client: ClientUnderTest): boolean =>
  client.surfacesPeerOutcome === true || typeof client.surfacesPeerOutcome === "object";

/**
 * The status the client's result should carry when the peer answered `peerStatus`: the same status for a client that
 * declares `true`, the declared mapping's answer otherwise, and undefined where the result's status is not determined.
 */
export const surfacedStatus = (client: ClientUnderTest, peerStatus: number): number | undefined => {
  if (client.surfacesPeerOutcome === true) {
    return peerStatus;
  }
  return typeof client.surfacesPeerOutcome === "object" ? client.surfacesPeerOutcome.status(peerStatus) : undefined;
};

/** The named missing input for a duty that concerns what the client surfaces to its caller. */
export const surfacedHandlingInput = (condition: string): string =>
  `The client's surfaced handling of ${condition}: its action results are its own envelope, not the peer's status, so the surfaced outcome cannot be read (declare surfacesPeerOutcome to have it judged)`;

/**
 * Observed evidence from every exchange the capture harness recorded while a
 * client case ran, in one place instead of per-case recording.
 *
 * Each item names only what the peer observed: the request method and route
 * shape, the response status, which allowlisted query parameters and headers
 * were present, and equalities computed inside the harness (a forwarded
 * cursor equals the one an earlier page issued; a bearer was or was not
 * reused after a 401). Route segments, parameter values, header values other
 * than the exact 0.1 identifier, server-controlled text and credentials are
 * never copied. The last exchange of each session also states the session's
 * route counts, so a decision resting on an absence (no disclosure request,
 * no retrieval) names that absence. An exchange the peer did not finish is
 * not evidence and is omitted; a case with no completed exchange gets none.
 */

const KNOWN_ROUTES = new Set([
  "/.well-known/oauth-authorization-server",
  "/.well-known/oauth-protected-resource",
  "/authorize",
  "/callback",
  "/grant-lifecycle",
  "/par",
  "/revoke",
  "/token",
]);
const RECORDS_ROUTE = /\/streams\/[^/]+\/records$/u;
const RECORD_ROUTE = /\/streams\/[^/]+\/records\/[^/]+$/u;
const STREAMS_ROUTE = /\/streams$/u;
const BLOBS_ROUTE = /\/blobs\/[^/]+$/u;
const LIFECYCLE_ROUTE = /^\/lifecycle\/[^/]+$/u;
const METHODS = new Set(["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]);
const NAMED_PARAMETERS = ["changes_since", "cursor", "instance_id"] as const;

type RouteKind = "authorization" | "lifecycle" | "metadata" | "other" | "records" | "token";

function routeShape(path: string): { readonly kind: RouteKind; readonly shape: string } {
  if (RECORDS_ROUTE.test(path)) {
    return { kind: "records", shape: "/(query-base)/streams/(stream)/records" };
  }
  if (RECORD_ROUTE.test(path)) {
    return { kind: "records", shape: "/(query-base)/streams/(stream)/records/(record)" };
  }
  if (STREAMS_ROUTE.test(path)) {
    return { kind: "records", shape: "/(query-base)/streams" };
  }
  if (BLOBS_ROUTE.test(path)) {
    return { kind: "records", shape: "/(query-base)/blobs/(blob)" };
  }
  if (LIFECYCLE_ROUTE.test(path)) {
    return { kind: "lifecycle", shape: "/lifecycle/(grant)" };
  }
  if (!KNOWN_ROUTES.has(path)) {
    return { kind: "other", shape: "/(other captured route)" };
  }
  if (path.startsWith("/.well-known/")) {
    return { kind: "metadata", shape: path };
  }
  if (path === "/token" || path === "/revoke") {
    return { kind: "token", shape: path };
  }
  if (path === "/grant-lifecycle") {
    return { kind: "lifecycle", shape: path };
  }
  return { kind: "authorization", shape: path };
}

function versionFact(label: string, value: string | undefined): string {
  if (value === undefined) {
    return `${label} absent`;
  }
  return value === "0.1" ? `${label} exactly 0.1` : `${label} present with another value (value omitted)`;
}

const RESPONSE_VERSION_FACTS: Record<NonNullable<ClientRequest["responseVersion"]>, string> = {
  "0.1": "response PDPP-Version exactly 0.1",
  absent: "response PDPP-Version absent",
  other: "response PDPP-Version present with another value (value omitted)",
  repeated: "response PDPP-Version repeated",
};

/** Equality facts for one continuation token, computed without copying its value. */
function tokenFacts(
  earlier: readonly ClientRequest[],
  parameter: "cursor" | "changes_since",
  value: string
): readonly string[] {
  const issuedKind = parameter === "cursor" ? "cursor" : "changesSince";
  const issuedName = parameter === "cursor" ? "next_cursor" : "next_changes_since";
  const other = parameter === "cursor" ? "changes_since" : "cursor";
  const facts = [
    issuedTokenMatches(earlier, issuedKind, value)
      ? `the ${parameter} value equals a ${issuedName} an earlier page in this session issued`
      : `the ${parameter} value matches no ${issuedName} an earlier page in this session issued`,
  ];
  if (earlier.some(({ query }) => query[other] === value)) {
    facts.push(`the ${parameter} value also appeared as an earlier ${other} value in this session`);
  }
  return facts;
}

function exchangeFacts(request: ClientRequest, earlier: readonly ClientRequest[], kind: RouteKind): readonly string[] {
  const facts: string[] = [];
  const named = NAMED_PARAMETERS.filter((name) => Object.hasOwn(request.query, name));
  if (named.length) {
    facts.push(`query carried ${named.join(" and ")} (values omitted)`);
  }
  const parameters = new Map(Object.entries(request.query));
  const cursor = parameters.get("cursor");
  if (cursor !== undefined) {
    facts.push(...tokenFacts(earlier, "cursor", cursor));
  }
  const changesSince = parameters.get("changes_since");
  if (changesSince !== undefined && changesSince !== "beginning") {
    facts.push(...tokenFacts(earlier, "changes_since", changesSince));
  }
  if (kind === "records") {
    facts.push(versionFact("request PDPP-Version", request.headers["pdpp-version"]));
    facts.push(
      Object.hasOwn(request.headers, "authorization")
        ? "a bearer credential was presented (value omitted)"
        : "no bearer credential presented"
    );
  }
  if (request.responseVersion !== undefined) {
    facts.push(RESPONSE_VERSION_FACTS[request.responseVersion]);
  }
  return facts;
}

function sessionSummary(requests: readonly ClientRequest[]): string {
  const counts: Record<RouteKind, number> = {
    authorization: 0,
    lifecycle: 0,
    metadata: 0,
    other: 0,
    records: 0,
    token: 0,
  };
  for (const { path } of requests) {
    counts[routeShape(path).kind] += 1;
  }
  const parts = [
    `session capture: ${requests.length} completed exchange(s)`,
    `${counts.records} records-route`,
    `${counts.token} token-route`,
    `${counts.authorization} authorization-route`,
    `${counts.metadata} metadata-route`,
    `${counts.lifecycle} lifecycle-route`,
    `${counts.other} other-route`,
  ];
  const rejected = new Set(
    requests
      .filter(
        ({ path, responseStatus, headers }) =>
          routeShape(path).kind === "records" && responseStatus === 401 && headers.authorization !== undefined
      )
      .map(({ headers }) => headers.authorization)
  );
  if (rejected.size) {
    const firstRejection = requests.findIndex(
      ({ path, responseStatus }) => routeShape(path).kind === "records" && responseStatus === 401
    );
    const reused = requests
      .slice(firstRejection + 1)
      .filter(
        ({ path, headers }) =>
          routeShape(path).kind === "records" &&
          headers.authorization !== undefined &&
          rejected.has(headers.authorization)
      ).length;
    parts.push(`later records requests reusing a bearer rejected with HTTP 401 in this session: ${reused}`);
  }
  return parts.join("; ");
}

export function capturedExchangeEvidence(sessions: readonly CapturedClientSession[]): readonly Evidence[] {
  const evidence: Evidence[] = [];
  for (const session of sessions) {
    const completed = session.requests().filter(({ responseStatus }) => responseStatus !== undefined);
    completed.forEach((request, index) => {
      const { kind, shape } = routeShape(request.path);
      const method = METHODS.has(request.method) ? request.method : "(other method)";
      const facts: string[] = [...exchangeFacts(request, completed.slice(0, index), kind)];
      if (index === completed.length - 1) {
        facts.push(sessionSummary(completed));
      }
      evidence.push({
        request: { method, url: shape, headers: captureHeaders(request.headers) },
        response: {
          status: request.responseStatus ?? 0,
          headers: {},
          body: `Captured peer exchange ${index + 1} of ${completed.length} in this session: ${method} ${shape} returned HTTP ${request.responseStatus}.${facts.length ? ` Observed: ${facts.join("; ")}.` : ""}`,
        },
      });
    });
  }
  return evidence;
}
