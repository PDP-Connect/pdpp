// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { SEC8_RECORDS } from "../src/requirements/records/sec8.ts";
import { normalizeSpecText, scanNormativeBlocks, scanSpecSentences } from "../src/requirements/spec-scan.ts";

const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const FIRST = 1947;
const LAST = 2503;
const inRange = (line: number) => line >= FIRST && line <= LAST;

// Every keyword the scan knows, plus MAY and OPTIONAL which the scan's two families omit.
const KEYWORD = /\b(?:MUST NOT|SHALL NOT|SHOULD NOT|NOT RECOMMENDED|MUST|SHALL|SHOULD|REQUIRED|RECOMMENDED|MAY|OPTIONAL)\b/;

/** Keyword sentences Core restates from an RFC or only describes. No duty of this section's roles. */
const NOT_A_DUTY: ReadonlyMap<number, string> = new Map([
  [2054, "RFC 9728 Section 2 makes `authorization_servers` OPTIONAL"],
]);

const sentences = scanNormativeBlocks(spec).flatMap((block) =>
  block.sentences.map(({ sentence }) => sentence).filter((sentence) => !sentence.inFence && inRange(sentence.line)),
);

/** A sentence is covered when a record at its line quotes it, or a record names its line as lead-in. */
function covered(line: number, text: string): boolean {
  return SEC8_RECORDS.some(
    (record) =>
      record.leadInLine === line || (record.coreLine === line && normalizeSpecText(record.text).includes(text)),
  );
}

test("every Section 8 record is sound against locked Core", () => {
  assert.ok(SEC8_RECORDS.length > 0);
  assert.deepEqual(
    SEC8_RECORDS.flatMap((record) => requirementRecordProblems(spec, record)),
    [],
  );
  for (const record of SEC8_RECORDS) {
    assert.ok(inRange(record.coreLine), `${record.id} is outside Section 8`);
  }
});

test("every keyword occurrence in Section 8 has a record", () => {
  const keyworded = sentences.filter((sentence) => KEYWORD.test(sentence.text));
  assert.ok(keyworded.length > 100, "the scan found the Section 8 keyword sentences");
  // The shared scan's MUST and SHOULD sentences are a subset of the sentences checked here.
  const scanned = scanSpecSentences(spec).filter((sentence) => inRange(sentence.line));
  assert.ok(scanned.length > 0);
  assert.deepEqual(
    scanned.filter((s) => !keyworded.some((k) => k.line === s.line && k.text === s.text)).map((s) => s.line),
    [],
  );
  const missing = keyworded
    .filter((sentence) => !NOT_A_DUTY.get(sentence.line)?.startsWith(sentence.text.slice(0, 40)))
    .filter((sentence) => !covered(sentence.line, sentence.text))
    .map((sentence) => `${sentence.line}: ${sentence.text}`);
  assert.deepEqual(missing, []);
});

// Binding duties without a keyword of their own: the grant-enforcement steps, the
// client-token binding, the normative tables (introspection, metadata members,
// freshness entries, query parameters, errors), the blob checks and header lists,
// and the numbered authority rules for errors.
const KEYWORD_FREE_LINES: readonly number[] = [
  1957, 1958, 1959, 1960, 1961, 1962, 1963, 1995, 1996, 1998, 1999, 2000, 2001, 2002, 2028, 2044, 2045, 2046, 2047,
  2048, 2183, 2184, 2185, 2218, 2220, 2358, 2359, 2360, 2362, 2367, 2368, 2369, 2370, 2373, 2374, 2402, 2413, 2414,
  2415, 2416, 2417, 2418, 2419, 2420, 2421, 2422, 2423, 2424, 2425, 2426, 2427, 2428, 2429, 2430, 2431, 2432,
];

test("every keyword-free numbered, listed or tabled duty has a record", () => {
  const free = new Set(SEC8_RECORDS.filter((record) => !KEYWORD.test(record.text)).map((record) => record.coreLine));
  assert.deepEqual(
    KEYWORD_FREE_LINES.filter((line) => !free.has(line)),
    [],
  );
});

test("a record that rests on a lead-in names it", () => {
  for (const record of SEC8_RECORDS) {
    if (record.level === "normative-statement") {
      assert.ok(record.leadInLine !== undefined, `${record.id} has no lead-in`);
    }
  }
});

test("record IDs are unique, and a shared ID names the same sentence as the matrix", () => {
  const ids = SEC8_RECORDS.map((record) => record.id);
  assert.deepEqual(
    ids.filter((id, index) => ids.indexOf(id) !== index),
    [],
  );
  const matrix = new Map(CLAUSE_MATRIX.map((clause) => [clause.clauseId, normalizeSpecText(clause.text)]));
  const reused = SEC8_RECORDS.filter((record) => matrix.has(record.id));
  assert.ok(reused.length > 0);
  assert.deepEqual(
    reused.filter((record) => matrix.get(record.id) !== normalizeSpecText(record.text)).map((record) => record.id),
    [],
  );
});
