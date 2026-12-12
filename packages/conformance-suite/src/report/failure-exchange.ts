// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { redactCredentials } from "../harness/adapter.ts";
import { isEvidenceQueryName, isEvidenceRouteSegment, REDACTED_TARGET_ORIGIN } from "../harness/evidence-routes.ts";
import { captureBodyShape, captureHeaders } from "../harness/http-evidence-shape.ts";
import type { AssertionResult, Evidence } from "./result.ts";
import { EVIDENCE_BODY_LIMIT } from "./result.ts";

const MASK = "<redacted>";
const MASKED_SEGMENT = encodeURIComponent(MASK);
const METHODS = new Set(["CONNECT", "DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT", "TRACE"]);
const HEADERS = new Set([
  "accept",
  "authorization",
  "content-type",
  "cookie",
  "dpop",
  "link",
  "location",
  "pdpp-version",
  "proxy-authorization",
  "retry-after",
  "set-cookie",
  "www-authenticate",
  "x-api-key",
]);

// Re-project URL structure rather than processing only recognizable credentials:
// the origin, path values, query values and fragment can hold arbitrary data.
function privateUrl(input: string): string | undefined {
  const url = URL.parse(
    input.startsWith(REDACTED_TARGET_ORIGIN)
      ? `https://evidence.invalid${input.slice(REDACTED_TARGET_ORIGIN.length)}`
      : input
  );
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
    return;
  }
  const path = url.pathname
    .split("/")
    .map((segment) => (!segment || isEvidenceRouteSegment(segment) ? segment : MASKED_SEGMENT))
    .join("/");
  const query = new URLSearchParams(
    [...url.searchParams.keys()].map((key) => [isEvidenceQueryName(key) ? key : MASK, MASK])
  );
  return REDACTED_TARGET_ORIGIN + path + (query.size > 0 ? `?${query}` : "");
}

function privateHeaders(headers: Readonly<Record<string, string>>): Record<string, string> {
  return captureHeaders(
    Object.fromEntries(
      Object.entries(headers).flatMap(([key, value]) => {
        const name = key.toLowerCase();
        return HEADERS.has(name) && typeof value === "string" ? [[name, value]] : [];
      })
    )
  );
}

// Re-expand only the fixed shape placeholders before recapture. That keeps
// an already-sanitized capture stable when a later run carries it forward.
function capturedShapeInput(value: unknown): unknown {
  if (value === "<number>") {
    return 0;
  }
  if (Array.isArray(value)) {
    return value.map(capturedShapeInput);
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, member]) =>
      key === "<fields>" && Array.isArray(member)
        ? member.map((item, index) => [`<prior field ${index}>`, capturedShapeInput(item)])
        : [[key, capturedShapeInput(member)]]
    )
  );
}

function privateBody(body: string): string {
  if (body === "" || body === "<not-captured>" || body === "<non-json>" || body === '"<truncated>"') {
    return body;
  }
  if (body.length > EVIDENCE_BODY_LIMIT) {
    return '"<truncated>"';
  }
  try {
    return captureBodyShape(capturedShapeInput(JSON.parse(redactCredentials(body))), true);
  } catch {
    return "<non-json>";
  }
}

/** Keep a private, value-minimized shape for exchanges that already exist. Never perform a request here. */
export function redactFailureExchanges(exchanges: readonly Evidence[] | undefined): readonly Evidence[] | undefined {
  if (!Array.isArray(exchanges)) {
    return;
  }
  const projected = exchanges.flatMap((exchange: Evidence) => {
    if (
      !exchange ||
      typeof exchange.request?.method !== "string" ||
      typeof exchange.request.url !== "string" ||
      !exchange.request.headers ||
      !Number.isInteger(exchange.response?.status) ||
      exchange.response.status < 100 ||
      exchange.response.status > 599 ||
      !exchange.response.headers ||
      typeof exchange.response.body !== "string"
    ) {
      return [];
    }
    const url = privateUrl(exchange.request.url);
    if (!url) {
      return [];
    }
    const method = exchange.request.method.toUpperCase();
    return [
      {
        ...(exchange.appended && { appended: true as const }),
        ...(exchange.wire && { wire: exchange.wire }),
        request: {
          method: METHODS.has(method) ? method : MASK,
          url,
          headers: privateHeaders(exchange.request.headers),
        },
        response: {
          status: exchange.response.status,
          headers: privateHeaders(exchange.response.headers),
          body: privateBody(exchange.response.body),
        },
      },
    ];
  });
  return projected.length > 0 ? projected : undefined;
}

/** Remove the private field even when an unchecked runtime input put it on a non-Fail variant. */
export function withoutFailureExchanges<T extends AssertionResult>(assertion: T): T {
  const projected = { ...assertion };
  Reflect.deleteProperty(projected, "exchanges");
  return projected;
}

/** An assertion as an assessment view shows it: without the private exchanges and without a thrown exception. */
export function outwardAssertion<T extends AssertionResult>(assertion: T): T {
  const projected = withoutFailureExchanges(assertion);
  Reflect.deleteProperty(projected, "thrown");
  return projected;
}

export function privateFailureAssertion(assertion: AssertionResult): AssertionResult {
  if (
    assertion.outcome !== "fail" &&
    assertion.outcome !== "pass" &&
    assertion.outcome !== "not-run" &&
    assertion.outcome !== "not-applicable"
  ) {
    return withoutFailureExchanges(assertion);
  }
  const exchanges = redactFailureExchanges(assertion.exchanges);
  return { ...withoutFailureExchanges(assertion), ...(exchanges && { exchanges }) };
}
