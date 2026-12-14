// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Inventory of locked Core from Section 9 (line 2504) to the end. Two oracles:
// every record is sound (`requirementRecordProblems`), and the range is
// complete (every keyword sentence and every numbered duty has a record).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { SPEC_RECOMMENDATION_EXCLUSIONS, SPEC_SENTENCE_EXCLUSIONS } from "../src/requirements/exclusions.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { SEC9TO13_RECORDS } from "../src/requirements/records/sec9to13.ts";
import { normalizeSpecText, scanSpecSentences } from "../src/requirements/spec-scan.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

/** First Core line of the range, and the last line this inventory covers. */
const RANGE_START = 2504;
const RANGE_END = 3254;

const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const lines = spec.split("\n");
const SENTENCE_BREAK = /(?<=[.!?])\s+(?=[A-Z`"'([])/u;
const NUMBERED = /^\s*(?<number>\d+)\.\s+/u;
const MAY_OR_OPTIONAL = /\b(?:MAY|OPTIONAL)\b/u;
const PROPERTY_ROW = /^\|\s*[PCDO]\d+[a-z]?(?:\.|\s*\|)/u;
const inRange = (line: number) => line >= RANGE_START && line <= RANGE_END;

/** Paragraphs Core labels non-normative: their keywords restate or predict, and bind no one. */
const NON_NORMATIVE_SENTENCES = [
  {
    startsWith: "Deployments handling sensitive standing access SHOULD consider",
    reason:
      "Core labels the sender-constrained-tokens paragraph (line 2745) non-normative; the sentence is advice to consider an option.",
  },
  {
    startsWith: "A future version that makes sender-constrained tokens mandatory",
    reason: "Predicts a future version (line 2745); it states no duty of any role.",
  },
] as const;

function isExcluded(text: string): boolean {
  return (
    SPEC_SENTENCE_EXCLUSIONS.some((e) => text.startsWith(e.startsWith)) ||
    SPEC_RECOMMENDATION_EXCLUSIONS.some((e) => text === normalizeSpecText(e.sentence)) ||
    NON_NORMATIVE_SENTENCES.some((e) => text.startsWith(e.startsWith))
  );
}

test("every record is sound against locked Core", () => {
  assert.deepEqual(
    SEC9TO13_RECORDS.flatMap((record) => requirementRecordProblems(spec, record)),
    []
  );
});

test("every MUST-family and SHOULD-family sentence in the range has a record", () => {
  const missing = scanSpecSentences(spec)
    .filter((s) => inRange(s.line) && !s.inFence && !isExcluded(s.text))
    .filter(
      (s) =>
        !SEC9TO13_RECORDS.some(
          (r) => (r.coreLine === s.line && normalizeSpecText(r.text).includes(s.text)) || r.leadInLine === s.line
        )
    );
  assert.deepEqual(
    missing.map((s) => `L${s.line}: ${s.text}`),
    []
  );
});

test("every MAY and OPTIONAL sentence in the range has a record", () => {
  const fenced = new Set<number>();
  let open = false;
  for (const [index, raw] of lines.entries()) {
    if (raw.trimStart().startsWith("```")) {
      open = !open;
    } else if (open) {
      fenced.add(index + 1);
    }
  }
  const missing: string[] = [];
  for (let line = RANGE_START; line <= Math.min(RANGE_END, lines.length); line += 1) {
    const raw = lines[line - 1] ?? "";
    if (fenced.has(line) || !MAY_OR_OPTIONAL.test(raw)) {
      continue;
    }
    const covered = SEC9TO13_RECORDS.some(
      (r) => r.coreLine <= line && line <= r.coreLine + 3 && MAY_OR_OPTIONAL.test(r.text)
    );
    if (!covered) {
      missing.push(`L${line}: ${raw.trim().slice(0, 100)}`);
    }
  }
  assert.deepEqual(missing, []);
});

