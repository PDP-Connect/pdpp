// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Deterministic completeness check: every RFC 2119 MUST-family sentence of
// spec-core.md is quoted by a matrix clause or sits on the explicit exclusion
// list. The scan is independent of the matrix, so a sentence nobody transcribed
// is found here rather than discovered by a reader.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it, test } from "node:test";
import { fileURLToPath } from "node:url";
import { REQUIREMENTS } from "../src/requirements/catalog.ts";
import { SPEC_RECOMMENDATION_EXCLUSIONS, SPEC_SENTENCE_EXCLUSIONS } from "../src/requirements/exclusions.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { checkNormativeCompleteness } from "../src/requirements/spec-completeness.ts";
import {
  everyKeywordQuoted,
  hasKeywordFamily,
  leadInGaps,
  normalizeSpecText,
  scanLeadIns,
  scanSection9,
  scanSpecSentences,
} from "../src/requirements/spec-scan.ts";

const PATTERN_BETA_ITEM = /beta item/u;

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SPEC = readFileSync(join(REPO_ROOT, "packages/conformance-suite/spec/spec-core.md"), "utf8");
const CLAUSE_TEXTS = CLAUSE_MATRIX.map((clause) => clause.text);
const CONFORMANCE_SECTION = "9";
const ROLE_PREFIXES = ["AS", "RS", "CL"] as const;

const sentences = scanSpecSentences(SPEC);
const mustSentences = sentences.filter((s) => s.family === "must" && s.section !== CONFORMANCE_SECTION);
const shouldSentences = sentences.filter(
  (s) => s.section !== CONFORMANCE_SECTION && hasKeywordFamily(s.text, "should")
);
const coverage = checkNormativeCompleteness(SPEC, CLAUSE_MATRIX);

test("every MUST-family sentence in spec-core.md is quoted by a matrix clause or excluded", (t) => {
  const unmapped = coverage
    .flatMap((section) => section.must.unquoted)
    .map((s) => `L${s.line} (section ${s.section}): ${s.text}`);
  t.diagnostic(`MUST-family sentences outside Section 9: ${mustSentences.length}; unmapped: ${unmapped.length}`);
  assert.deepEqual(
    unmapped,
    [],
    `MUST-family sentences with no matrix clause and no exclusion:\n${unmapped.join("\n")}`
  );
});

test("every list item under a MUST lead-in is quoted by the clause that keeps the lead-in", () => {
  const gaps = leadInGaps(SPEC, CLAUSE_TEXTS);
  assert.deepEqual(gaps, [], `List items governed by a MUST lead-in but missing from the matrix:\n${gaps.join("\n")}`);
});

test("a clause that keeps the MUST lead-in but elides a list item fails the lead-in check", () => {
  const elided = CLAUSE_MATRIX.map((clause) =>
    clause.clauseId === "8.15-5" ? clause.text.replace(" [...] `Cache-Control: private, no-store`", "") : clause.text
  );
  assert.notEqual(elided.join("\n"), CLAUSE_TEXTS.join("\n"), "the doctored clause must differ");
  const gaps = leadInGaps(SPEC, elided);
  assert.ok(
    gaps.some((gap) => gap.includes("Cache-Control: private, no-store")),
    `expected the dropped item to be reported, got: ${gaps.join(" | ")}`
  );
  // The sentence-level check alone cannot see it: the MUST keyword is still quoted.
  assert.ok(everyKeywordQuoted("Direct response MUST include:", elided));
});

