// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { DeclarationLabel } from "../harness/selection-fixture.ts";

/** The declaration's `display.name` and `display.default_language`, as the source published them. */
export interface DeclarationDisplay {
  /** A plain string or a language map (tag to text). */
  readonly name: unknown;
  readonly defaultLanguage: string | undefined;
}

/** `display.name` and `display.default_language` of a declaration document; undefined when it has no display name. */
export function declarationDisplayOf(document: unknown): DeclarationDisplay | undefined {
  const display = (document as { display?: unknown } | null | undefined)?.display;
  if (typeof display !== "object" || display === null || !("name" in display)) {
    return undefined;
  }
  const { name, default_language: defaultLanguage } = display as { name: unknown; default_language?: unknown };
  return { name, defaultLanguage: typeof defaultLanguage === "string" ? defaultLanguage : undefined };
}

export type LabelBinding =
  | { readonly outcome: "holds" | "differs"; readonly detail: string }
  /** The comparison needs the declaration's display, which the run could not obtain. */
  | { readonly outcome: "unobserved"; readonly detail: string };

const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

const languageMap = (value: unknown): Readonly<Record<string, string>> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
    : undefined;

/**
 * Core 6.R1079-6.R1081: the map key the AS uses for a language priority list. RFC 4647 Section 3.4 Lookup over each
 * tag in order (shorten from the end, dropping a single-letter subtag the shortening exposes); no match, or an empty
 * list, takes the key that matches `default_language` without regard to case.
 */
export function chosenLanguageKey(
  keys: readonly string[],
  priorities: readonly string[],
  defaultLanguage: string | undefined
): string | undefined {
  for (const tag of priorities) {
    let candidate = tag;
    while (candidate !== "") {
      const key = keys.find((entry) => same(entry, candidate));
      if (key !== undefined) {
        return key;
      }
      const cut = candidate.lastIndexOf("-");
      candidate = cut < 0 ? "" : candidate.slice(0, cut);
      if (candidate.at(-2) === "-") {
        candidate = candidate.slice(0, -2);
      }
    }
  }
  return defaultLanguage === undefined ? undefined : keys.find((key) => same(key, defaultLanguage));
}

/**
 * Whether the declaration label an approval binds is the one the owner was shown (Core 1411, 858, 1077-1081):
 * 1. the bound text and member equal the shown text and member;
 * 2. text taken from a language map binds a key of the map whose version is that text, and that key is the one the
 *    choice rules select for the request's priority list; whether the text came from a map is decided from the text,
 *    never from the page's lang attribute;
 * 3. a plain string binds no tag, or `default_language`; with no `default_language` it binds none (Core 858: the AS
 *    must not assume one);
 * 4. a lang attribute the page gives must equal the bound tag; a page that gives none is not compared.
 * An artifact that binds no label is not a difference for a plain string, which Core 897 does not require bound; it is
 * one for text from a language map.
 */
export function declarationLabelBinding(
  shown: DeclarationLabel | undefined,
  bound: DeclarationLabel | undefined,
  display: DeclarationDisplay | undefined,
  priorities: readonly string[]
): LabelBinding {
  if (shown === undefined) {
    return bound === undefined
      ? { outcome: "holds", detail: "neither the review nor the binding carries a declaration label" }
      : { outcome: "differs", detail: `the binding carries the declaration label ${JSON.stringify(bound.text)} the review did not show` };
  }
  if (bound !== undefined && (bound.text !== shown.text || bound.member !== shown.member)) {
    return {
      outcome: "differs",
      detail: `the review showed ${JSON.stringify(shown.text)} (${shown.member}), the binding holds ${JSON.stringify(bound.text)} (${bound.member})`,
    };
  }
  if (bound !== undefined && shown.language !== null && shown.language !== "" && !(bound.language !== null && same(bound.language, shown.language))) {
    return {
      outcome: "differs",
      detail: `the page marks the label lang=${JSON.stringify(shown.language)}, the binding tags it ${JSON.stringify(bound.language)}`,
    };
  }
  if (display === undefined) {
    return { outcome: "unobserved", detail: "the declaration's display.name and default_language" };
  }
  const map = typeof display.name === "string" ? undefined : languageMap(display.name);
  if (typeof display.name === "string") {
    if (display.name !== shown.text) {
      return { outcome: "differs", detail: `the review showed ${JSON.stringify(shown.text)}, the declaration names ${JSON.stringify(display.name)}` };
    }
    if (bound === undefined || bound.language === null) {
      return { outcome: "holds", detail: "a plain declaration name, bound with no language tag" };
    }
    if (display.defaultLanguage === undefined) {
      return {
        outcome: "differs",
        detail: `the binding tags a plain declaration name ${JSON.stringify(bound.language)}, but the declaration states no default_language`,
      };
    }
    return same(bound.language, display.defaultLanguage)
      ? { outcome: "holds", detail: `a plain declaration name, bound with its default_language ${JSON.stringify(display.defaultLanguage)}` }
      : {
          outcome: "differs",
          detail: `the binding tags a plain declaration name ${JSON.stringify(bound.language)}, not its default_language ${JSON.stringify(display.defaultLanguage)}`,
        };
  }
  if (map === undefined) {
    return { outcome: "unobserved", detail: "a declaration display.name that is a string or a language map" };
  }
  const keys = Object.keys(map);
  const versions = keys.filter((key) => map[key] === shown.text);
  if (versions.length === 0) {
    return { outcome: "differs", detail: `the review showed ${JSON.stringify(shown.text)}, which is no version of the declaration's display.name` };
  }
  if (bound === undefined) {
    return { outcome: "differs", detail: `the binding omits the language-map version ${JSON.stringify(shown.text)} the review showed` };
  }
  const chosen = chosenLanguageKey(keys, priorities, display.defaultLanguage);
  const tag = bound.language;
  if (tag === null || !versions.some((key) => same(key, tag))) {
    return {
      outcome: "differs",
      detail: `the binding tags ${JSON.stringify(shown.text)} ${JSON.stringify(tag)}, which is not a key whose version is that text (${versions.map((key) => JSON.stringify(key)).join(", ")})`,
    };
  }
  return chosen !== undefined && same(tag, chosen)
    ? { outcome: "holds", detail: `the language-map version ${JSON.stringify(chosen)} the choice rules select, bound with its key` }
    : { outcome: "differs", detail: `the binding tags ${JSON.stringify(tag)}, but the choice rules select ${JSON.stringify(chosen ?? null)}` };
}
