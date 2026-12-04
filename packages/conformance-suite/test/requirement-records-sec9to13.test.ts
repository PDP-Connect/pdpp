// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { REQUIREMENTS } from "../src/requirements/catalog.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { SEC9TO13_RECORDS } from "../src/requirements/records/sec9to13.ts";
import { keywordSpans, scanSection9, scanSpecSentences } from "../src/requirements/spec-scan.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const spec = readFileSync(new URL("../spec/spec-core.md", import.meta.url), "utf8");
const numberedLines = [2514, 2515, 2516, 2517, 2518, 2519, 2520, 2521, 2522, 2523, 2524, 2525, 2526, 2527, 2528, 2532, 2534, 2535, 2536, 2537, 2538, 2539, 2540, 2541, 2542, 2543, 2544, 2545, 2546, 2547, 2548, 2549, 2550, 2551, 2552, 2553, 2554, 2555, 2556, 2557, 2558, 2559, 2560, 2561, 2562, 2563];

test("records are sound", () => {
  assert.deepEqual(SEC9TO13_RECORDS.flatMap((record) => requirementRecordProblems(spec, record)), []);
});

test("keyword sentences are covered", () => {
  const missing = scanSpecSentences(spec).filter((s) => s.line >= 2504 && s.line <= 3254 && !s.inFence &&
    (keywordSpans(s.text, "must").length || keywordSpans(s.text, "should").length) &&
    !SEC9TO13_RECORDS.some((r) => (r.coreLine === s.line && r.text.includes(s.text)) || r.leadInLine === s.line));
  assert.deepEqual(missing.map((s) => `L${s.line}: ${s.text}`), []);
});

test("numbered duties are covered", () => {
  const items = scanSection9(spec).items.filter((item) => !REQUIREMENTS.find((r) => r.id === item.id)?.retired);
  const required = new Set([...numberedLines, ...items.map((item) => item.line)]);
  assert.deepEqual([...required].filter((line) => !SEC9TO13_RECORDS.some((r) => r.coreLine === line)), []);
});

test("ids are unique and preserve existing token case text", () => {
  assert.equal(new Set(SEC9TO13_RECORDS.map((r) => r.id)).size, SEC9TO13_RECORDS.length);
  for (const record of SEC9TO13_RECORDS) {
    const existing = TOKEN_LIFECYCLE_CASES.find((item) => item.requirement.id === record.id);
    if (existing) assert.equal(record.text, existing.requirement.text, record.id);
  }
});
