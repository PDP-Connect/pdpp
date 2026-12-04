// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// One oracle for every requirement record: its text is verbatim Core where it
// starts (wrapped lines included), its level's keyword is in the text or its
// lead-in, a normative-statement names the line that makes it binding, and a
// conditional trigger cites Core text that exists. Inventory tests share it.

import type { RequirementLevel, RequirementRecord } from "./catalog.ts";
import { normalizeSpecText } from "./spec-scan.ts";

const LEVEL_KEYWORD: Readonly<Record<RequirementLevel, RegExp | undefined>> = {
  must: /\b(?:MUST|REQUIRED|SHALL)\b(?! NOT\b)/u,
  "must-not": /\b(?:MUST|SHALL) NOT\b/u,
  should: /\b(?:SHOULD|RECOMMENDED)\b(?! NOT\b)/u,
  "should-not": /\b(?:SHOULD NOT|NOT RECOMMENDED)\b/u,
  may: /\b(?:MAY|OPTIONAL)\b/u,
  "normative-statement": undefined,
};

// What makes a keyword-free statement binding: a conformance lead-in, a table
// declared normative, a line naming its cases conformance requirements, or a
// requirement keyword.
const FORCE = /^A conformant\b|\bnormative\b|\bconformance requirement\b|\b(?:MUST|REQUIRED|SHALL)\b/u;

const LIST_MARKER = /^\s*(?:\d+\.|[-*])\s+/u;

function lineText(lines: readonly string[], line: number): string | undefined {
  const text = lines[line - 1];
  return text === undefined ? undefined : normalizeSpecText(text.replace(LIST_MARKER, ""));
}

const BLOCK_END = /^\s*(?:$|\d+\.\s|[-*]\s|#|```|\|)/u;

/** The line plus its wrapped continuation lines, up to a blank line, list item, heading, fence or table. */
function blockText(lines: readonly string[], line: number): string | undefined {
  const first = lines[line - 1];
  if (first === undefined) {
    return undefined;
  }
  const parts = [first.replace(LIST_MARKER, "")];
  for (let next = line; next < lines.length && !BLOCK_END.test(lines[next] ?? ""); next++) {
    parts.push(lines[next] ?? "");
  }
  return normalizeSpecText(parts.join(" "));
}

/** Problems with one record against the locked Core text; empty when it is sound. */
export function requirementRecordProblems(specText: string, record: RequirementRecord): readonly string[] {
  const lines = specText.split("\n");
  const problems: string[] = [];
  const at = blockText(lines, record.coreLine);
  const text = normalizeSpecText(record.text);
  if (at === undefined) {
    problems.push(`${record.id}: coreLine ${record.coreLine} is outside Core`);
  } else if (!(text && at.includes(text))) {
    problems.push(`${record.id}: text is not verbatim on line ${record.coreLine}`);
  }
  const keyword = LEVEL_KEYWORD[record.level];
  const leadIn = record.leadInLine === undefined ? undefined : blockText(lines, record.leadInLine);
  if (record.leadInLine !== undefined && (leadIn === undefined || record.leadInLine >= record.coreLine)) {
    problems.push(`${record.id}: leadInLine must precede coreLine`);
  }
  if (keyword === undefined) {
    if (leadIn === undefined || !FORCE.test(leadIn)) {
      problems.push(`${record.id}: normative-statement needs a leadInLine that makes it binding`);
    }
  } else if (!(keyword.test(text) || (leadIn !== undefined && keyword.test(leadIn)))) {
    problems.push(`${record.id}: no ${record.level} keyword in its text or lead-in`);
  }
  if (record.trigger.kind !== "unconditional") {
    const condition = lineText(lines, record.trigger.coreLine);
    if (condition === undefined || !record.trigger.condition.trim()) {
      problems.push(`${record.id}: trigger cites no Core line or condition`);
    }
  }
  return problems;
}
