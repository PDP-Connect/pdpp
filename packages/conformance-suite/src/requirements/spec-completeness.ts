// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { SPEC_RECOMMENDATION_EXCLUSIONS, SPEC_SENTENCE_EXCLUSIONS } from "./exclusions.ts";
import type { ClauseEntry } from "./matrix.ts";
import type { KeywordFamily, SpecSentence } from "./spec-scan.ts";
import { everyKeywordQuoted, hasKeywordFamily, normalizeSpecText, scanSpecSentences } from "./spec-scan.ts";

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
  sentences: readonly SpecSentence[],
  family: KeywordFamily
): FamilyCoverage {
  const selected = sentences.filter((sentence) => hasKeywordFamily(sentence.text, family));
  const quotes = clauses
    .filter((clause) => clause.level === family && clause.clauseId.split(".")[0] === section)
    .map((clause) => clause.text);
  return {
    sentences: selected.length,
    unquoted: selected.filter(({ text }) => !(isExcluded(text, family) || everyKeywordQuoted(text, quotes, family))),
  };
}

/** Match by section and level so an identical sentence elsewhere cannot cover a new obligation. */
export function checkNormativeCompleteness(
  specText: string,
  clauses: readonly ClauseEntry[]
): readonly SectionCoverage[] {
  const sections = new Map<string, SpecSentence[]>();
  for (const sentence of scanSpecSentences(specText)) {
    if (sentence.section !== "9") {
      const bucket = sections.get(sentence.section) ?? [];
      bucket.push(sentence);
      sections.set(sentence.section, bucket);
    }
  }
  return [...sections].map(([section, sentences]) => ({
    section,
    must: familyCoverage(section, clauses, sentences, "must"),
    should: familyCoverage(section, clauses, sentences, "should"),
  }));
}