describe("lead-in scan handles the list layouts Markdown allows", () => {
  const gapsFor = (spec: string, clause: string) => leadInGaps(spec, [clause]);

  it("binds a list separated from its lead-in by a blank line", () => {
    const spec = "## 5. X\n\nThe response MUST include:\n\n- alpha item\n- beta item\n";
    assert.equal(scanLeadIns(spec).length, 1);
    assert.deepEqual(gapsFor(spec, "The response MUST include: [...] alpha item [...] beta item"), []);
    assert.equal(gapsFor(spec, "The response MUST include: [...] alpha item").length, 1);
  });

  it("binds a lead-in wrapped over several lines", () => {
    const spec = "## 5. X\n\nThe response MUST include\nthe following members:\n- alpha item\n";
    const [found] = scanLeadIns(spec);
    assert.equal(found?.leadIn, "The response MUST include the following members:");
    assert.equal(gapsFor(spec, "The response MUST include the following members:").length, 1);
  });

  it("binds wrapped items and blank lines between items", () => {
    const spec = "## 5. X\n\nThe response MUST include:\n\n- alpha item that\n  wraps here\n\n- beta item\n";
    const [found] = scanLeadIns(spec);
    assert.deepEqual(
      found?.items.map((i) => i.text),
      ["alpha item that wraps here", "beta item"]
    );
    const gaps = gapsFor(spec, "The response MUST include: [...] alpha item that wraps here");
    assert.equal(gaps.length, 1);
    assert.match(gaps[0] ?? "", PATTERN_BETA_ITEM);
  });

  it("binds a numbered list", () => {
    const spec = "## 5. X\n\nThe server MUST:\n\n1. do the first thing\n2. do the second thing\n";
    assert.equal(scanLeadIns(spec)[0]?.items.length, 2);
    assert.equal(gapsFor(spec, "The server MUST: [...] do the first thing").length, 1);
  });

  it("does not bind a list that a heading or paragraph separates from the lead-in", () => {
    const spec = "## 5. X\n\nThe response MUST include:\n\nUnrelated paragraph.\n\n- not governed\n";
    assert.equal(scanLeadIns(spec).length, 0);
  });

  it("finds the real blank-line-separated lead-in at spec-core.md 868", () => {
    assert.ok(scanLeadIns(SPEC).some((l) => l.line === 868 && l.items.length === 2));
  });
});

test("every exclusion still matches exactly one MUST-family sentence", () => {
  const stale = SPEC_SENTENCE_EXCLUSIONS.filter(
    (e) => mustSentences.filter((s) => s.text.startsWith(normalizeSpecText(e.startsWith))).length !== 1
  ).map((e) => e.startsWith);
  assert.deepEqual(stale, [], `Exclusions that match zero or several sentences: ${stale.join(" | ")}`);
  assert.ok(SPEC_SENTENCE_EXCLUSIONS.every((e) => e.reason.trim().length > 0));
});

test("every numbered Section 9 item maps to a catalogue requirement", () => {
  const unmapped: string[] = [];
  const conformance = scanSection9(SPEC);
  for (const prefix of ROLE_PREFIXES) {
    const items = conformance.items.filter((item) => item.id.startsWith(`${prefix}-`));
    const catalogued = REQUIREMENTS.filter((r) => r.id.startsWith(`${prefix}-`));
    if (items.length !== catalogued.length) {
      unmapped.push(`${prefix}: spec has ${items.length} items, catalog.ts has ${catalogued.length}`);
    }
    for (const [index, { id, text }] of items.entries()) {
      const requirement = catalogued.find((r) => r.specItem === index + 1);
      if (!requirement || requirement.id !== id) {
        unmapped.push(`${id}: no corresponding catalogue entry (${text.slice(0, 60)})`);
        continue;
      }
      const startsShould = text.startsWith("SHOULD ");
      if (startsShould && requirement.level !== "should") {
        unmapped.push(`${requirement.id}: spec item is SHOULD but catalogue says ${requirement.level}`);
      }
      if (!startsShould && hasKeywordFamily(text, "must") && requirement.level !== "must") {
        unmapped.push(
          `${requirement.id}: spec item carries a MUST-family keyword but catalogue says ${requirement.level}`
        );
      }
    }
  }
  assert.deepEqual(unmapped, [], `Section 9 items not transcribed in catalog.ts:\n${unmapped.join("\n")}`);
});

test("each Core recommendation is accounted for in its own section, including mixed-level sentences", () => {
  for (const prefix of SPEC_RECOMMENDATION_EXCLUSIONS) {
    assert.equal(shouldSentences.filter((s) => s.text.startsWith(prefix)).length, 1, prefix);
  }
  const missing = coverage.flatMap((section) => section.should.unquoted);
  assert.deepEqual(
    missing.map((s) => [s.line, s.text]),
    []
  );
});
