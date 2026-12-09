// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AuthorizationReview } from "../harness/families/authorization.ts";

type UiLocaleObservation = "matched" | "different" | "fallback" | "unobserved";

const ROOT = /^\s*(?:<!doctype\s+html\s*>\s*)?<(?:html|main)(?=[\s>])(?<attributes>(?:"[^"]*"|'[^']*'|[^"'<>])*)>/iu;
const ATTRIBUTE =
  /(?<name>[^\s"'<>/=]+)(?:\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<unquoted>[^\s"'=<>`]+)))?/gu;

function languageTag(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return;
  }
  try {
    return new Intl.Locale(value).toString().toLowerCase();
  } catch {
    return undefined;
  }
}

/** Read the language on the captured document, or the root of a captured consent fragment. */
function screenLanguage(html: string | undefined): string | undefined {
  const attributes = html === undefined ? undefined : ROOT.exec(html)?.groups?.attributes;
  if (attributes !== undefined) {
    for (const { groups } of attributes.matchAll(ATTRIBUTE)) {
      if (groups?.name?.toLowerCase() === "lang") {
        return languageTag(groups.double ?? groups.single ?? groups.unquoted);
      }
    }
  }
  return undefined;
}

function lookup(preferences: readonly string[], supported: ReadonlySet<string>): string | undefined {
  for (const preference of preferences) {
    const parts = languageTag(preference)?.split("-") ?? [];
    while (parts.length > 0) {
      const candidate = parts.join("-");
      if (supported.has(candidate)) {
        return candidate;
      }
      parts.pop();
      if (parts.at(-1)?.length === 1) {
        parts.pop();
      }
    }
  }
  return undefined;
}

export function observeConsentUiLocale(
  review: Pick<AuthorizationReview, "displayedAccessMode" | "renderedHtml">,
  requested: readonly string[],
  advertised: unknown
): UiLocaleObservation {
  if (!Array.isArray(advertised) || advertised.length === 0 || !review.displayedAccessMode?.mode) {
    return "unobserved";
  }
  const supported = new Set(advertised.flatMap((locale: unknown) => languageTag(locale) ?? []));
  const rendered = screenLanguage(review.renderedHtml);
  if (!rendered || advertised.some((locale: unknown) => languageTag(locale) === undefined)) {
    return "unobserved";
  }
  const preference = lookup(requested, supported);
  if (preference === undefined) {
    // Core forbids rejecting an unsupported request. It does not mandate a language for the AS
    // chrome in this branch; the declaration's default_language belongs to its language maps.
    return "fallback";
  }
  const matches = (tag: string) => tag === preference || tag.startsWith(`${preference}-`);
  const visibleTextLanguage = languageTag(review.displayedAccessMode.language);
  return matches(rendered) && (visibleTextLanguage === undefined || matches(visibleTextLanguage))
    ? "matched"
    : "different";
}
