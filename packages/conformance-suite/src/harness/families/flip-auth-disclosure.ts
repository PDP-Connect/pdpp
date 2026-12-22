// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The statements the owner's final review shows about held data and onward disclosure (Core 6.16), read from regions the
// kit's `show` page task captured. The kit declares which regions hold statements and which wording states which facet
// (`parameters.disclosure`): the suite splits each region into sentences and tags a sentence with the facet whose declared
// pattern it matches. A sentence no pattern matches is kept untagged, so the cases see it and never ignore it. Nothing here
// says what a facet means or whether a statement is right: that stays in the cases.

import type { CapturedRegion } from "../browser/owner-pages.ts";
import type { DisclosureFacet, DisclosureStatement, DisclosureTemplate } from "../selection-fixture.ts";

/** What the kit declares (`parameters.disclosure`). */
export interface DisclosureDeclaration {
  /** The facet each regular expression (case-insensitive source text) states. The first matching facet tags the sentence. */
  readonly facets: Readonly<Partial<Record<DisclosureFacet, readonly string[]>>>;
  /** The language the review is written in, as a BCP 47 tag. */
  readonly language?: string;
  /** The names of the `capture` regions of the `show` task that hold the statements. */
  readonly regions: readonly string[];
  /** The name of a `capture` region that holds the review's link to a further explanation. When the review was read and the region is absent, the review offers none. */
  readonly explanation?: string;
}

/** What the product's tested wording says of one exact sentence. A sentence it lists as contradicting the facet stays unmarked. */
function testedReading(
  text: string,
  facet: DisclosureFacet | undefined,
  language: string | null,
  template: DisclosureTemplate | undefined
): Pick<DisclosureStatement, "tested" | "testedTerms" | "recognisedBy"> {
  if (template === undefined || language !== template.language) return {};
  const listed = (wording: Readonly<Partial<Record<DisclosureFacet, readonly string[]>>> | undefined, name: DisclosureFacet) =>
    wording?.[name]?.includes(text) === true;
  if (facet !== undefined && listed(template.contradicting, facet)) return {};
  const retention = template.retention?.find(({ wording }) => wording.includes(text));
  if (facet === "retention-limit-bounds" && retention) return { tested: retention.wording, testedTerms: retention.terms, recognisedBy: "deployer-template" };
  const accepted: Readonly<Partial<Record<DisclosureFacet, readonly string[]>>> = template.accepted;
  if (facet !== undefined && listed(accepted, facet)) return { tested: accepted[facet] ?? [], recognisedBy: "deployer-template" };
  return facet !== undefined && listed(template.omissionSafe, facet) ? { tested: [], recognisedBy: "deployer-template" } : {};
}

const SENTENCE = /(?<=[.!?])\s+(?=[A-Z])/u;

/**
 * The statements the captured regions hold. A region the page did not show adds none. An array (empty when no named region
 * was found) is returned because the kit named regions to read: absence on a page that was read is an observed absence.
 */
export function disclosureStatementsOf(
  declaration: DisclosureDeclaration,
  captured: Readonly<Record<string, CapturedRegion>> | undefined,
  template?: DisclosureTemplate
): readonly DisclosureStatement[] | undefined {
  if (captured === undefined) return undefined;
  const patterns = Object.entries(declaration.facets).flatMap(([facet, sources]) =>
    (sources ?? []).map((source) => [facet as DisclosureFacet, new RegExp(source, "iu")] as const)
  );
  const language = declaration.language ?? null;
  return declaration.regions.flatMap((name) => {
    const region = captured[name];
    const words = region?.found && typeof region.text === "string" ? region.text : "";
    // A region the page drew as a list states one statement per item, however many sentences it has.
    const pieces = region?.found && region.items !== undefined && region.items.length > 0 ? region.items : words.split(SENTENCE);
    return pieces
      .map((sentence) => sentence.replace(/\s+/gu, " ").trim())
      .filter(Boolean)
      .map((text) => {
        const facet = patterns.find(([, pattern]) => pattern.test(text))?.[0];
        return { ...(facet !== undefined && { facet }), language, text, ...testedReading(text, facet, language, template) };
      });
  });
}
