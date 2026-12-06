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
const KEYWORD_SPAN =
  /\b(?:MUST NOT|SHALL NOT|SHOULD NOT|NOT RECOMMENDED|MUST|SHALL|REQUIRED|SHOULD|RECOMMENDED|MAY|OPTIONAL)\b/gu;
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

// Statements that make what follows binding without a keyword of the item's own.
// SECTION_WIDE: "MUST implement this interface" / "MUST provide it" govern their
// own heading section. TABLE_OR_RULES: "the field table is normative", "each case
// below is a conformance requirement" govern the table rows and list items of
// their top-level section; "the following rules" governs the list items of its
// own heading section. Any other lead-in governs only what follows it directly.
const SECTION_WIDE = /\bMUST (?:implement|provide) (?:this|it)\b/u;
const TABLE_OR_RULES = /\bnormative\b|\bconformance requirement\b|\bThe following rules\b/u;
// "non-normative" and "not a conformance requirement" deny the force the words above grant.
const NEGATED_FORCE =
  /\bnon-normative\b|\b(?:not|never|isn't|aren't)\s+(?:be\s+)?(?:a\s+|an\s+)?(?:normative|conformance requirements?)\b/giu;
const affirmsForce = (lead: string) => TABLE_OR_RULES.test(lead.replace(NEGATED_FORCE, " "));
// What makes a keyword-free statement binding: a Section 9 conformance lead-in
// or one of the statements above. A modal in another duty's sentence does not:
// a keyword lead-in gives a list item that keyword's level instead.
const FORCE = /^A conformant\b[^.]*:$/u;

