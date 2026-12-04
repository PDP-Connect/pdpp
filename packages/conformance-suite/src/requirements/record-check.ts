// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// One oracle for every requirement record: its text is verbatim Core where it
// starts (wrapped lines included), its level's keyword is in the text or its
// lead-in, a normative-statement names the line that makes it binding, and a
// conditional trigger cites Core text that exists. Inventory tests share it.

import type { RequirementLevel, RequirementRecord } from "./catalog.ts";
import { normalizeSpecText } from "./spec-scan.ts";

// Keyword spans, longest first, so "NOT RECOMMENDED" is one span and never a
// "RECOMMENDED" inside it. A text's levels are the levels of its spans.
const KEYWORD_SPAN = /\b(?:MUST NOT|SHALL NOT|SHOULD NOT|NOT RECOMMENDED|MUST|SHALL|REQUIRED|SHOULD|RECOMMENDED|MAY|OPTIONAL)\b/gu;
const SPAN_LEVEL: Readonly<Record<string, RequirementLevel>> = {
  "MUST NOT": "must-not",
  "SHALL NOT": "must-not",
  "SHOULD NOT": "should-not",
  "NOT RECOMMENDED": "should-not",
  MUST: "must",
  SHALL: "must",
  REQUIRED: "must",
  SHOULD: "should",
  RECOMMENDED: "should",
  MAY: "may",
  OPTIONAL: "may",
};

function keywordLevels(text: string): ReadonlySet<RequirementLevel> {
  return new Set(Array.from(text.matchAll(KEYWORD_SPAN), (match) => SPAN_LEVEL[match[0]] as RequirementLevel));
}

// What makes a keyword-free statement binding: a Section 9 conformance lead-in,
// a table declared normative, a line naming its cases conformance requirements,
// or a "MUST implement this interface" line. A modal in some other duty's
// sentence does not: a keyword lead-in gives a list item that keyword's level.
const FORCE = /^A conformant\b[^.]*:$|\bnormative\b|\bconformance requirement\b|\bMUST implement this interface\b/u;

const LIST_MARKER = /^\s*(?:\d+\.|[-*])\s+/u;
const HEADING_LINE = /^#{1,6}\s/u;
const BLOCK_END = /^\s*(?:$|\d+\.\s|[-*]\s|#|```|\|)/u;
const SENTENCE_END = /[.!?]["')\]`*]*$/u;
const NEXT_SENTENCE = /^\s+[A-Z`"'(\[*]/u;
const SENTENCE_START_PREFIX = /(?:[.!?]["')\]`*]*|\|)\s*$|^[A-Z][A-Za-z0-9 \-/`()]{0,60}:\s*$/u;

function lineText(lines: readonly string[], line: number): string | undefined {
  const text = lines[line - 1];
  return text === undefined ? undefined : normalizeSpecText(text.replace(LIST_MARKER, ""));
}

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

/** The last line of the block that starts at `line`. */
function blockEnd(lines: readonly string[], line: number): number {
  let end = line;
  while (end < lines.length && !BLOCK_END.test(lines[end] ?? "")) {
    end++;
  }
  return end;
}

/**
 * Where `text` sits in the block that starts at `line`: it must begin on that
 * line at a sentence (or table cell, or labelled list item) start, and end at a
 * sentence, cell or list-item end. Returns a problem or undefined.
 */
function placementProblem(lines: readonly string[], line: number, text: string): string | undefined {
  const block = blockText(lines, line);
  if (block === undefined || !text) {
    return "not verbatim";
  }
  const firstLine = lineText(lines, line) ?? "";
  let sawStart = false;
  for (let at = block.indexOf(text); at !== -1; at = block.indexOf(text, at + 1)) {
    if (at >= firstLine.length || !SENTENCE_START_PREFIX.test(block.slice(0, at)) && at !== 0) {
      continue;
    }
    sawStart = true;
    const rest = block.slice(at + text.length);
    if (rest === "" || /^\s*\|/u.test(rest) || (SENTENCE_END.test(text) && NEXT_SENTENCE.test(rest))) {
      return undefined;
    }
  }
  if (sawStart) {
    return "does not end at a sentence boundary";
  }
  return block.includes(text) ? "does not start at coreLine at a sentence start" : "not verbatim";
}

/** The section a line sits in: the line of the nearest heading above it. */
function sectionOf(lines: readonly string[], line: number): number {
  for (let at = line - 1; at >= 1; at--) {
    if (HEADING_LINE.test(lines[at - 1] ?? "")) {
      return at;
    }
  }
  return 0;
}

function headingLevel(line: string): number {
  return /^#+/u.exec(line)?.[0].length ?? 0;
}

/** Statements that make the rows or steps below them binding without a keyword of their own. */
const BINDING_STATEMENT = /\bnormative\b|\bconformance requirement\b|\bMUST implement this interface\b/u;
const TABLE_ROW_OR_ITEM = /^\s*(?:\||\d+\.\s|[-*]\s)/u;

/**
 * Whether the lead-in governs the item. A list introduction (its last sentence
 * ends in a colon, "A conformant X:" or "... MUST:") governs only what follows
 * it directly: no heading and no unrelated prose paragraph between its block
 * and the item, only blank lines, list items, table rows, fenced code and
 * indented continuations. A binding statement governs its own top-level
 * section, subsections included, and nothing past the next top-level heading:
 * "MUST implement this interface" any sentence of that section; "the field
 * table is normative" and "each case below is a conformance requirement" the
 * table rows and list items.
 */
function leadInGoverns(lines: readonly string[], leadIn: number, item: number): boolean {
  const lead = blockText(lines, leadIn) ?? "";
  const introduction = /:$/u.test(lead);
  if (!introduction) {
    const wholeInterface = /\bMUST implement this interface\b/u.test(lead);
    if (!BINDING_STATEMENT.test(lead) || !(wholeInterface || TABLE_ROW_OR_ITEM.test(lines[item - 1] ?? ""))) {
      return false;
    }
    for (let at = leadIn + 1; at < item; at++) {
      if (/^## /u.test(lines[at - 1] ?? "")) {
        return false;
      }
    }
    return true;
  }
  let fenced = false;
  for (let at = blockEnd(lines, leadIn) + 1; at < item; at++) {
    const text = lines[at - 1] ?? "";
    if (/^\s*```/u.test(text)) {
      fenced = !fenced;
    } else if (!fenced && (HEADING_LINE.test(text) || !/^\s*$|^\s*(?:\d+\.|[-*])\s|^\s+|^\||^>/u.test(text))) {
      return false;
    }
  }
  return true;
}

