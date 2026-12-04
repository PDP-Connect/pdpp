// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// One oracle for every requirement record: its text is verbatim Core on its
// line, its level's keyword is on that line or its lead-in, and a conditional
// trigger cites Core text that exists. Inventory tests share it.

import type { RequirementLevel, RequirementRecord } from "./catalog.ts";
import { normalizeSpecText } from "./spec-scan.ts";

const SECTION9 = { first: 2504, last: 2717 };

const LEVEL_KEYWORD: Readonly<Record<RequirementLevel, RegExp | undefined>> = {
  must: /\b(?:MUST|REQUIRED|SHALL)\b(?! NOT\b)/,
  "must-not": /\b(?:MUST|SHALL) NOT\b/,
  should: /\b(?:SHOULD|RECOMMENDED)\b(?! NOT\b)/,
  "should-not": /\b(?:SHOULD NOT|NOT RECOMMENDED)\b/,
  may: /\b(?:MAY|OPTIONAL)\b/,
  "section9-item": undefined,
};

const LIST_MARKER = /^\s*(?:\d+\.|[-*])\s+/;

function lineText(lines: readonly string[], line: number): string | undefined {
  const text = lines[line - 1];
  return text === undefined ? undefined : normalizeSpecText(text.replace(LIST_MARKER, ""));
}

/** Problems with one record against the locked Core text; empty when it is sound. */
export function requirementRecordProblems(specText: string, record: RequirementRecord): readonly string[] {
  const lines = specText.split("\n");
  const problems: string[] = [];
  const at = lineText(lines, record.coreLine);
  const text = normalizeSpecText(record.text);
  if (at === undefined) {
    problems.push(`${record.id}: coreLine ${record.coreLine} is outside Core`);
  } else if (!text || !at.includes(text)) {
    problems.push(`${record.id}: text is not verbatim on line ${record.coreLine}`);
  }
  const keyword = LEVEL_KEYWORD[record.level];
  if (keyword === undefined) {
    if (record.coreLine < SECTION9.first || record.coreLine > SECTION9.last) {
      problems.push(`${record.id}: section9-item outside Section 9`);
    }
  } else {
    const leadIn = record.leadInLine === undefined ? undefined : lineText(lines, record.leadInLine);
    if (record.leadInLine !== undefined && (leadIn === undefined || record.leadInLine >= record.coreLine)) {
      problems.push(`${record.id}: leadInLine must precede coreLine`);
    }
    if (!keyword.test(text) && !(leadIn !== undefined && keyword.test(leadIn))) {
      problems.push(`${record.id}: no ${record.level} keyword in its text or lead-in`);
    }
  }
  if (record.trigger.kind !== "unconditional") {
    const condition = lineText(lines, record.trigger.coreLine);
    if (condition === undefined || !record.trigger.condition.trim()) {
      problems.push(`${record.id}: trigger cites no Core line or condition`);
    }
  }
  return problems;
}
