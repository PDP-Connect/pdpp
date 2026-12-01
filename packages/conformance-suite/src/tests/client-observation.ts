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
