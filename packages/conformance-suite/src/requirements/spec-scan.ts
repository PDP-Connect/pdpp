// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Deterministic scan of spec-core.md for RFC 2119 requirement sentences.
//
// The matrix is a hand-transcribed inventory; this scan is the independent
// check that the transcription is complete. It splits the spec into sentences
// (table rows and list items are units of their own, never merged with their
// neighbours) and reports every sentence carrying an uppercase keyword. The
// scan knows nothing about the matrix: the completeness test compares the two.

const SECTION_HEADING = /^## (?:(?<number>\d+)\.|Appendix (?<appendix>[A-Z])\b)/u;
const SECTION_BOUNDARY = /^## [^\r\n]*/gmu;
const HEADING = /^(?<marks>#{1,6}) (?<title>.+?)(?: \{#(?<anchor>[^}]+)\})?$/u;
const NON_SLUG_CHAR = /[^a-z0-9 -]/gu;
const SPACE = / /gu;
const SUBSECTION_HEADING = /^#{3,6} (?<heading>.+?)(?: \{#[^}]+\})?$/u;
const LIST_ITEM = /^\s*(?:[-*+]|\d+\.)\s+/u;
const HEADING_TEXT = /^#{1,6} (?<title>.+?)(?: \{#[^}]+\})?$/u;
const INDENTED = /^\s{2,}\S/u;
const TABLE_RULE = /^\|?[\s:|-]+\|?$/u;
const QUOTE_MARKER = /^\s*>\s?/u;
const TABLE_CELL_BREAK = /(?<!\\)\|/u;
const SENTENCE_BREAK = /(?<=[.!?])\s+(?=[A-Z`"'([])/u;
const MUST_FAMILY = /\b(?:MUST NOT|MUST|SHALL NOT|SHALL|REQUIRED)\b/u;
const MUST_KEYWORD_GLOBAL = /\b(?:MUST NOT|MUST|SHALL NOT|SHALL|REQUIRED)\b/gu;
const SHOULD_KEYWORD_GLOBAL = /\b(?:SHOULD NOT|SHOULD|NOT RECOMMENDED|RECOMMENDED)\b/gu;
const SHOULD_FAMILY = /\b(?:SHOULD NOT|SHOULD|RECOMMENDED|NOT RECOMMENDED)\b/u;
const BOLD = /\*\*/gu;
const WHITESPACE = /\s+/gu;
const ESCAPED_PIPE = /\\\|/gu;
/** A leading "Label:" such as a bold list-item label; stripped when matching a sentence to a clause. */
const LEADING_LABEL = /^[A-Z][A-Za-z0-9 \-/]{0,40}: (?=[A-Z])/u;
const WORD_BREAK = / (?=\S)/gu;
const MIN_TAIL_QUOTE = 20;
const MAX_LOCATOR_WIDTH = 8;
const NUMBERED_ITEM = /^\s*(?<number>\d+)\.\s+/u;
const SCENARIO_ROW = /^\|\s*(?<id>[PCDO]\d+[a-z]?)(?:\.|\s*\|)/u;
const HORIZONTAL_RULE = /^(?:-{3,}|_{3,}|\*{3,})$/u;
const CONFORMANCE_ROLES = new Map([
  ["Authorization Server conformance", "AS"],
  ["Resource Server conformance", "RS"],
  ["Client conformance", "CL"],
]);

export type KeywordFamily = "must" | "should";

export function hasKeywordFamily(text: string, family: KeywordFamily): boolean {
  return (family === "must" ? MUST_FAMILY : SHOULD_FAMILY).test(text);
}

export interface SpecSentence {
  readonly family: KeywordFamily | undefined;
  readonly inFence: boolean;
  /** 1-indexed line of spec-core.md the sentence starts on. */
  readonly line: number;
  /** Section number (the N of "## N.") or appendix letter, or "" before the first heading. */
  readonly section: string;
  readonly subsection: string;
  /** Normalized sentence text. */
  readonly text: string;
}

export function stripLeadingLabel(text: string): string {
  return text.replace(LEADING_LABEL, "");
}

/** Whitespace and markdown-emphasis normalization shared by the scan and the matrix text. */
export function normalizeSpecText(text: string): string {
  return text.replace(BOLD, "").replace(ESCAPED_PIPE, "|").replace(WHITESPACE, " ").trim();
}

interface SourceLine {
  readonly line: number;
  readonly text: string;
}

interface Unit {
  readonly inFence: boolean;
  /** True for the text of a heading, kept only when the caller asks for headings. */
  readonly isHeading?: boolean;
  /** True when the unit began as a bullet or numbered list item. */
  readonly isListItem: boolean;
  readonly lines: readonly SourceLine[];
  readonly section: string;
  readonly subsection: string;
}

type LineKind = "fence" | "fenced" | "section" | "subsection" | "blank" | "row" | "text";

function classifyLine(raw: string, inFence: boolean): LineKind {
  if (raw.trimStart().startsWith("```")) {
    return "fence";
  }
  if (inFence) {
    return "fenced";
  }
  if (SECTION_HEADING.test(raw)) {
    return "section";
  }
  if (SUBSECTION_HEADING.test(raw)) {
    return "subsection";
  }
  if (!raw.trim()) {
    return "blank";
  }
  return raw.trimStart().startsWith("|") ? "row" : "text";
}

/** Heading texts as units, so a keyword in a heading is scanned like any other sentence. */
function headingUnits(specLines: readonly string[]): readonly Unit[] {
  const out: Unit[] = [];
  let section = "";
  let inFence = false;
  for (const [index, raw] of specLines.entries()) {
    const kind = classifyLine(raw, inFence);
    inFence = kind === "fence" ? !inFence : inFence;
    const title = kind === "section" || kind === "subsection" ? HEADING_TEXT.exec(raw)?.groups?.title : undefined;
    if (kind === "section") {
      const heading = SECTION_HEADING.exec(raw);
      section = heading?.groups?.number ?? heading?.groups?.appendix ?? "";
    }
    if (title) {
      const subsection = kind === "subsection" ? title : "";
      out.push({
        lines: [{ line: index + 1, text: title }],
        inFence: false,
        isListItem: false,
        isHeading: true,
        section,
        subsection,
      });
    }
  }
  return out;
}

/** Groups spec lines into units: paragraphs, list items, table rows, fenced lines. */
function collectUnits(specLines: readonly string[]): readonly Unit[] {
  const units: Unit[] = [];
  let section = "";
  let subsection = "";
  let inFence = false;
  let open: SourceLine[] = [];

  let openIsListItem = false;
  const push = (lines: readonly SourceLine[], fenced: boolean, isListItem = false) => {
    units.push({ lines, inFence: fenced, isListItem, section, subsection });
  };
  const flush = () => {
    if (open.length > 0) {
      push(open, false, openIsListItem);
      open = [];
    }
    openIsListItem = false;
  };

  for (const [index, raw] of specLines.entries()) {
    const line = index + 1;
    const kind = classifyLine(raw, inFence);
    if (kind === "fenced") {
      push([{ line, text: raw }], true);
      continue;
    }
    if (kind === "text") {
      if (LIST_ITEM.test(raw)) {
        flush();
        openIsListItem = true;
      }
      open.push({ line, text: raw.replace(LIST_ITEM, "").replace(QUOTE_MARKER, "") });
      continue;
    }
    flush();
    if (kind === "fence") {
      inFence = !inFence;
    } else if (kind === "section") {
      const heading = SECTION_HEADING.exec(raw);
      section = heading?.groups?.number ?? heading?.groups?.appendix ?? "";
      subsection = "";
    } else if (kind === "subsection") {
      subsection = SUBSECTION_HEADING.exec(raw)?.groups?.heading ?? "";
    } else if (kind === "row") {
      push([{ line, text: raw }], false);
    }
  }
  flush();
  return units;
}

function familyOf(text: string): KeywordFamily | undefined {
  if (MUST_FAMILY.test(text)) {
    return "must";
  }
  return SHOULD_FAMILY.test(text) ? "should" : undefined;
}

/** Splits a unit into sentences, remembering the line each one starts on. */
function unitSentences(unit: Unit): readonly SpecSentence[] {
  const [firstLine] = unit.lines;
  if (!firstLine) {
    return [];
  }
  const isRow = firstLine.text.trimStart().startsWith("|");
  // Offset of each source line inside the joined text, to recover a start line.
  let joined = "";
  const starts: { line: number; offset: number }[] = [];
  for (const { line, text } of unit.lines) {
    starts.push({ line, offset: joined.length });
    joined += `${text.trim()} `;
  }
  const lineAt = (offset: number) => starts.filter((s) => s.offset <= offset).at(-1)?.line ?? firstLine.line;

  const out: SpecSentence[] = [];
  let pieceOffset = 0;
  for (const piece of isRow ? joined.split(TABLE_CELL_BREAK) : [joined]) {
    const pieceStart = Math.max(joined.indexOf(piece, pieceOffset), 0);
    pieceOffset = pieceStart + piece.length;
    let cursor = 0;
    for (const raw of piece.split(SENTENCE_BREAK)) {
      const at = Math.max(piece.indexOf(raw, cursor), 0);
      cursor = at + raw.length;
      const text = normalizeSpecText(raw);
      if (text) {
        out.push({
          line: isRow ? firstLine.line : lineAt(pieceStart + at),
          text,
          section: unit.section,
          subsection: unit.subsection,
          inFence: unit.inFence,
          family: familyOf(text),
        });
      }
    }
  }
  return out;
}

/** Every sentence of the spec that carries an uppercase MUST-family or SHOULD-family keyword. */
export function scanSpecSentences(specText: string): readonly SpecSentence[] {
  const lines = specText.split("\n");
  return [...collectUnits(lines), ...headingUnits(lines)]
    .sort((a, b) => (a.lines[0]?.line ?? 0) - (b.lines[0]?.line ?? 0))
    .flatMap(unitSentences)
    .filter((s) => s.family !== undefined);
}

/** Positions within each normalized Markdown unit, including intervening prose. */
export interface NormativeBlock {
  readonly lines: readonly { readonly line: number; readonly offset: number }[];
  readonly section: string;
  readonly sentences: readonly { readonly sentence: SpecSentence; readonly offset: number }[];
  readonly text: string;
}

export function scanNormativeBlocks(specText: string): readonly NormativeBlock[] {
  return collectUnits(specText.split("\n")).map((unit) => {
    let text = "";
    const lines = unit.lines.flatMap(({ line, text: raw }) => {
      const part = normalizeSpecText(raw);
      if (!part) {
        return [];
      }
      if (text) {
        text += " ";
      }
      const offset = text.length;
      text += part;
      return [{ line, offset }];
    });
    let end = 0;
    const sentences = unitSentences(unit).map((sentence) => {
      const offset = text.indexOf(sentence.text, end);
      if (offset < 0) {
        throw new Error(`Cannot locate scoped sentence at line ${sentence.line}: ${sentence.text}`);
      }
      end = offset + sentence.text.length;
      return { sentence, offset };
    });
    return { lines, section: unit.section, text, sentences };
  });
}

export function keywordSpans(text: string, family: KeywordFamily): readonly (readonly [number, number])[] {
  const pattern = family === "must" ? MUST_KEYWORD_GLOBAL : SHOULD_KEYWORD_GLOBAL;
  return [...text.matchAll(pattern)].map(({ 0: keyword, index }) => [index, index + keyword.length]);
}

export interface Section9Entry {
  readonly id: string;
  readonly line: number;
  readonly subsection: string;
  readonly text: string;
}

export interface Section9Units {
  readonly items: readonly Section9Entry[];
  readonly procedures: readonly Section9Entry[];
  readonly scenarios: readonly Section9Entry[];
}

/** Classifies a Section 9 unit that is a table row: a scenario id, table furniture, or neither. */
function tableRow(text: string, following: Unit | undefined): { id?: string; furniture?: true } | undefined {
  if (!text.startsWith("|")) {
    return undefined;
  }
  const id = SCENARIO_ROW.exec(text)?.groups?.id;
  if (id) {
    return { id };
  }
  const furniture = TABLE_RULE.test(text) || TABLE_RULE.test(following?.lines[0]?.text.trimStart() ?? "x");
  return furniture ? { furniture } : {};
}

/** Read the numbered items, named scenarios and prose procedures using the same
 * Markdown units as the normative scan. Preserve explicit item and row IDs.
 */
export function scanSection9(specText: string): Section9Units {
  const lines = specText.split("\n");
  const items: Section9Entry[] = [];
  const scenarios: Section9Entry[] = [];
  const procedures: Section9Entry[] = [];
  const counts = new Map<string, number>();
  const units = collectUnits(lines);
  for (const [index, { section, subsection, lines: content, inFence }] of units.entries()) {
    const [first] = content;
    if (!(section === "9" && first) || inFence) {
      continue;
    }
    const text = normalizeSpecText(content.map((line) => line.text).join(" "));
    const unit = { line: first.line, subsection, text };
    const role = CONFORMANCE_ROLES.get(subsection);
    const numbered = role ? NUMBERED_ITEM.exec(lines[first.line - 1] ?? "")?.groups?.number : undefined;
    if (numbered) {
      items.push({ id: `${role}-${numbered}`, ...unit });
      continue;
    }
    // A table rule or header names nothing. Any other row without a known id is a scenario the
    // id pattern does not know, so it falls through to procedures rather than being lost.
    const row = tableRow(text, units[index + 1]);
    if (row?.id) {
      scenarios.push({ id: row.id, ...unit });
      continue;
    }
    if (row?.furniture) {
      continue;
    }
    if (text && !HORIZONTAL_RULE.test(text)) {
      const count = (counts.get(subsection) ?? 0) + 1;
      counts.set(subsection, count);
      procedures.push({ id: `${subsection || "Conformance"} ${count}`, ...unit });
    }
  }
  return { items, scenarios, procedures };
}

interface HeadingRange {
  readonly after: number;
  readonly first: number;
  readonly section: string;
}

/** One-based heading subtrees. Duplicate anchors are ambiguous. */
export function specHeadingRanges(specText: string): ReadonlyMap<string, HeadingRange | undefined> {
  const lines = specText.split("\n");
  const ranges = new Map<string, HeadingRange | undefined>();
  const parents: { anchor: string; level: number; first: number; section: string }[] = [];
  let section = "";
  let fenced = false;
  function close(after: number) {
    const entry = parents.pop();
    if (entry) {
      const { anchor, first, section: owningSection } = entry;
      ranges.set(anchor, ranges.has(anchor) ? undefined : { first, after, section: owningSection });
    }
  }
  for (const [index, line] of lines.entries()) {
    if (line.trimStart().startsWith("```")) {
      fenced = !fenced;
      continue;
    }
    const heading = fenced ? undefined : HEADING.exec(line)?.groups;
    if (!(heading?.marks && heading.title)) {
      continue;
    }
    const level = heading.marks.length;
    if (level <= 2) {
      const numbered = SECTION_HEADING.exec(line)?.groups;
      section = numbered?.number ?? numbered?.appendix ?? "";
    }
    const anchor = `#${heading.anchor ?? heading.title.trim().toLowerCase().replace(NON_SLUG_CHAR, "").replace(SPACE, "-")}`;
    while ((parents.at(-1)?.level ?? 0) >= level) {
      close(index + 1);
    }
    parents.push({ anchor, level, first: index + 1, section });
  }
  while (parents.length) {
    close(lines.length + 1);
  }
  return ranges;
}

/** Preserve exact conformance citations, including Markdown, across elisions. */
export function verbatimClauseFragments(text: string): readonly string[] {
  return text
    .split("[...]")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function missingVerbatimCitations(specText: string, clauseText: string): readonly string[] {
  return verbatimClauseFragments(clauseText).filter((fragment) => !specText.includes(fragment));
}

/** Check exact citation bytes, in quoted order inside one occurrence of the claimed section. */
export function makeVerbatimCitationCheck(
  specText: string
): (quote: string, section: string, anchor?: string) => boolean {
  const headings = specHeadingRanges(specText);
  const lines = specText.split("\n");
  const sections = new Map<string, string[]>();
  let previousSection = "";
  let start = 0;
  function save(end: number) {
    const blocks = sections.get(previousSection) ?? [];
    blocks.push(specText.slice(start, end));
    sections.set(previousSection, blocks);
  }
  for (const heading of specText.matchAll(SECTION_BOUNDARY)) {
    save(heading.index);
    const match = SECTION_HEADING.exec(heading[0]);
    previousSection = match?.groups?.number ?? match?.groups?.appendix ?? "";
    start = heading.index;
  }
  save(specText.length);
  return (quote, section, anchor) => {
    const fragments = verbatimClauseFragments(quote);
    if (!fragments.length) {
      return false;
    }
    const heading = anchor === undefined ? undefined : headings.get(anchor);
    if (anchor !== undefined && heading?.section !== section) {
      return false;
    }
    const scopes = heading
      ? [lines.slice(heading.first - 1, heading.after - 1).join("\n")]
      : (sections.get(section) ?? []);
    return scopes.some((text) => {
      let cursor = 0;
      for (const fragment of fragments) {
        const found = text.indexOf(fragment, cursor);
        if (found < 0) {
          return false;
        }
        cursor = found + fragment.length;
      }
      return true;
    });
  };
}

export interface CitationLines {
  readonly first: number;
  readonly last: number;
}

/**
 * Locate the ordered fragment spans in the requested section.
 *
 * Fragments separated by "[...]" must match as a non-overlapping sequence in
 * the order quoted; fragments that only occur in reverse order do not locate.
 * Among ordered sequences the narrowest span of lines wins, which pins a list
 * item or wrapped paragraph to its first line and keeps an earlier decoy
 * occurrence of the first fragment from beating the valid citation that
 * follows it. Break ties by character span, then by earliest occurrence. A single fragment still has to fit inside a
 * window of MAX_LOCATOR_WIDTH consecutive lines, as before. With an anchor,
 * all fragments must lie in its subtree and tied start lines are ambiguous.
 */
export function makeSpecCitationLocator(
  specText: string
): (quote: string, section?: string, anchor?: string) => readonly CitationLines[] | undefined {
  const lines = specText.split("\n");
  const headings = specHeadingRanges(specText);
  let currentSection = "";
  let boundary = 0;
  const sections = lines.map((raw) => {
    if (raw.startsWith("## ")) {
      boundary += 1;
      const heading = SECTION_HEADING.exec(raw);
      currentSection = heading?.groups?.number ?? heading?.groups?.appendix ?? "";
    }
    return { section: currentSection, boundary };
  });
  // The whole spec as one normalized stream, remembering where each line's
  // normalized text starts, so a fragment wrapped over consecutive lines is
  // one occurrence with a start and end line. Empty lines contribute no
  // separator of their own, matching normalizeSpecText over a joined window.
  let stream = "";
  const lineStarts: number[] = [];
  for (const raw of lines) {
    const text = normalizeSpecText(raw);
    if (text && stream) {
      stream += " ";
    }
    lineStarts.push(stream.length);
    stream += text;
  }
  const lineIndexAt = (offset: number): number => {
    let low = 0;
    let high = lineStarts.length - 1;
    let answer = 0;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if ((lineStarts[mid] ?? 0) <= offset) {
        answer = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }
    return answer;
  };
  interface Occurrence {
    readonly end: number;
    readonly endLine: number;
    readonly start: number;
    readonly startLine: number;
  }
  const occurrencesOf = (needle: string, section?: string): readonly Occurrence[] => {
    const found: Occurrence[] = [];
    for (const at of occurrences(stream, needle)) {
      const startLine = lineIndexAt(at);
      const endLine = lineIndexAt(at + needle.length - 1);
      if (endLine - startLine >= MAX_LOCATOR_WIDTH) {
        continue;
      }
      if (
        section !== undefined &&
        !(sections[startLine]?.section === section && sections[startLine]?.boundary === sections[endLine]?.boundary)
      ) {
        continue;
      }
      found.push({ start: at, end: at + needle.length, startLine, endLine });
    }
    return found;
  };
  // For a fixed first match, the earliest feasible match of each later
  // fragment gives the shortest completion. Each fragment has fixed length.
  const complete = (first: Occurrence, remaining: readonly (readonly Occurrence[])[], section?: string) => {
    const requiredBoundary = section === undefined ? undefined : sections[first.startLine]?.boundary;
    const placements = [first];
    let last = first;
    for (const matches of remaining) {
      const after = last.end;
      const next = matches.find(
        (match) =>
          match.start >= after &&
          (requiredBoundary === undefined || sections[match.startLine]?.boundary === requiredBoundary)
      );
      if (!next) {
        return;
      }
      placements.push(next);
      last = next;
    }
    return { placements, last };
  };
  return (quote, section, anchor) => {
    const heading = anchor === undefined ? undefined : headings.get(anchor);
    if (anchor !== undefined && (!heading || (section !== undefined && heading.section !== section))) {
      return;
    }
    const [starts = [], ...remaining] = clauseFragments(quote).map((fragment) =>
      occurrencesOf(fragment, section).filter(
        ({ startLine, endLine }) => !heading || (startLine + 1 >= heading.first && endLine + 1 < heading.after)
      )
    );
    const choices = starts.flatMap((first) => {
      const found = complete(first, remaining, section);
      if (!found) {
        return [];
      }
      const { placements, last } = found;
      return [
        {
          placements,
          line: first.startLine + 1,
          lineSpan: last.endLine - first.startLine,
          charSpan: last.end - first.start,
        },
      ];
    });
    choices.sort((left, right) => left.lineSpan - right.lineSpan || left.charSpan - right.charSpan);
    const [best] = choices;
    if (!best) {
      return;
    }
    // A report cannot assign two competing locations to a single matrix row.
    const tiedLines =
      heading &&
      choices.some(
        ({ line, lineSpan, charSpan }) => line !== best.line && lineSpan === best.lineSpan && charSpan === best.charSpan
      );
    return tiedLines
      ? undefined
      : best.placements.map(({ startLine, endLine }) => ({ first: startLine + 1, last: endLine + 1 }));
  };
}

export function makeSpecLocator(
  specText: string
): (quote: string, section?: string, anchor?: string) => number | undefined {
  const locate = makeSpecCitationLocator(specText);
  return (quote, section, anchor) => locate(quote, section, anchor)?.[0]?.first;
}

/**
 * Splits clause text at "[...]" elisions. Each fragment is verbatim spec text;
 * the clause as a whole quotes the sentence with the elided part omitted.
 */
export function clauseFragments(text: string): readonly string[] {
  return text
    .split("[...]")
    .map(normalizeSpecText)
    .filter((f) => f.length > 0);
}

function wordStarts(text: string): readonly number[] {
  return [0, ...[...text.matchAll(WORD_BREAK)].map((m) => (m.index ?? 0) + 1)];
}

export function occurrences(haystack: string, needle: string): readonly number[] {
  const found: number[] = [];
  let from = haystack.indexOf(needle);
  while (needle && from !== -1) {
    found.push(from);
    from = haystack.indexOf(needle, from + 1);
  }
  return found;
}

/** Character ranges of `sentence` that `fragment` quotes verbatim, whole or as a tail that runs on past the sentence. */
function quotedRanges(sentence: string, fragment: string): readonly (readonly [number, number])[] {
  const ranges = occurrences(sentence, fragment).map((at) => [at, at + fragment.length] as const);
  const tailStart = wordStarts(sentence).find((start) => fragment.includes(sentence.slice(start)));
  if (tailStart !== undefined && sentence.length - tailStart >= MIN_TAIL_QUOTE) {
    ranges.push([tailStart, sentence.length] as const);
  }
  return ranges;
}

/**
 * True when every uppercase MUST-family keyword in `rawSentence` lies inside a
 * stretch of the sentence that some clause quotes verbatim.
 *
 * A clause may quote a whole sentence, a tail of it ("a conforming server MUST
 * NOT ..."), or elide a middle with "[...]". All are accepted; what is not
 * accepted is a keyword that no clause text reaches, because that obligation is
 * then invisible to every coverage number.
 */
export function everyKeywordQuoted(
  rawSentence: string,
  clauseTexts: readonly string[],
  family: KeywordFamily = "must"
): boolean {
  const sentence = stripLeadingLabel(rawSentence);
  if (clauseTexts.some((text) => normalizeSpecText(text).includes(sentence))) {
    return true;
  }
  const covered = clauseTexts
    .flatMap(clauseFragments)
    .flatMap((fragment) => [fragment, stripLeadingLabel(fragment)])
    .flatMap((fragment) => quotedRanges(sentence, fragment));
  return [...sentence.matchAll(family === "must" ? MUST_KEYWORD_GLOBAL : SHOULD_KEYWORD_GLOBAL)].every((match) => {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    return covered.some(([a, b]) => a <= start && end <= b);
  });
}

const ITEM_END = "end";
const ITEM_SKIP = "skip";

/**
 * What one unit after a MUST lead-in contributes: its text when it is a list item, a table
 * row or the indented continuation of a loose list item; "skip" for a table header or rule;
 * "end" when it is an ordinary paragraph that closes the governed run.
 */
function governedItem(unit: Unit, inRun: boolean, following: Unit | undefined): string | "end" | "skip" {
  const [head] = unit.lines;
  if (!head || unit.inFence || unit.isHeading) {
    return ITEM_END;
  }
  const first = head.text.trimStart();
  if (first.startsWith("|")) {
    if (TABLE_RULE.test(first) || following?.lines[0]?.text.trimStart().match(TABLE_RULE)) {
      return ITEM_SKIP;
    }
    return normalizeSpecText(
      first
        .split(TABLE_CELL_BREAK)
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join(" | ")
    );
  }
  if (unit.isListItem || (inRun && INDENTED.test(head.text))) {
    return normalizeSpecText(unit.lines.map((l) => l.text).join(" "));
  }
  return ITEM_END;
}

/** The items, table rows and continuations that follow the lead-in unit at `index`. */
function governedRun(units: readonly Unit[], index: number): { line: number; text: string }[] {
  const lead = units[index];
  const items: { line: number; text: string }[] = [];
  const governed = units.slice(index + 1);
  for (const [at, next] of governed.entries()) {
    const [head] = next.lines;
    if (!head || next.section !== lead?.section || next.subsection !== lead.subsection) {
      break;
    }
    const item = governedItem(next, items.length > 0, governed[at + 1]);
    if (item === ITEM_END) {
      break;
    }
    if (item !== ITEM_SKIP) {
      items.push({ line: head.line, text: item });
    }
  }
  return items;
}

/** A MUST-family lead-in sentence ending in ":" and the list items it governs. */
export interface SpecLeadIn {
  readonly items: readonly { readonly line: number; readonly text: string }[];
  readonly leadIn: string;
  readonly line: number;
  readonly section: string;
}

/**
 * Finds "X MUST include:" lead-ins and the list that follows. The list items are
 * part of the obligation, but the sentence scan sees each item as its own
 * keyword-free unit, so a clause that kept the MUST and dropped an item would
 * pass `everyKeywordQuoted`. Binding the items here lets the completeness test
 * demand every one of them.
 *
 * Works on the same units as the sentence scan, so layouts Markdown allows all
 * resolve alike: a lead-in wrapped over several lines, blank lines between the
 * lead-in and its list or between items, items wrapped over several lines, and
 * bullet or numbered lists. The list ends at the first non-list unit or heading.
 *
 * Section 9 is skipped: it is the index of one-line precis, not a clause source
 * (the matrix quotes Core's own sections), so its numbered items are not
 * governed here.
 */
export function scanLeadIns(specText: string): readonly SpecLeadIn[] {
  const units = collectUnits(specText.split("\n"));
  const found: SpecLeadIn[] = [];
  for (const [index, unit] of units.entries()) {
    const [first] = unit.lines;
    if (!first || unit.inFence || unit.isListItem || unit.section === "9" || first.text.trimStart().startsWith("|")) {
      continue;
    }
    const leadIn = unitSentences(unit).at(-1);
    if (!leadIn?.text.endsWith(":") || leadIn.family !== "must") {
      continue;
    }
    const items = governedRun(units, index);
    if (items.length > 0) {
      found.push({ line: leadIn.line, leadIn: leadIn.text, items, section: unit.section });
    }
  }
  return found;
}

/**
 * Lead-in items no clause quotes. Candidate clauses must belong to the
 * lead-in's section and quote its own keyword; each item must appear verbatim
 * in one of them. Generic lead-ins in other sections cannot cover this list.
 */
export function leadInGaps(
  specText: string,
  clauses: readonly { readonly section: string; readonly text: string }[]
): readonly string[] {
  const gaps: string[] = [];
  for (const { line, leadIn, items, section } of scanLeadIns(specText)) {
    const candidates = clauses
      .filter((clause) => clause.section === section && everyKeywordQuoted(leadIn, [clause.text]))
      .map((clause) => normalizeSpecText(clause.text));
    for (const item of items) {
      if (!candidates.some((text) => text.includes(item.text))) {
        gaps.push(`L${item.line}: "${item.text}" (governed by L${line}: ${leadIn})`);
      }
    }
  }
  return gaps;
}