/** Start line of every numbered item of the three Section 9 role lists, and of every case-table row. */
function numberedDuties(): { lines: number[]; sentences: { line: number; text: string }[] } {
  const found: number[] = [];
  const sentences: { line: number; text: string }[] = [];
  const lists: [number, number][] = [
    [2514, 2573],
    [2579, 2612],
    [2620, 2652],
  ];
  for (const [first, last] of lists) {
    for (let line = first; line <= last; line += 1) {
      if (!NUMBERED.test(lines[line - 1] ?? "")) {
        continue;
      }
      const unit = [{ line, text: (lines[line - 1] ?? "").replace(NUMBERED, "") }];
      for (
        let next = line + 1;
        next <= last + 1 && (lines[next - 1] ?? "").trim() && !NUMBERED.test(lines[next - 1] ?? "");
        next += 1
      ) {
        unit.push({ line: next, text: lines[next - 1] ?? "" });
      }
      found.push(line);
      let joined = "";
      const starts: { line: number; offset: number }[] = [];
      for (const part of unit) {
        starts.push({ line: part.line, offset: joined.length });
        joined += `${part.text.trim()} `;
      }
      let cursor = 0;
      for (const raw of joined.split(SENTENCE_BREAK)) {
        const at = Math.max(joined.indexOf(raw, cursor), 0);
        cursor = at + raw.length;
        const text = normalizeSpecText(raw);
        if (text) {
          sentences.push({ line: starts.filter((s) => s.offset <= at).at(-1)?.line ?? line, text });
        }
      }
    }
  }
  for (let line = 2666; line <= 2708; line += 1) {
    if (PROPERTY_ROW.test(lines[line - 1] ?? "")) {
      found.push(line);
    }
  }
  return { lines: found, sentences };
}

/**
 * The keyword-free duties the scan misses: each numbered Section 9 item and
 * each held-data and independent-recipient case row. Fixed, so removing a
 * record, or Core gaining an item, fails here. AS item 17 (line 2533) is the
 * spec's "Not used" and has no duty.
 */
const NUMBERED_DUTY_LINES: readonly number[] = [
  ...Array.from({ length: 2573 - 2514 + 1 }, (_, i) => 2514 + i).filter(
    (line) => line !== 2533 && !(line >= 2529 && line <= 2531)
  ),
  ...Array.from({ length: 2612 - 2579 + 1 }, (_, i) => 2579 + i).filter((line) => line !== 2588),
  ...Array.from({ length: 2652 - 2620 + 1 }, (_, i) => 2620 + i),
  ...Array.from({ length: 2690 - 2666 + 1 }, (_, i) => 2666 + i),
  ...Array.from({ length: 2708 - 2698 + 1 }, (_, i) => 2698 + i),
];

test("the fixed list of numbered duties matches Core", () => {
  const fromCore = numberedDuties().lines.filter((line) => line !== 2533 && inRange(line));
  assert.deepEqual(
    [...fromCore].sort((x, y) => x - y),
    NUMBERED_DUTY_LINES.filter(inRange).sort((x, y) => x - y)
  );
});

test("every numbered duty and case row has a record", () => {
  const { lines: found } = numberedDuties();
  const missing = found.filter(
    (line) => line !== 2533 && inRange(line) && !SEC9TO13_RECORDS.some((r) => r.coreLine === line)
  );
  assert.deepEqual(missing, []);
});

test("every sentence of every numbered Section 9 item has a record", () => {
  const missing = numberedDuties()
    .sentences.filter((s) => inRange(s.line) && !s.text.startsWith("Not used."))
    .filter((s) => !s.text.startsWith("`PDPP-Version` negotiation is a Resource Server requirement"))
    .filter(
      (s) =>
        !SEC9TO13_RECORDS.some(
          (r) =>
            r.coreLine >= s.line &&
            r.coreLine <= s.line + 3 &&
            (s.text.includes(normalizeSpecText(r.text)) || normalizeSpecText(r.text).includes(s.text))
        )
    );
  assert.deepEqual(
    missing.map((s) => `L${s.line}: ${s.text}`),
    []
  );
});

test("ids are unique, and no id names a different sentence than its existing case", () => {
  const ids = SEC9TO13_RECORDS.map((r) => r.id);
  assert.deepEqual(
    ids.filter((id, index) => ids.indexOf(id) !== index),
    []
  );
  for (const { requirements } of TOKEN_LIFECYCLE_CASES) {
    for (const cited of requirements) {
      // Token cases may cite records from other sections (e.g. 7.23-34); each must match the inventory.
      const record = CORE_RECORDS.find((r) => r.id === cited.id);
      assert.equal(record?.text, cited.text, cited.id);
      assert.equal(record?.leadInLine, cited.leadInLine, cited.id);
      assert.equal(record?.coreLine, cited.coreLine, cited.id);
    }
  }
  const owned = new Set(ids);
  const testsDir = new URL("../src/tests/", import.meta.url);
  const clash: string[] = [];
  for (const file of readdirSync(testsDir).filter((name) => name.endsWith(".ts"))) {
    const source = readFileSync(new URL(file, testsDir), "utf8");
    for (const match of source.matchAll(/clauseId:\s*"(?<id>[^"]+)"/gu)) {
      const id = match[1] ?? "";
      const record = SEC9TO13_RECORDS.find((r) => r.id === id);
      if (owned.has(id) && !TOKEN_LIFECYCLE_CASES.some((c) => c.requirements.some((r) => r.id === id))) {
        clash.push(`${file}: ${id}`);
      }
      void record;
    }
  }
  assert.deepEqual(clash, []);
});
