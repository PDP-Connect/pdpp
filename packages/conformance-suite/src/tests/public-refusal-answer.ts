// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** Evidence already observed for a public-invalid request; this does not drive the request. */
export type PublicRefusalAnswer =
  | { readonly kind: "issued"; readonly artifact: "authorization code" | "grant" | "token" }
  | { readonly kind: "terminal-error"; readonly code: string }
  | { readonly kind: "pending"; readonly detail: string };

export type PublicRefusalDecision =
  | { readonly kind: "accepted"; readonly detail: string }
  | { readonly kind: "refused" }
  | { readonly kind: "wrong-refusal"; readonly detail: string }
  | { readonly kind: "unanswered"; readonly detail: string };

const ERROR_CODE = /^[a-z_]+$/u;

/**
 * RFC 6749 §4.1.2.1 defines these as the redirect form of HTTP 503 and 500. They describe the server's state, not the
 * request, so an answer that carries one neither accepts nor refuses it.
 */
const TEMPORARY_ERRORS: ReadonlySet<string> = new Set(["server_error", "temporarily_unavailable"]);

export function isTemporaryError(code: string): boolean {
  return TEMPORARY_ERRORS.has(code);
}

/** An OAuth error code as the protocol spells it: lower case words joined by underscores. */
export function isErrorCode(code: string): boolean {
  return ERROR_CODE.test(code);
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
        : { kind: "wrong-refusal", detail: `the terminal answer was ${answer.code}` };
    default:
      return { kind: "unanswered", detail: answer.detail };
  }
}
