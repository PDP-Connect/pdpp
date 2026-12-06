// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { decodeWireDecision } from "../harness/verdict-policy.ts";

const refusedErrors = new Set(["access_denied", "invalid_request", "invalid_scope", "invalid_authorization_details"]);

export async function restoredRouteDecision(response: Response) {
  const parsed: unknown = await response.json().catch(() => undefined);
  const body =
    parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Readonly<Record<string, unknown>>)
      : {};
  return decodeWireDecision(
    { body, status: response.status },
    {
      accepted: ({ status }) =>
        status === 201 &&
        typeof body.request_uri === "string" &&
        body.request_uri.length > 0 &&
        typeof body.expires_in === "number" &&
        Number.isFinite(body.expires_in) &&
        body.expires_in > 0
          ? true
          : undefined,
      refused: ({ status }) =>
        status >= 400 &&
        status < 500 &&
        !response.headers.has("location") &&
        ["access_token", "refresh_token", "code", "authorization_details", "grant_id"].every((key) => !(key in body)) &&
        typeof body.error === "string" &&
        refusedErrors.has(body.error)
          ? body.error
          : undefined,
    },
    "A decoded authorization-route refusal under unsupported persisted state"
  );
}
