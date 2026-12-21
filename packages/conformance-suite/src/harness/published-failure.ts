// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One line about a setup failure for the run's published log (the child's stderr, which the executor publishes as
// suite.stderr). It carries only typed fields: which member answered, the status, a code Core registers, or the suite's
// own stop kind. A product's own text, an unregistered code and any suite message (which may quote a product reply) stay out.

import { CaseStop } from "./case-stop.ts";
import { ProductAnswer, validProductMember } from "./product-answer.ts";

/** Registered OAuth and PDPP error codes Core names. Any other code a product sends is its own text and is not published. */
const PUBLISHED_ERROR_CODES: ReadonlySet<string> = new Set([
  "access_denied", "grant_expired", "grant_invalid", "grant_revoked", "grant_stream_not_allowed", "grant_time_range_exceeded",
  "insufficient_scope", "invalid_authorization_details", "invalid_client", "invalid_cursor", "invalid_expand", "invalid_grant",
  "invalid_request", "invalid_token", "not_found", "rate_limit_exceeded", "server_error", "temporarily_unavailable",
  "unauthorized_client", "unknown_field", "unsupported_grant_type", "unsupported_response_type", "unsupported_version",
]);

/**
 * The published line for a setup step that stopped: the suite's own outcome kind, the adapter member, a numeric status
 * and a registered code only. The typed error itself still reaches the cases that depend on the step, which report it.
 */
export function publishedFailure(error: unknown): string {
  if (error instanceof ProductAnswer) {
    const member = validProductMember(error.member) ? error.member : "unrecognized";
    const status = Number.isSafeInteger(error.status) ? error.status : 0;
    const code = error.errorCode !== undefined && PUBLISHED_ERROR_CODES.has(error.errorCode) ? ` ${error.errorCode}` : "";
    return `product-answered:${member} HTTP ${status}${code}`;
  }
  if (error instanceof CaseStop) {
    const kind = /^[a-z-]+/u.exec(error.outcome.reason.code)?.[0] ?? "stop";
    return `${error.outcome.outcome} ${kind}`;
  }
  return "suite error (detail withheld from the published log)";
}
