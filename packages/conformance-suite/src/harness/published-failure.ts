// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One line about a setup failure for the run's published log (the child's stderr, which the executor publishes as
// suite.stderr). It carries only typed fields: which member answered, the status, a code Core registers, or the suite's
// own stop kind. A product's own text, an unregistered code and any suite message (which may quote a product reply) stay out.

import { CaseChannelError } from "./case-channel-client.ts";
import { STARTUP_FAILURE_TEXT, startupFailureCode } from "./startup-failure.ts";
import { CaseStop } from "./case-stop.ts";
import { ProductAnswer, validProductMember } from "./product-answer.ts";
import { OwnerPageRefusal, ownerPageNoticeText } from "./owner-page-notice.ts";

/** A short printable protocol value, not a BLOB, body, or free-text field. */
export function protocolValue(value: unknown): string {
  if (typeof value !== "string") return textClass("a non-text protocol value", value);
  if (value.length <= 128 && !/[^ -~]|["'\\]/u.test(value)) return value;
  return textClass("a protocol value", value);
}

/** Public error codes must be on the closed policy list, not merely shaped like codes. */
export function publishedCode(value: unknown): string {
  return typeof value === "string" && PUBLISHED_ERROR_CODES.has(value)
    ? value
    : "an unregistered code";
}

/** A product reply body: its registered error code when it carries one, else only its class and length. */
export function publishedBody(kind: string, body: unknown): string {
  const error = body !== null && typeof body === "object" && !Array.isArray(body) ? (body as { error?: unknown }).error : undefined;
  return typeof error === "string" ? publishedCode(error) : textClass(kind, body);
}

/** Describe the presence and length of withheld text without inspecting or coercing objects. */
export function textClass(kind: string, value: unknown): string {
  return typeof value === "string" ? `${kind} (${value.length} characters)` : kind;
}

/**
 * A stop the suite wrote itself. `published` holds only suite text, kit-authored names and bounded protocol values, so
 * it may go in a public reason; `message` adds what the page or product showed, for private evidence only.
 */
export class SuiteStepError extends Error {
  readonly published: string;
  constructor(published: string, privateDetail = "") {
    super(`${published}${privateDetail}`);
    this.published = published;
  }
}

/**
 * Error codes Core names (spec-core.md) and the OAuth error codes IANA registers for the flows Core uses. Any other code
 * a product sends is its own text and is not published.
 */
const PUBLISHED_ERROR_CODES: ReadonlySet<string> = new Set([
  // Core
  "access_denied", "authentication_error", "blob_not_found", "cursor_expired", "disclosure_unavailable", "field_not_granted",
  "grant_expired", "grant_invalid", "grant_revoked", "grant_stream_not_allowed", "grant_time_range_exceeded",
  "insufficient_scope", "invalid_authorization_details", "invalid_client", "invalid_cursor", "invalid_expand", "invalid_grant",
  "invalid_request", "invalid_token", "not_found", "permission_error", "rate_limit_exceeded", "server_error",
  "temporarily_unavailable", "unauthorized_client", "unknown_field", "unsupported_grant_type", "unsupported_response_type",
  "unsupported_version",
  // OAuth registry (RFC 6749, 7009, 8628, 8707, 9101, 9126, 9449; OpenID Connect Core)
  "account_selection_required", "authorization_pending", "consent_required", "expired_token", "interaction_required",
  "invalid_dpop_proof", "invalid_request_object", "invalid_request_uri", "invalid_scope", "invalid_target", "login_required",
  "request_not_supported", "slow_down", "unsupported_token_type", "use_dpop_nonce",
]);

/**
 * The published line for a setup step that stopped: the suite's own outcome kind, the adapter member, a numeric status
 * and a registered code only. The typed error itself still reaches the cases that depend on the step, which report it.
 */
export function publishedFailure(error: unknown): string {
  if (error instanceof CaseChannelError) {
    const code = startupFailureCode(error.publicCode);
    if (code !== undefined) return `restart failure: ${STARTUP_FAILURE_TEXT[code]}`;
  }
  if (error instanceof OwnerPageRefusal) return `product-answered:${error.member} ${ownerPageNoticeText(error.notice)}`;
  if (error instanceof ProductAnswer) {
    const member = validProductMember(error.member) ? error.member : "unrecognized";
    const status = Number.isSafeInteger(error.status) ? error.status : 0;
    const code = error.errorCode !== undefined && PUBLISHED_ERROR_CODES.has(error.errorCode) ? ` ${error.errorCode}` : "";
    return `product-answered:${member} HTTP ${status}${code}`;
  }
  if (error instanceof SuiteStepError) return error.published;
  if (error instanceof CaseStop) {
    // The kind and the member the suite named (`control:clients.client`). Reason codes are suite text, held to that shape.
    const kind = /^[a-z-]+(?::[A-Za-z0-9._/-]{1,80}$)?/u.exec(error.outcome.reason.code)?.[0] ?? "stop";
    return `${error.outcome.outcome} ${kind}`;
  }
  return "suite error (detail withheld from the published log)";
}
