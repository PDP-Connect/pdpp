// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { REQUIREMENTS, type Requirement } from "./catalog.ts";
import { uncitedSentences } from "./citation-occurrences.ts";
import { SPEC_RECOMMENDATION_EXCLUSIONS, SPEC_SENTENCE_EXCLUSIONS } from "./exclusions.ts";
import type { ClauseEntry } from "./matrix.ts";
import type { KeywordFamily, NormativeBlock, SpecSentence } from "./spec-scan.ts";
import { hasKeywordFamily, makeSpecCitationLocator, normalizeSpecText, scanNormativeBlocks } from "./spec-scan.ts";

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
  locate: ReturnType<typeof makeSpecCitationLocator>
): FamilyCoverage {
  const selected = blocks.flatMap(({ sentences }) =>
    sentences.filter(({ sentence }) => hasKeywordFamily(sentence.text, family))
  );
  const quotes = clauses
    .filter((clause) => clause.level === family && clause.clauseId.split(".")[0] === section)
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
      must: familyCoverage(section, clauses, blocks, "must", locate),
      should: familyCoverage(section, clauses, blocks, "should", locate),
    }));
}

export interface AssessmentDuty {
  readonly role: ClauseEntry["role"][number];
  readonly clauseId?: string;
  readonly requirementIds: readonly string[];
  readonly level: Requirement["level"];
  readonly applicability: ClauseEntry["applicability"];
  readonly text: string;
  readonly specAnchor: string;
  readonly caseIds: readonly string[];
}

export interface AssessmentInventory {
  readonly duties: readonly AssessmentDuty[];
  readonly retired: readonly Requirement[];
}

/**
 * Project authored obligations before case discovery, preserving each matrix
 * occurrence per actor. A numbered item with no authored clause still has an
 * inventory row; retired numbers remain history, not assessed duties.
 * Candidate case IDs are annotations, never a criterion for inclusion.
 */
export function buildAssessmentInventory(
  clauses: readonly ClauseEntry[],
  requirements: readonly Requirement[] = REQUIREMENTS
): AssessmentInventory {
  const live = requirements.filter(({ retired }) => !retired);
  const byId = new Map(live.map((requirement) => [requirement.id, requirement]));
  const represented = new Set<string>();
  const duties: AssessmentDuty[] = [];
  for (const clause of clauses) {
    for (const role of new Set(clause.role)) {
      const requirementIds = clause.requirementIds.filter((id) => byId.get(id)?.role === role);
      for (const id of requirementIds) represented.add(id);
      duties.push({
        role, clauseId: clause.clauseId, requirementIds, level: clause.level,
        applicability: clause.applicability, text: clause.text, specAnchor: clause.specAnchor,
        caseIds: [...clause.caseIds],
      });
    }
  }
  for (const requirement of live) {
    if (represented.has(requirement.id)) continue;
    duties.push({
      role: requirement.role, requirementIds: [requirement.id], level: requirement.level,
      applicability: requirement.appliesWhen ?? requirement.applicability,
      text: requirement.statement, specAnchor: requirement.specAnchor, caseIds: [],
    });
  }
  return { duties, retired: requirements.filter(({ retired }) => retired) };
}
