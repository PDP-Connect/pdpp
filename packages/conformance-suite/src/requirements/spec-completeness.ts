// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { uncitedSentences } from "./citation-occurrences.ts";
import { SPEC_RECOMMENDATION_EXCLUSIONS, SPEC_SENTENCE_EXCLUSIONS } from "./exclusions.ts";
import type { ClauseEntry } from "./matrix.ts";
import { clauseSection } from "./matrix.ts";
import type { KeywordFamily, NormativeBlock, SpecSentence } from "./spec-scan.ts";
import {
  hasKeywordFamily,
  makeSpecCitationLocator,
  normalizeSpecText,
  scanNormativeBlocks,
  scanSpecSentences,
} from "./spec-scan.ts";

interface FamilyCoverage {
  readonly sentences: number;
  readonly unquoted: readonly SpecSentence[];
}

const SUBHEADING = /^#{3,6} /u;

export interface SectionCoverage {
  readonly must: FamilyCoverage;
  readonly section: string;
  readonly should: FamilyCoverage;
}

function isExcluded(text: string, family: KeywordFamily): boolean {
  return (
    SPEC_SENTENCE_EXCLUSIONS.some((exclusion) => text.startsWith(normalizeSpecText(exclusion.startsWith))) ||
    (family === "should" &&
      SPEC_RECOMMENDATION_EXCLUSIONS.some((exclusion) => text === normalizeSpecText(exclusion.sentence)))
  );
}

function familyCoverage(
  section: string,
  clauses: readonly ClauseEntry[],
  blocks: readonly NormativeBlock[],
  family: KeywordFamily,
  locate: ReturnType<typeof makeSpecCitationLocator>
): FamilyCoverage {
  const selected = blocks.flatMap(({ sentences }) =>
    sentences.filter(({ sentence }) => hasKeywordFamily(sentence.text, family))
  );
  const quotes = clauses
    .filter((clause) => clause.level === family && clauseSection(clause.clauseId) === section)
    .flatMap((clause) => {
      const locations = locate(clause.text, section, clause.specAnchor);
      return locations ? [{ text: clause.text, locations }] : [];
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
  const locate = makeSpecCitationLocator(specText);
  const headingLines = new Set(
    specText.split("\n").flatMap((line, index) => (SUBHEADING.test(line) ? [index + 1] : []))
  );
  const headings = scanSpecSentences(specText).filter((sentence) => headingLines.has(sentence.line));
  const blocksIncludingHeadings: NormativeBlock[] = [
    ...scanNormativeBlocks(specText),
    ...headings.map((sentence) => ({
      lines: [{ line: sentence.line, offset: 0 }],
      section: sentence.section,
      sentences: [{ sentence, offset: 0 }],
      text: sentence.text,
    })),
  ];
  for (const block of blocksIncludingHeadings) {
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
      must: familyCoverage(section, clauses, blocks, "must", locate),
      should: familyCoverage(section, clauses, blocks, "should", locate),
    }));
}
