// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { SEC7_RECORDS } from "../src/requirements/records/sec7.ts";
import { scanNormativeBlocks } from "../src/requirements/spec-scan.ts";

const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const inRange = (line: number) => line >= 1325 && line <= 1946;

// Items governed by a keyword in their lead-in, with no keyword of their own.
const keywordFreeItems = [1445, 1446, 1447, 1448, 1449, 1603, 1604, 1637, 1638];

test("section 7 records are sound", () => {
  assert.deepEqual(SEC7_RECORDS.flatMap((record) => requirementRecordProblems(spec, record)), []);
});

test("section 7 keyword-bearing sentences have records", () => {
  const sentences = scanNormativeBlocks(spec).flatMap((block) => block.sentences.map(({ sentence }) => sentence))
    .filter((sentence) => !sentence.inFence && inRange(sentence.line) && /\b(?:MUST|SHALL|REQUIRED|SHOULD|RECOMMENDED|MAY|OPTIONAL)\b/u.test(sentence.text));
  const missing = sentences.filter((sentence) => !SEC7_RECORDS.some((record) =>
    (record.coreLine === sentence.line && record.text.includes(sentence.text)) || record.leadInLine === sentence.line
  ));
  assert.deepEqual(missing.map(({ line, text }) => `L${line}: ${text}`), []);
});

test("section 7 keyword-free list duties have records", () => {
  assert.deepEqual(keywordFreeItems.filter((line) => !SEC7_RECORDS.some((record) => record.coreLine === line)), []);
});

test("ids are unique and agree with existing clause texts", () => {
  assert.equal(new Set(SEC7_RECORDS.map((record) => record.id)).size, SEC7_RECORDS.length);
  for (const record of SEC7_RECORDS) {
    const clause = CLAUSE_MATRIX.find((candidate) => candidate.clauseId === record.id);
    if (clause) assert.equal(record.text, clause.text, record.id);
  }
});
