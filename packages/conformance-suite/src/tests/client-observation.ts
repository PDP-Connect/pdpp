// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Request-log readers shared by client cases.

import type { ClientUnderTest } from "../harness/client-adapter.ts";
import { FIXTURE_SELECTION, requestedDetail } from "../harness/client-oauth.ts";

const STREAM = "fixture_stream";

export function requestAfter(client: ClientUnderTest, index: number) {
  return client.fixture.requestLog().slice(index);
}

export function selectionAttempts(client: ClientUnderTest, start: number) {
  return requestAfter(client, start).flatMap((request) => {
    if (request.path !== "/authorize" && request.path !== "/par") {
      return [];
    }
    const params =
      request.method === "GET"
        ? new URLSearchParams(request.queryString ?? request.query)
        : new URLSearchParams(typeof request.body === "string" ? request.body : "");
    const detail = requestedDetail(params);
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
