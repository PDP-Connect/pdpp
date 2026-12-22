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
export function screenLanguage(html: string | undefined): string | undefined {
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
  // A page may name its language more or less exactly than the list does ("pt" for "pt-BR"); neither is another language.
  const matches = (tag: string) => tag === preference || tag.startsWith(`${preference}-`) || preference.startsWith(`${tag}-`);
  const visibleTextLanguage = languageTag(review.displayedAccessMode.language);
  const variantContrast = [...supported].filter((tag) => tag.split("-")[0] === preference.split("-")[0] && tag.includes("-")).length > 1;
  // A base-only label cannot decide which of two separately advertised regional versions was shown.
  if (variantContrast && preference.includes("-") && preference.startsWith(`${rendered}-`) &&
      (visibleTextLanguage === undefined || preference.startsWith(`${visibleTextLanguage}-`))) return "unobserved";
  return matches(rendered) && (visibleTextLanguage === undefined || matches(visibleTextLanguage))
    ? "matched"
    : "different";
}

const primaryLanguage = (tag: unknown): string | undefined => languageTag(tag)?.split("-")[0];
const distinctLanguages = (offered: readonly string[]) => new Set(offered.flatMap((tag) => languageTag(tag) ?? []));

type RenderedPage = Pick<AuthorizationReview, "renderedHtml">;

/**
 * An advertised language whose use can only come from the request: one other than the language the server fell back to for a
 * request it could not meet. A server that advertises one language has only that one to choose, so it is asked for that one.
 */
export function localeThatShowsTheList(offered: readonly string[], fallback: RenderedPage | undefined): string | undefined {
  const shown = screenLanguage(fallback?.renderedHtml);
  if (distinctLanguages(offered).size === 1) return offered.find((tag) => languageTag(tag) !== undefined);
  if (shown === undefined) return undefined;
  const differentPrimary = offered.find((tag) => primaryLanguage(tag) !== undefined && primaryLanguage(tag) !== primaryLanguage(shown));
  return differentPrimary ?? offered.find((tag) => languageTag(tag) !== undefined && languageTag(tag) !== shown);
}

/** Whether a matched page is evidence of the list: it differs from the fallback page, or the server has one language to choose. */
export function showsTheList(
  offered: readonly string[],
  pages: readonly RenderedPage[],
  observations: readonly UiLocaleObservation[],
  fallbackAt: number
): boolean {
  if (distinctLanguages(offered).size === 1) return true;
  const shown = screenLanguage(pages[fallbackAt]?.renderedHtml);
  return (
    shown !== undefined &&
    pages.some((page, index) => observations[index] === "matched" && screenLanguage(page.renderedHtml) !== shown)
  );
}

/**
 * Core 1083: an AS SHOULD use the request's `ui_locales` priority list to choose the language of its own consent-surface
 * text. An AS that publishes no `ui_locales_supported` and renders the review in English for a request whose whole list is
 * non-English has not used the list. That is a SHOULD departure, not a rejection (Core 1073), so the caller reports it as
 * a departure and never as a pass.
 */
export function observeEnglishOnlyConsent(
  review: Pick<AuthorizationReview, "displayedAccessMode" | "renderedHtml">,
  requested: readonly string[],
  advertised: unknown
): boolean {
  if (Array.isArray(advertised) && advertised.length > 0) {
    return false;
  }
  const rendered = screenLanguage(review.renderedHtml);
  const english = (tag: string | undefined) => tag === "en" || tag?.startsWith("en-") === true;
  return (
    english(rendered) &&
    requested.length > 0 &&
    requested.every((tag) => !english(languageTag(tag)))
  );
}