const LEADING_HASHES = /^#+/u;
const FENCE_LINE = /^\s*```/u;
const TABLE_CELL_REST = /^\s*\|/u;
const FOLLOWING_RULES = /\bThe following rules\b/u;
const GLUED_LINE = /^\s*$|^\s*(?:\d+\.|[-*])\s|^\s+|^\||^>/u;
const TRAILING_IES = /ies$/u;
const TRAILING_S = /s$/u;
const NON_WORD = /[^a-z0-9 _-]+/gu;
const WORD_SPLIT = /[\s_-]+/u;
const CODE_SPAN = /`(?<code>[^`]+)`/gu;
const LIST_MARKER = /^\s*(?:\d+\.|[-*])\s+/u;
const HEADING_LINE = /^#{1,6}\s/u;
const BLOCK_END = /^\s*(?:$|\d+\.\s|[-*]\s|#|```|\|)/u;
const SENTENCE_END = /[.!?]["')\]`*]*$/u;
const NEXT_SENTENCE = /^\s+[A-Z`"'([*]/u;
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
  for (let next = line; next < lines.length && !BLOCK_END.test(lines[next] ?? ""); next += 1) {
    parts.push(lines[next] ?? "");
  }
  return normalizeSpecText(parts.join(" "));
}

/** The last line of the block that starts at `line`. */
function blockEnd(lines: readonly string[], line: number): number {
  let end = line;
  while (end < lines.length && !BLOCK_END.test(lines[end] ?? "")) {
    end += 1;
  }
  return end;
}

/**
 * Where `text` sits in the block that starts at `line`: it must be a whole
 * sentence that begins on that line, at a sentence start (or a table cell or
 * labelled list item start), and ends at a sentence, cell or list-item end. A
 * clause of a longer sentence is not a sentence: a sentence that holds two duties
 * gives two records that each carry the whole sentence. Returns a problem or
 * undefined.
 */
function placementProblem(lines: readonly string[], line: number, text: string): string | undefined {
  const block = blockText(lines, line);
  if (block === undefined || !text) {
    return "not verbatim";
  }
  const firstLine = lineText(lines, line) ?? "";
  let sawStart = false;
  for (let at = block.indexOf(text); at !== -1; at = block.indexOf(text, at + 1)) {
    if (at >= firstLine.length || (at !== 0 && !SENTENCE_START_PREFIX.test(block.slice(0, at)))) {
      continue;
    }
    sawStart = true;
    const rest = block.slice(at + text.length);
    if (rest === "" || TABLE_CELL_REST.test(rest) || (SENTENCE_END.test(text) && NEXT_SENTENCE.test(rest))) {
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
  for (let at = line - 1; at >= 1; at -= 1) {
    if (HEADING_LINE.test(lines[at - 1] ?? "")) {
      return at;
    }
  }
  return 0;
}

const TABLE_ROW_OR_ITEM = /^\s*(?:\||\d+\.\s|[-*]\s)/u;
const SENTENCE_SPLIT = /(?<=[.!?:])\s+(?=[A-Z`"'([])/u;

function isForce(lead: string): boolean {
  return FORCE.test(lead) || SECTION_WIDE.test(lead) || affirmsForce(lead);
}

/** The keyword levels of the last sentence of the lead-in that carries a keyword: the duty the list or table below belongs to. */
function leadInLevels(lead: string): ReadonlySet<RequirementLevel> {
  const sentences = lead.split(SENTENCE_SPLIT).filter((sentence) => keywordLevels(sentence).size > 0);
  return keywordLevels(sentences.at(-1) ?? "");
}

/** The level of the heading line `line`, or 0. */
function headingLevel(line: string): number {
  return LEADING_HASHES.exec(line)?.[0].length ?? 0;
}

/** Whether a statement-kind lead-in reaches the item: no heading of its scope's level or higher between them. */
function withinScope(lines: readonly string[], leadIn: number, item: number, level: number): boolean {
  let fenced = false;
  for (let at = leadIn + 1; at < item; at += 1) {
    const text = lines[at - 1] ?? "";
    if (FENCE_LINE.test(text)) {
      fenced = !fenced;
    } else if (!fenced && HEADING_LINE.test(text) && headingLevel(text) <= level) {
      return false;
    }
  }
  return true;
}

/**
 * Whether the lead-in governs the item. A statement-kind lead-in (see
 * SECTION_WIDE and TABLE_OR_RULES) reaches the items its scope allows. Any other
 * lead-in, such as "A conformant X:" or "... MUST:", governs only what follows
 * it directly: no heading and no unrelated prose paragraph between its block and
 * the item, only blank lines, list items, table rows, fenced code and indented
 * continuations.
 */
function leadInGoverns(lines: readonly string[], leadIn: number, item: number): boolean {
  const lead = blockText(lines, leadIn) ?? "";
  const ownLevel = headingLevel(lines[sectionOf(lines, leadIn) - 1] ?? "");
  if (SECTION_WIDE.test(lead)) {
    return withinScope(lines, leadIn, item, ownLevel);
  }
  if (affirmsForce(lead)) {
    return (
      TABLE_ROW_OR_ITEM.test(lines[item - 1] ?? "") &&
      withinScope(lines, leadIn, item, FOLLOWING_RULES.test(lead) ? ownLevel : 2)
    );
  }
  let fenced = false;
  for (let at = blockEnd(lines, leadIn) + 1; at < item; at += 1) {
    const text = lines[at - 1] ?? "";
    if (FENCE_LINE.test(text)) {
      fenced = !fenced;
    } else if (!fenced && (HEADING_LINE.test(text) || !GLUED_LINE.test(text))) {
      return false;
    }
  }
  return true;
}

const STOP = new Set(
  "a an and are as at be by can for from has have if in is it its of on or that the then there this to with when where which who will an any each every not no do does did".split(
    " "
  )
);

const STEM_LENGTH = 5;

const NEGATOR_WORD = new Set("not no never cannot neither nor none without unable absent".split(" "));
const NEGATION_REACH = 3;
const IDIOM = /\b(?:or not|not applicable)\b/gu;
const CONTRACTED_NOT = /n't\b/gu;

function stem(word: string): string {
  return word.replace(TRAILING_IES, "y").replace(TRAILING_S, "").slice(0, STEM_LENGTH);
}

const CLAUSE_SPLIT = /(?<=[.!?:])\s+(?=[A-Z`"'([])|[,;]|\bbut\b/u;

/**
 * Whether the clause negates one of the condition's words: a negator within a
 * few words before it. Keyword spans (MUST NOT) state the duty, not the
 * condition, and "whether or not" and "not applicable" negate nothing. A
 * negator that governs other words ("without read access") is not this one.
 */
function negates(clause: string, wanted: ReadonlySet<string>, skeleton = false): boolean {
  const spoken = clause
    .replace(KEYWORD_SPAN, " ")
    .toLowerCase()
    .replace(IDIOM, " ")
    .replace(CONTRACTED_NOT, " not")
    .replace(NON_WORD, " ")
    .split(WORD_SPLIT);
  // A skeleton keeps only negators and the words both texts share, so extra words ("not yet fully verified")
  // do not push the negated word out of reach.
  const words = skeleton ? spoken.filter((word) => NEGATOR_WORD.has(word) || wanted.has(stem(word))) : spoken;
  return words.some(
    (word, at) =>
      NEGATOR_WORD.has(word) && words.slice(at + 1, at + 1 + NEGATION_REACH).some((next) => wanted.has(stem(next)))
  );
}

/**
 * Whether the condition restates a Core clause with the opposite polarity: it
 * uses all of a clause's words and no clause that bears on it (see
 * statesCondition) has its polarity. Core states "has a signal" and "has no
 * signal" side by side, and "A client that has not learned..." beside "On
 * learning...", so a clause of the condition's own polarity settles it. A
 * paraphrase that reuses no whole clause is not judged here.
 */
function polarityDiffers(condition: string, block: string): boolean {
  const wanted = contentWords(condition);
  const wanting = negates(condition, wanted);
  const clauses = block.split(CLAUSE_SPLIT);
  const restated = clauses.filter((clause) => shared(wanted, contentWords(clause)) === wanted.size);
  const bearing = clauses.filter((clause) => statesCondition(wanted, contentWords(clause)));
  if (restated.length > 0) {
    return (
      restated.every((clause) => negates(clause, wanted) !== wanting) &&
      bearing.every((clause) => negates(clause, wanted) !== wanting)
    );
  }
  // Extra words can leave no clause fully restated. The clauses that overlap most are then the ones the
  // condition paraphrases. Compared over the words they share, a condition whose polarity differs from all
  // of them inverts Core.
  const overlap = (clause: string) => shared(wanted, contentWords(clause));
  const closest = Math.max(0, ...bearing.map(overlap));
  const nearest = bearing.filter((clause) => overlap(clause) === closest);
  const common = new Set([...wanted].filter((word) => nearest.some((clause) => contentWords(clause).has(word))));
  // Only a negated condition against a block that never negates those words is judged: Core blocks carry
  // other negations, and a negation anywhere in the block over these words means Core states the negative too.
  return nearest.length > 0 && negates(condition, common, true) && !negates(block, common, true);
}

const CODE_NEGATOR = new Set(["not", "never", "cannot", "without", "absent", "missing", "omitted", "unset"]);
const CODE_WINDOW = 2;
const NON_WORD_SPLIT = /[^a-z]+/u;
const CODE_PLACEHOLDER = "codespan";

/** Whether a negator sits right beside a code span, so a "no" in a table column does not count. */
const negatesCodeSpan = (text: string): boolean => {
  const words = text
    .replace(KEYWORD_SPAN, " ")
    .replace(CODE_SPAN, ` ${CODE_PLACEHOLDER} `)
    .toLowerCase()
    .replace(IDIOM, " ")
    .replace(CONTRACTED_NOT, " not")
    .replace(NON_WORD, " ")
    .split(WORD_SPLIT)
    .filter(Boolean);
  return words.some(
    (word, at) =>
      word === CODE_PLACEHOLDER &&
      (words[at - 1] === "no" ||
        words.slice(Math.max(0, at - CODE_WINDOW), at).some((near) => CODE_NEGATOR.has(near)) ||
        words.slice(at + 1, at + 1 + CODE_WINDOW).some((near) => CODE_NEGATOR.has(near)))
  );
};

/**
 * A condition accepted only because its code spans appear in the cited block still has to agree with the
 * clauses that carry those spans: "`foo` is absent" is not stated by a line that says "`foo` is present".
 */
function codeClausePolarityDiffers(condition: string, block: string, codeSpans: readonly string[]): boolean {
  if (negatesCodeSpan(condition)) {
    // Core may state the negative in another clause of the block ("Absent means all records."), but it must state it somewhere.
    return !(
      negatesCodeSpan(block) ||
      block
        .toLowerCase()
        .split(NON_WORD_SPLIT)
        .some((word) => CODE_NEGATOR.has(word))
    );
  }
  const carrying = block.split(CLAUSE_SPLIT).filter((clause) => codeSpans.every((span) => clause.includes(span)));
  return carrying.length > 0 && carrying.every(negatesCodeSpan);
}

/** Content words reduced to a short stem, so "queries" and "query", "directs" and "direction" meet. */
function contentWords(text: string): ReadonlySet<string> {
  const words = text
    .toLowerCase()
    .replace(NON_WORD, " ")
    .split(WORD_SPLIT)
    .filter((word) => word.length > 1 && !STOP.has(word))
    .map(stem);
  return new Set(words);
}

function shared(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let count = 0;
  for (const word of a) {
    if (b.has(word)) {
      count += 1;
    }
  }
  return count;
}

/** Whether Core text with these words bears on the condition: it shares at least two of them (or all of a shorter one) and two in five. */
function statesCondition(wanted: ReadonlySet<string>, found: ReadonlySet<string>): boolean {
  const common = shared(wanted, found);
  return wanted.size > 0 && common >= Math.min(2, wanted.size) && common * 5 >= wanted.size * 2;
}

/**
 * A condition is stated by the Core text it cites when that text exists, is not
 * a heading, shares the paraphrase's content words (or names its code identifiers), and bears on this
 * duty: it is in the duty's own section, or it names what the duty's text names.
 */
function conditionProblem(
  lines: readonly string[],
  record: RequirementRecord,
  trigger: { readonly condition: string; readonly coreLine: number }
): string | undefined {
  const cited = lines[trigger.coreLine - 1];
  const block = blockText(lines, trigger.coreLine);
  if (
    cited === undefined ||
    block === undefined ||
    !cited.trim() ||
    HEADING_LINE.test(cited) ||
    !trigger.condition.trim()
  ) {
    return "trigger cites no Core line or condition";
  }
  const wanted = contentWords(trigger.condition);
  const found = contentWords(block);
  const codeSpans = Array.from(trigger.condition.matchAll(CODE_SPAN), (match) => match.groups?.code ?? "");
  const namesCode = codeSpans.length > 0 && codeSpans.every((span) => block.includes(span));
  if (!(namesCode || statesCondition(wanted, found))) {
    return `Core line ${trigger.coreLine} does not state the condition "${trigger.condition}"`;
  }
  if (namesCode && !statesCondition(wanted, found) && codeClausePolarityDiffers(trigger.condition, block, codeSpans)) {
    return `Core line ${trigger.coreLine} does not state the condition "${trigger.condition}": its negation differs from Core's`;
  }
  if (polarityDiffers(trigger.condition, block)) {
    return `Core line ${trigger.coreLine} does not state the condition "${trigger.condition}": its negation differs from Core's`;
  }
  const ownBlock = blockText(lines, record.coreLine) ?? "";
  const duty = contentWords(`${record.text} ${ownBlock}`);
  const sameSection = sectionOf(lines, trigger.coreLine) === sectionOf(lines, record.coreLine);
  if (!sameSection && shared(duty, found) < 2) {
    return `Core line ${trigger.coreLine} states a condition in another section that the duty does not name`;
  }
  return undefined;
}

function levelProblem(record: RequirementRecord, text: string, leadIn: string | undefined): string | undefined {
  if (record.level === "normative-statement") {
    return leadIn === undefined || !isForce(leadIn)
      ? "normative-statement needs a leadInLine that makes it binding"
      : undefined;
  }
  const own = keywordLevels(text);
  const fromLeadIn = own.size === 0 && leadIn !== undefined && leadInLevels(leadIn).has(record.level);
  return own.has(record.level) || fromLeadIn ? undefined : `no ${record.level} keyword in its text or lead-in`;
}

function leadInProblem(lines: readonly string[], record: RequirementRecord, leadIn: string | undefined) {
  if (record.leadInLine === undefined) {
    return;
  }
  if (leadIn === undefined || record.leadInLine >= record.coreLine) {
    return "leadInLine must precede coreLine";
  }
  return leadInGoverns(lines, record.leadInLine, record.coreLine)
    ? undefined
    : `lead-in does not govern line ${record.coreLine}`;
}

/** Problems with one record against the locked Core text; empty when it is sound. */
export function requirementRecordProblems(specText: string, record: RequirementRecord): readonly string[] {
  const lines = specText.split("\n");
  const text = normalizeSpecText(record.text);
  const leadIn = record.leadInLine === undefined ? undefined : blockText(lines, record.leadInLine);
  const placement =
    lines[record.coreLine - 1] === undefined
      ? `coreLine ${record.coreLine} is outside Core`
      : placementProblem(lines, record.coreLine, text);
  const found = [
    placement && (placement.startsWith("coreLine") ? placement : `text is ${placement} on line ${record.coreLine}`),
    leadInProblem(lines, record, leadIn),
    levelProblem(record, text, leadIn),
    record.trigger.kind === "unconditional" ? undefined : conditionProblem(lines, record, record.trigger),
  ];
  return found.filter((problem): problem is string => Boolean(problem)).map((problem) => `${record.id}: ${problem}`);
}

/**
 * Problems with a record set against the sentences it quotes: records that carry
 * the same sentence at the same line must include a record of each keyword's level
 * (MUST NOT is must-not, never must; one record may carry several keywords of its level). The per-record oracle accepts a level if the sentence holds
 * its keyword anywhere, so in a mixed sentence (a MAY and a MUST NOT) one record
 * could be downgraded and leave the prohibition with no mandatory record.
 */
export function requirementLevelCoverageProblems(records: readonly RequirementRecord[]): readonly string[] {
  const groups = new Map<string, RequirementRecord[]>();
  for (const record of records) {
    const key = `${record.coreLine}\n${normalizeSpecText(record.text)}`;
    groups.set(key, [...(groups.get(key) ?? []), record]);
  }
  const problems: string[] = [];
  for (const group of groups.values()) {
    const first = group[0] as RequirementRecord;
    for (const level of keywordLevels(normalizeSpecText(first.text))) {
      if (!group.some((record) => record.level === level)) {
        problems.push(
          `${group.map((record) => record.id).join("/")}: line ${first.coreLine} holds a ${level} keyword but no ${level} record quotes it`
        );
      }
    }
  }
  return problems;
}
