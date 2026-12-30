// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readSpecText } from "../src/report/requirements.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { CLAUSE_MATRIX, clauseSection } from "../src/requirements/matrix.ts";
import { checkNormativeCompleteness } from "../src/requirements/spec-completeness.ts";
import type { Section9Entry } from "../src/requirements/spec-scan.ts";
import {
  leadInGaps,
  makeSpecLocator,
  makeVerbatimCitationCheck,
  missingVerbatimCitations,
  scanSection9,
  verbatimClauseFragments,
} from "../src/requirements/spec-scan.ts";

interface Change {
  readonly frozen: Section9Entry;
  readonly proposed: Section9Entry;
}
interface ChangeSet {
  readonly added: readonly Section9Entry[];
  readonly changed: readonly Change[];
  readonly missing: readonly Section9Entry[];
}

function byId(entries: readonly Section9Entry[]): ReadonlyMap<string, Section9Entry> {
  const indexed = new Map(entries.map((entry) => [entry.id, entry]));
  if (indexed.size !== entries.length) {
    throw new Error("Section 9 contains duplicate item or scenario IDs.");
  }
  return indexed;
}

function compareRows(frozen: readonly Section9Entry[], proposed: readonly Section9Entry[]): ChangeSet {
  const frozenRows = byId(frozen);
  const proposedRows = byId(proposed);
  return {
    added: proposed.filter(({ id }) => !frozenRows.has(id)),
    missing: frozen.filter(({ id }) => !proposedRows.has(id)),
    changed: proposed.flatMap((entry) => {
      const old = frozenRows.get(entry.id);
      return old && (old.text !== entry.text || old.subsection !== entry.subsection)
        ? [{ frozen: old, proposed: entry }]
        : [];
    }),
  };
}

/** First match unchanged paragraphs in the same subsection, even after line shifts. */
function unmatchedProcedures(
  source: readonly Section9Entry[],
  comparison: readonly Section9Entry[]
): readonly Section9Entry[] {
  const key = ({ subsection, text }: Section9Entry) => `${subsection}\0${text}`;
  const counts = new Map<string, number>();
  for (const entry of comparison) {
    const signature = key(entry);
    counts.set(signature, (counts.get(signature) ?? 0) + 1);
  }
  return source.filter((entry) => {
    const signature = key(entry);
    const remaining = counts.get(signature) ?? 0;
    counts.set(signature, Math.max(remaining - 1, 0));
    return remaining === 0;
  });
}

function compareProcedures(frozen: readonly Section9Entry[], proposed: readonly Section9Entry[]): ChangeSet {
  const remaining = [...unmatchedProcedures(proposed, frozen)];
  const missing: Section9Entry[] = [];
  const changed: Change[] = [];
  for (const old of unmatchedProcedures(frozen, proposed)) {
    const index = remaining.findIndex((candidate) => candidate.subsection === old.subsection);
    const [entry] = index < 0 ? [] : remaining.splice(index, 1);
    if (entry) {
      changed.push({ frozen: old, proposed: entry });
    } else {
      missing.push(old);
    }
  }
  return { added: remaining, changed, missing };
}

function sectionCoverage(frozen: string, proposed: string) {
  const before = new Map(checkNormativeCompleteness(frozen, CLAUSE_MATRIX).map((row) => [row.section, row]));
  const after =
    proposed === frozen
      ? before
      : new Map(checkNormativeCompleteness(proposed, CLAUSE_MATRIX).map((row) => [row.section, row]));
  const sections = new Set([...before.keys(), ...after.keys()]);
  return [...sections].map((section) => ({
    section,
    must: {
      frozenSentences: before.get(section)?.must.sentences ?? 0,
      proposedSentences: after.get(section)?.must.sentences ?? 0,
      proposedUnquoted: after.get(section)?.must.unquoted ?? [],
    },
    should: {
      frozenSentences: before.get(section)?.should.sentences ?? 0,
      proposedSentences: after.get(section)?.should.sentences ?? 0,
      proposedUnquoted: after.get(section)?.should.unquoted ?? [],
    },
  }));
}

function missingCitations(frozen: string, proposed: string) {
  const citationMatches = makeVerbatimCitationCheck(proposed);
  const locateProposed = makeSpecLocator(proposed);
  let locate: ReturnType<typeof makeSpecLocator> | undefined;
  return CLAUSE_MATRIX.flatMap((clause) => {
    const section = clauseSection(clause.clauseId);
    if (
      citationMatches(clause.text, section, clause.specAnchor) &&
      locateProposed(clause.text, section, clause.specAnchor) !== undefined
    ) {
      return [];
    }
    const missing = missingVerbatimCitations(proposed, clause.text);
    const fragments = missing.length ? missing : verbatimClauseFragments(clause.text);
    locate ??= makeSpecLocator(frozen);
    const locateFragment = locate;
    return [
      {
        clauseId: clause.clauseId,
        reason: missing.length ? "missing" : "displaced",
        level: clause.level,
        caseIds: clause.caseIds,
        fragments: fragments.map((text) => ({
          text,
          frozenLine: locateFragment(text, section, clause.specAnchor) ?? null,
        })),
      },
    ];
  });
}

const [, , specPath] = process.argv;
if (!specPath || process.argv.length !== 3) {
  console.error("Usage: spec-delta.ts <path/to/proposed-spec-core.md>");
  process.exit(2);
}

const lockedText = readSpecText();
const candidateText = readFileSync(specPath, "utf8");
const originalSection9 = scanSection9(lockedText);
const proposedSection9 = scanSection9(candidateText);
const delta = {
  kind: "proposed-core-spec-delta",
  reportVersion: "2",
  frozenSha256: SPEC_SOURCE.sha256,
  proposedSha256: createHash("sha256").update(candidateText).digest("hex"),
  sections: sectionCoverage(lockedText, candidateText),
  missingCitations: missingCitations(lockedText, candidateText),
  unquotedLeadInItems: leadInGaps(
    candidateText,
    CLAUSE_MATRIX.map((clause) => ({ section: clauseSection(clause.clauseId), text: clause.text }))
  ),
  section9: {
    items: compareRows(originalSection9.items, proposedSection9.items),
    scenarios: compareRows(originalSection9.scenarios, proposedSection9.scenarios),
    procedures: compareProcedures(originalSection9.procedures, proposedSection9.procedures),
  },
};
console.log(JSON.stringify(delta, null, 2));