const STOP = new Set(
  "a an and are as at be by can for from has have if in is it its of on or that the then there this to with when where which who will an any each every not no".split(
    " "
  )
);

function contentWords(text: string): ReadonlySet<string> {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9_ -]+/gu, " ")
    .split(/[\s-]+/u)
    .filter((word) => word.length > 1 && !STOP.has(word))
    .map((word) => word.replace(/(?:ing|ed|es|s)$/u, ""));
  return new Set(words);
}

function shared(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let count = 0;
  for (const word of a) {
    if (b.has(word)) {
      count++;
    }
  }
  return count;
}

/**
 * A condition is stated by the Core text it cites when that text exists, is not
 * a heading, carries most of the paraphrase's content words, and bears on this
 * duty: it is in the duty's own section, or it names what the duty's text names.
 */
function conditionProblem(
  lines: readonly string[],
  record: RequirementRecord,
  trigger: { readonly condition: string; readonly coreLine: number }
): string | undefined {
  const cited = lines[trigger.coreLine - 1];
  const block = blockText(lines, trigger.coreLine);
  if (cited === undefined || block === undefined || !cited.trim() || HEADING_LINE.test(cited) || !trigger.condition.trim()) {
    return "trigger cites no Core line or condition";
  }
  const wanted = contentWords(trigger.condition);
  const found = contentWords(block);
  if (wanted.size === 0 || shared(wanted, found) < Math.min(2, wanted.size) || shared(wanted, found) * 2 < wanted.size) {
    return `Core line ${trigger.coreLine} does not state the condition "${trigger.condition}"`;
  }
  const ownBlock = blockText(lines, record.coreLine) ?? "";
  const duty = contentWords(`${record.text} ${ownBlock}`);
  const sameSection = sectionOf(lines, trigger.coreLine) === sectionOf(lines, record.coreLine);
  if (!sameSection && shared(duty, found) < 2) {
    return `Core line ${trigger.coreLine} states a condition in another section that the duty does not name`;
  }
  return undefined;
}

/** Problems with one record against the locked Core text; empty when it is sound. */
export function requirementRecordProblems(specText: string, record: RequirementRecord): readonly string[] {
  const lines = specText.split("\n");
  const problems: string[] = [];
  const text = normalizeSpecText(record.text);
  if (lines[record.coreLine - 1] === undefined) {
    problems.push(`${record.id}: coreLine ${record.coreLine} is outside Core`);
  } else {
    const placement = placementProblem(lines, record.coreLine, text);
    if (placement) {
      problems.push(`${record.id}: text is ${placement === "not verbatim" ? "not verbatim" : placement} on line ${record.coreLine}`);
    }
  }
  const leadIn = record.leadInLine === undefined ? undefined : blockText(lines, record.leadInLine);
  if (record.leadInLine !== undefined && (leadIn === undefined || record.leadInLine >= record.coreLine)) {
    problems.push(`${record.id}: leadInLine must precede coreLine`);
  } else if (record.leadInLine !== undefined && !leadInGoverns(lines, record.leadInLine, record.coreLine)) {
    problems.push(`${record.id}: lead-in does not govern line ${record.coreLine}`);
  }
  const own = keywordLevels(text);
  if (record.level === "normative-statement") {
    if (leadIn === undefined || !FORCE.test(leadIn)) {
      problems.push(`${record.id}: normative-statement needs a leadInLine that makes it binding`);
    }
  } else if (own.size > 0 ? !own.has(record.level) : !(leadIn !== undefined && keywordLevels(leadIn).has(record.level))) {
    problems.push(`${record.id}: no ${record.level} keyword in its text or lead-in`);
  }
  if (record.trigger.kind !== "unconditional") {
    const problem = conditionProblem(lines, record, record.trigger);
    if (problem) {
      problems.push(`${record.id}: ${problem}`);
    }
  }
  return problems;
}
