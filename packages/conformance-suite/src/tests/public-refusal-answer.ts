// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** Delivery is a binding property, separate from what the observed answer actually decided. */
export type PublicAnswerForm =
  | { readonly kind: "wrong"; readonly detail: string }
  | { readonly kind: "unverified"; readonly detail: string };

/** Evidence already observed for a public-invalid request; this does not drive the request. */
export type PublicRefusalAnswer = (
  | { readonly kind: "issued"; readonly artifact: "authorization code" | "grant" | "token" }
  | { readonly kind: "terminal-error"; readonly code: string }
  | { readonly kind: "pending"; readonly detail: string }
) & { readonly form?: PublicAnswerForm };

export type PublicRefusalDecision =
  | { readonly kind: "accepted"; readonly detail: string }
  | { readonly kind: "refused" }
  | { readonly kind: "wrong-refusal"; readonly detail: string }
  | { readonly kind: "unanswered"; readonly detail: string };

/** RFC 6749 Appendix A.7 (NQSCHAR), also stated in §§4.1.2.1 and 5.2. */
const NON_ERROR_CHARACTER = /[^\u0020-\u0021\u0023-\u005b\u005d-\u007e]/u;
/** Only fixed protocol words may be repeated as evidence. A legal error value may be target-authored prose. */
const REPORTABLE_ERRORS: ReadonlySet<string> = new Set([
  // OpenID Connect Core §3.1.2.6: the owner-interaction errors of the authorization endpoint.
  "account_selection_required",
  "consent_required",
  "interaction_required",
  "login_required",
  "access_denied",
  "invalid_authorization_details",
  "invalid_client",
  "invalid_grant",
  "invalid_request",
  "invalid_request_object",
  "invalid_request_uri",
  "invalid_scope",
  "request_not_supported",
  "request_uri_not_supported",
  "server_error",
  "temporarily_unavailable",
  "unauthorized_client",
  "unsupported_grant_type",
  "unsupported_response_type",
]);

/**
 * RFC 6749 §4.1.2.1 defines these as the redirect form of HTTP 503 and 500. They describe the server's state, not the
 * request, so an answer that carries one neither accepts nor refuses it.
 */
const TEMPORARY_ERRORS: ReadonlySet<string> = new Set(["server_error", "temporarily_unavailable"]);

export function isTemporaryError(code: string): boolean {
  return TEMPORARY_ERRORS.has(code);
}

export function isReportableErrorCode(code: unknown): code is string {
  return typeof code === "string" && REPORTABLE_ERRORS.has(code);
}

/** A control may admit the request, but only an observed pending review can support a refusal Pass. */
export interface PublicRefusalControl {
  readonly entry: string;
  readonly observation: string;
  readonly pendingOwnerReview: boolean;
}

export function missingPendingPublicRefusalControl(
  entry: string,
  controls: readonly PublicRefusalControl[]
): string | undefined {
  const matching = controls.filter((control) => control.entry === entry);
  if (matching.some((control) => control.pendingOwnerReview)) {
    return;
  }
  const observations = [...new Set(matching.map(({ observation }) => observation))];
  return observations.length ? `${entry} (${observations.join("; ")})` : entry;
}

export function isErrorCode(code: string): boolean {
  return code.length > 0 && !NON_ERROR_CHARACTER.test(code);
}

/** A valid JSON object can repeat a member that JSON.parse keeps only once. Inspect names, never values. */
const JSON_TOKENS = /"(?:[^"\\]|\\.)*"|[{}[\]]/gsu;
const MEMBER_SEPARATOR = /^\s*:/u;

export function hasRepeatedErrorMember(json: string): boolean {
  let depth = 0;
  let seen = false;
  for (const token of json.matchAll(JSON_TOKENS)) {
    const [part] = token;
    if (part === "{" || part === "[") {
      depth += 1;
    } else if (part === "}" || part === "]") {
      depth -= 1;
    } else if (
      depth === 1 &&
      MEMBER_SEPARATOR.test(json.slice((token.index ?? 0) + part.length)) &&
      JSON.parse(part) === "error"
    ) {
      if (seen) {
        return true;
      }
      seen = true;
    }
  }
  return false;
}

export function classifyPublicRefusalAnswer(answer: PublicRefusalAnswer): PublicRefusalDecision {
  switch (answer.kind) {
    case "issued":
      return { kind: "accepted", detail: `the terminal answer issued a correlated ${answer.artifact}` };
    case "terminal-error":
      if (isTemporaryError(answer.code)) {
        return {
          kind: "unanswered",
          detail: `the answer was ${answer.code}, a temporary condition that decides nothing (RFC 6749 §4.1.2.1)`,
        };
      }
      return answer.code === "invalid_authorization_details"
        ? { kind: "refused" }
        : {
            kind: "wrong-refusal",
            detail: `the terminal answer was ${isReportableErrorCode(answer.code) ? answer.code : "another OAuth error"}`,
          };
    default:
      return { kind: "unanswered", detail: answer.detail };
  }
}
