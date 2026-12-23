import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { SEC3TO4_RECORDS } from "../src/requirements/records/sec3to4.ts";
import { normalizeSpecText, scanSpecSentences } from "../src/requirements/spec-scan.ts";

const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const FIRST = 147;
const LAST = 604;
const inRange = (line: number) => line >= FIRST && line <= LAST;

test("every record is sound against the locked Core text", () => {
  const problems = SEC3TO4_RECORDS.flatMap((record) => requirementRecordProblems(spec, record));
  assert.deepEqual(problems, []);
  for (const record of SEC3TO4_RECORDS) {
    assert.ok(inRange(record.coreLine), `${record.id} is outside Sections 3 and 4`);
  }
});

test("every keyword sentence in Sections 3 and 4 is covered by a record", () => {
  const uncovered = scanSpecSentences(spec)
    .filter((sentence) => !sentence.inFence && inRange(sentence.line))
    .filter((sentence) => {
      const text = normalizeSpecText(sentence.text);
      return !SEC3TO4_RECORDS.some(
        (record) =>
          (record.coreLine === sentence.line && normalizeSpecText(record.text).includes(text)) ||
          record.leadInLine === sentence.line
      );
    })
    .map((sentence) => `line ${sentence.line}: ${sentence.text}`);
  assert.deepEqual(uncovered, []);
});

// Numbered duties that carry no keyword of their own: items of the lists whose lead-in
// ("... MUST NOT deliver ... unless all of these are true:", "An evidence profile MUST define:")
// gives them force. A removed record fails here.
const KEYWORD_FREE_ITEM_LINES = [461, 462, 463, 464, 472, 473, 474, 475, 476, 477, 478, 479];

test("each keyword-free numbered duty has a record that names its lead-in", () => {
  const missing = KEYWORD_FREE_ITEM_LINES.filter(
    (line) => !SEC3TO4_RECORDS.some((record) => record.coreLine === line && record.leadInLine !== undefined)
  );
  assert.deepEqual(missing, []);
});

test("ids are unique and do not reuse an existing test clause id for another sentence", () => {
  const ids = SEC3TO4_RECORDS.map((record) => record.id);
  assert.equal(new Set(ids).size, ids.length);
  // Ids that src/tests/*.ts already cite, with the Core line each case proves.
  const existing: Record<string, number> = {
    "3.0-1": 231,
    "4.2-4": 278,
    "4.3-5": 286,
    "4.4-1": 294,
    "4.4-2": 294,
    "4.4-7": 315,
    "4.6-6": 402,
    "4.6-10": 408,
    "4.6-12": 412,
    "4.7-3": 424,
    "4.7-9": 443,
    "4.7-10": 445,
    "4.7-12": 447,
  };
  for (const [id, line] of Object.entries(existing)) {
    const record = SEC3TO4_RECORDS.find((r) => r.id === id);
    assert.equal(record?.coreLine, line, `${id} must stay on Core line ${line}`);
  }
});
