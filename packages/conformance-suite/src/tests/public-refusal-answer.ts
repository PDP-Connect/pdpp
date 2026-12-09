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

export function classifyPublicRefusalAnswer(answer: PublicRefusalAnswer): PublicRefusalDecision {
  switch (answer.kind) {
    case "issued":
      return { kind: "accepted", detail: `the terminal answer issued a correlated ${answer.artifact}` };
    case "terminal-error":
      return answer.code === "invalid_authorization_details"
        ? { kind: "refused" }
        : { kind: "wrong-refusal", detail: `the terminal answer was ${answer.code}` };
    case "pending":
      return { kind: "unanswered", detail: answer.detail };
  }
}
