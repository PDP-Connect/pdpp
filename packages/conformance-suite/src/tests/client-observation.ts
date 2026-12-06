// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Request-log readers shared by client cases.

import type { ClientActionResult, ClientRequest, ClientUnderTest } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION, requestedDetail } from "../harness/client-oauth.ts";
import type { Evidence } from "../report/result.ts";

const STREAM = "fixture_stream";

export function requestAfter(client: ClientUnderTest, index: number) {
  return client.fixture.requestLog().slice(index);
}

/** Project only finished fixture exchanges. Never include raw path parameters, tokens or bodies. */
export function observedRecordReads(
  requests: readonly ClientRequest[],
  observation: string
): readonly Evidence[] | undefined {
  if (!requests.length || requests.some(({ responseStatus }) => responseStatus === undefined)) {
    return undefined;
  }
  return requests.flatMap(({ method, responseStatus }) =>
    responseStatus === undefined
      ? []
      : [
          {
            request: { method, url: "/v1/streams/(fixture)/records", headers: {} },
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
    request: { method: "POST", url: FIXTURE_AS_PATHS.token, headers: {} },
    response: { status: result.status, headers: {}, body: "<observed fixture authorization; credential body omitted>" },
  };
}

/**
 * The request's parameters in every form the fixture records them: the query (kept on a POST too),
 * a form-encoded body, or a JSON object body whose members are strings or the structure itself.
 */
function requestParams(request: ClientRequest): URLSearchParams {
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

export function selectionAttempts(client: ClientUnderTest, start: number) {
  return requestAfter(client, start).flatMap((request) => {
    if (request.path !== FIXTURE_AS_PATHS.authorization && request.path !== FIXTURE_AS_PATHS.par) {
      return [];
    }
    const detail = requestedDetail(requestParams(request));
    const source = detail?.source as { id?: string } | undefined;
    return detail?.type === FIXTURE_SELECTION.type &&
      source?.id === FIXTURE_SELECTION.source.id &&
      Array.isArray(detail.streams) &&
      detail.streams.some((row) => row?.name === STREAM)
      ? [detail]
      : [];
  });
}

/**
 * Whether the client says its action results carry the peer's own status and error code. When it
 * does not (it answers its caller in its own envelope), a duty about what it surfaces cannot be
 * read from the result; the cases judge what it sent to the peer instead.
 */
export const surfacesPeerOutcome = (client: ClientUnderTest): boolean => client.surfacesPeerOutcome === true;

/** The named missing input for a duty that concerns what the client surfaces to its caller. */
export const surfacedHandlingInput = (condition: string): string =>
  `The client's surfaced handling of ${condition}: its action results are its own envelope, not the peer's status, so the surfaced outcome cannot be read (declare surfacesPeerOutcome to have it judged)`;
