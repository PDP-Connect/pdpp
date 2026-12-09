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

const ERROR_CODE = /^[a-z_]+$/u;

/** An OAuth error code as the protocol spells it: lower case words joined by underscores. */
export function isErrorCode(code: string): boolean {
  return ERROR_CODE.test(code);
}

export function classifyPublicRefusalAnswer(answer: PublicRefusalAnswer): PublicRefusalDecision {
  switch (answer.kind) {
    case "issued":
      return { kind: "accepted", detail: `the terminal answer issued a correlated ${answer.artifact}` };
    case "terminal-error":
      return answer.code === "invalid_authorization_details"
        ? { kind: "refused" }
        : { kind: "wrong-refusal", detail: `the terminal answer was ${answer.code}` };
    default:
      return { kind: "unanswered", detail: answer.detail };
  }
}
