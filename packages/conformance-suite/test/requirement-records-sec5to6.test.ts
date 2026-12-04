// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { SEC5TO6_RECORDS } from "../src/requirements/records/sec5to6.ts";
import { keywordSpans, normalizeSpecText, scanNormativeBlocks } from "../src/requirements/spec-scan.ts";

const MAY_WORD = /\bMAY\b/u;
const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const RANGE_START = 605;
const RANGE_END = 1324;
const inRange = (line: number) => line >= RANGE_START && line <= RANGE_END;

// Keyword-free list items the keyword scan misses: 1079-1081 take MUST from the
// lead-in at 1077; 1288-1299 take MUST from "Final owner review MUST also show" (1286).
const KEYWORD_FREE_LINES = [1079, 1080, 1081, 1288, 1289, 1290, 1291, 1292, 1293, 1294, 1295, 1296, 1297, 1298, 1299];
const keywordFree = KEYWORD_FREE_LINES.filter(inRange);

test("every record is sound against the locked Core text", () => {
  assert.ok(SEC5TO6_RECORDS.length > 0);
  const problems = SEC5TO6_RECORDS.flatMap((record) => requirementRecordProblems(spec, record));
  assert.deepEqual(problems, []);
});

test("every keyword sentence in the range has a record", () => {
  const uncovered: string[] = [];
  let seen = 0;
  for (const block of scanNormativeBlocks(spec)) {
    for (const { sentence } of block.sentences) {
      if (sentence.inFence || !inRange(sentence.line)) {
        continue;
      }
      const hasKeyword =
        keywordSpans(sentence.text, "must").length + keywordSpans(sentence.text, "should").length > 0 ||
        MAY_WORD.test(sentence.text);
      if (!hasKeyword) {
        continue;
      }
      seen += 1;
      const covered = SEC5TO6_RECORDS.some(
        (record) =>
          (record.coreLine === sentence.line && normalizeSpecText(record.text).includes(sentence.text)) ||
          record.leadInLine === sentence.line
      );
      if (!covered) {
        uncovered.push(`${sentence.line}: ${sentence.text}`);
      }
    }
  }
  assert.ok(seen > 0);
  assert.deepEqual(uncovered, []);
});

test("every keyword-free numbered duty has a record that names its lead-in", () => {
  for (const line of keywordFree) {
    const record = SEC5TO6_RECORDS.find((r) => r.coreLine === line);
    assert.ok(record, `no record for keyword-free line ${line}`);
    assert.ok(record.leadInLine !== undefined, `line ${line} needs a leadInLine`);
  }
});

test("ids are unique and no id names a different sentence than the clause inventory gives it", () => {
  const ids = SEC5TO6_RECORDS.map((r) => r.id);
  assert.deepEqual(
    ids.filter((id, i) => ids.indexOf(id) !== i),
    []
  );
  const wrong = SEC5TO6_RECORDS.flatMap((record) => {
    const clause = CLAUSE_MATRIX.find((c) => c.clauseId === record.id);
    return clause && !normalizeSpecText(record.text).includes(normalizeSpecText(clause.text)) ? [record.id] : [];
  });
  assert.deepEqual(wrong, []);
});

test("records stay inside the range", () => {
  assert.deepEqual(
    SEC5TO6_RECORDS.filter((r) => !inRange(r.coreLine)).map((r) => r.id),
    []
  );
});
