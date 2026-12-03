// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { uncitedSentences } from "./citation-occurrences.ts";
import { SPEC_RECOMMENDATION_EXCLUSIONS, SPEC_SENTENCE_EXCLUSIONS } from "./exclusions.ts";
import type { ClauseEntry } from "./matrix.ts";
import type { KeywordFamily, NormativeBlock, SpecSentence } from "./spec-scan.ts";
import { hasKeywordFamily, normalizeSpecText, scanNormativeBlocks, specHeadingRanges } from "./spec-scan.ts";

interface FamilyCoverage {
  readonly sentences: number;
  readonly unquoted: readonly SpecSentence[];
}

export interface SectionCoverage {
  readonly must: FamilyCoverage;
  readonly section: string;
  readonly should: FamilyCoverage;
}

function isExcluded(text: string, family: KeywordFamily): boolean {
  return (
    SPEC_SENTENCE_EXCLUSIONS.some((exclusion) => text.startsWith(normalizeSpecText(exclusion.startsWith))) ||
    (family === "should" && SPEC_RECOMMENDATION_EXCLUSIONS.some((prefix) => text.startsWith(prefix)))
  );
}

function familyCoverage(
  section: string,
  clauses: readonly ClauseEntry[],
  blocks: readonly NormativeBlock[],
  family: KeywordFamily,
  headings: ReturnType<typeof specHeadingRanges>
): FamilyCoverage {
  const selected = blocks.flatMap(({ sentences }) =>
    sentences.filter(({ sentence }) => hasKeywordFamily(sentence.text, family))
  );
  const quotes = clauses
    .filter((clause) => clause.level === family && clause.clauseId.split(".")[0] === section)
    .flatMap((clause) => {
      const heading = headings.get(clause.specAnchor);
      return heading?.section === section ? [{ text: clause.text, ...heading }] : [];
    });
  return {
    sentences: selected.length,
    unquoted: uncitedSentences(blocks, quotes, family, ({ text }) => isExcluded(text, family)),
  };
}

/** Match by section and level so an identical sentence elsewhere cannot cover a new obligation. */
export function checkNormativeCompleteness(
  specText: string,
  clauses: readonly ClauseEntry[]
): readonly SectionCoverage[] {
  const sections = new Map<string, NormativeBlock[]>();
  const headings = specHeadingRanges(specText);
  for (const block of scanNormativeBlocks(specText)) {
    if (block.section !== "9") {
      const bucket = sections.get(block.section) ?? [];
      bucket.push(block);
      sections.set(block.section, bucket);
    }
  }
  return [...sections]
    .filter(([, blocks]) => blocks.some(({ sentences }) => sentences.some(({ sentence }) => sentence.family)))
    .map(([section, blocks]) => ({
      section,
      must: familyCoverage(section, clauses, blocks, "must", headings),
      should: familyCoverage(section, clauses, blocks, "should", headings),
    }));
}
