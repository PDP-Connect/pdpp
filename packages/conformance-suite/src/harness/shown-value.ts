// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { handleFingerprint } from "./http-evidence-shape.ts";

// A failure detail names the value that decided it, so a reviewer need not rerun the case. Only plain
// protocol-looking text is shown: a credential-shaped string, or anything long, is named by its type.
const PLAIN_TEXT = /^[\w .:@/+=,%"[\]\\-]{1,96}$/u;
const TOKEN_SHAPE = /(?:^eyJ|[A-Za-z0-9+/_-]{40,}|bearer\s)/iu;

/** One value as short text for a failure detail. Never a secret-shaped or long string. */
export function shownValue(value: unknown): string {
  if (value === undefined) {
    return "absent";
  }
  if (typeof value === "string") {
    return PLAIN_TEXT.test(value) && !TOKEN_SHAPE.test(value)
      ? JSON.stringify(value)
      : (handleFingerprint(value) ?? "<string not shown>");
  }
  if (typeof value === "number" || typeof value === "boolean" || value === null) {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value.length <= 8 ? `[${value.map(shownValue).join(", ")}]` : `<array of ${value.length}>`;
  }
  return "<object>";
}

/** The names of the checks that did not hold, in the order the checks are listed. */
export function failedChecks(checks: Readonly<Record<string, boolean>>): string[] {
  return Object.entries(checks)
    .filter(([, holds]) => !holds)
    .map(([name]) => name);
}

/** A failure text that names each condition that was not met. */
export function withUnmet(failure: string, names: readonly string[]): string {
  return names.length > 0 ? `${failure} Not met: ${names.join("; ")}.` : failure;
}

/** The text an owner was shown, trimmed and bounded, with any long credential-shaped run removed. */
export function shownReviewText(text: string | undefined, limit = 400): string {
  if (text === undefined || text.trim() === "") {
    return "absent";
  }
  const plain = text
    .replaceAll(/\s+/gu, " ")
    .trim()
    .replaceAll(/[A-Za-z0-9+/_-]{32,}/gu, "[redacted]");
  return JSON.stringify(plain.length > limit ? `${plain.slice(0, limit)}...` : plain);
}

/** A small JSON value as bounded text: each string is shown only if it is plain protocol-looking text. */
export function shownJson(value: unknown, limit = 320): string {
  if (value === undefined) {
    return "absent";
  }
  const text = JSON.stringify(value, (_key, member: unknown) =>
    typeof member === "string" && !(PLAIN_TEXT.test(member) && !TOKEN_SHAPE.test(member))
      ? (handleFingerprint(member) ?? "<string not shown>")
      : member
  );
  return text.length > limit ? `${text.slice(0, limit)}...` : text;
}
