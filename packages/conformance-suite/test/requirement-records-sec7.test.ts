// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { SEC7_RECORDS } from "../src/requirements/records/sec7.ts";
import { normalizeSpecText, scanNormativeBlocks } from "../src/requirements/spec-scan.ts";

const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const inRange = (line: number) => line >= 1325 && line <= 1946;
const KEYWORD = /\b(?:MUST|SHALL|REQUIRED|SHOULD|RECOMMENDED|MAY|OPTIONAL)\b/u;

// Keyword-free duties the keyword scan cannot see: list items under a keyword
// lead-in, rows of the normative grant field tables, and declarative sentences
// that a Core lead-in makes binding. A removed record fails this list.
const keywordFreeLines: readonly number[] = [
  1375, 1376, 1378, 1379, 1380, 1381, 1382, 1383, 1384, 1385, 1386, 1387, 1389, 1390, 1391, 1397, 1398, 1399, 1400,
  1401, 1402, 1403, 1445, 1446, 1447, 1448, 1449, 1542, 1603, 1604, 1637, 1638, 1714, 1720, 1731, 1739, 1746, 1748,
  1808, 1822,
];

test("section 7 records are sound", () => {
  assert.deepEqual(
    SEC7_RECORDS.flatMap((record) => requirementRecordProblems(spec, record)),
    []
  );
});

test("every keyword sentence in section 7 has a record", () => {
  const uncovered = scanNormativeBlocks(spec)
    .flatMap((block) => block.sentences.map(({ sentence }) => sentence))
    .filter((sentence) => !sentence.inFence && inRange(sentence.line) && KEYWORD.test(sentence.text))
    .filter(
      (sentence) =>
        !SEC7_RECORDS.some(
          (record) =>
            (record.coreLine === sentence.line && record.text.includes(sentence.text)) ||
            record.leadInLine === sentence.line
        )
    );
  assert.deepEqual(
    uncovered.map(({ line, text }) => `L${line}: ${text}`),
    []
  );
});

test("every keyword-free duty in section 7 has a record", () => {
  assert.deepEqual(
    keywordFreeLines.filter(
      (line) => !SEC7_RECORDS.some((record) => record.coreLine === line && !KEYWORD.test(record.text))
    ),
    []
  );
});

test("section 7 records stay inside section 7", () => {
  assert.deepEqual(
    SEC7_RECORDS.filter((record) => !inRange(record.coreLine)).map((record) => record.id),
    []
  );
});

test("ids are unique and agree with existing clause texts", () => {
  const ids = SEC7_RECORDS.map((record) => record.id);
  assert.deepEqual(
    ids.filter((id, index) => ids.indexOf(id) !== index),
    []
  );
  for (const record of SEC7_RECORDS) {
    const clause = CLAUSE_MATRIX.find((candidate) => candidate.clauseId === record.id);
    if (clause) {
      // One rule for a Core run-in heading ("**Assertions and proofs.** ..."), shared with Sections 5 to 6 and 8:
      // the heading stays in the text. A matrix row quotes Core's bytes, so it may carry the heading's closing
      // bold marker; a record carries the heading without emphasis. Both are compared after the same markdown
      // normalization, so a differing word still fails and the verbatim test still reads the row's raw bytes.
      assert.equal(normalizeSpecText(record.text), normalizeSpecText(clause.text), record.id);
    }
  }
});
