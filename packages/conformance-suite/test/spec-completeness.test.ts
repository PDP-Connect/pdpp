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
import type { ClauseEntry } from "../src/requirements/matrix.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import * as completeness from "../src/requirements/spec-completeness.ts";
import { checkNormativeCompleteness } from "../src/requirements/spec-completeness.ts";
import {
  everyKeywordQuoted,
  hasKeywordFamily,
  leadInGaps,
  makeSpecLocator,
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

describe("normative citation occurrences", () => {
  function clause(text: string, index: number, specAnchor = "#section"): ClauseEntry {
    return {
      clauseId: `7.1-${index + 1}`,
      requirementIds: [],
      role: ["authorization-server"],
      level: "must",
      specAnchor,
      text,
      applicability: "always",
      observable: "review-only",
      caseIds: [],
    };
  }

  function missing(text: string, ...quotes: string[]): number {
    const spec = `## 7. Section {#section}\n\n${text}`;
    const clauses = quotes.map((quote, index) => clause(quote, index));
    return checkNormativeCompleteness(spec, clauses)[0]?.must.unquoted.length ?? -1;
  }

  it("gives no coverage to identical rows whose report links are ambiguous", () => {
    const quote = "The AS MUST keep the original.";
    const spec = `## 7. Section {#section}\n\n${quote}\n\n${quote}`;
    const entries = [clause(quote, 0), clause(quote, 1)];
    const locate = makeSpecLocator(spec);
    assert.ok(entries.every((entry) => locate(entry.text, "7", entry.specAnchor) === undefined));
    assert.deepEqual(
      checkNormativeCompleteness(spec, entries)
        .flatMap(({ must }) => must.unquoted)
        .map(({ line }) => line),
      [3, 5]
    );
  });

  it("accounts for the same occurrences as the report when later fragments repeat", () => {
    const quote = "The AS MUST keep the original.";
    const first = `${quote} First instance.`;
    const intro = "A published rule applies.";
    const spec = `## 7. Section {#section}\n\n${intro}\n\n${first}\n\n${quote} Second instance.`;
    const elided = clause(`${intro} [...] ${quote}`, 1);
    assert.equal(makeSpecLocator(spec)(elided.text, "7", elided.specAnchor), 3);
    const entries = [clause(first, 0), elided];
    assert.deepEqual(
      checkNormativeCompleteness(spec, entries)
        .flatMap(({ must }) => must.unquoted)
        .map(({ line }) => line),
      [7]
    );
  });

  it("two citations under Requests cannot account for a statement under Minima", () => {
    const quote = "The AS MUST keep the original.";
    const spec = `## 7. Section {#section}\n\n### Requests {#requests}\n\n${quote}\n\n### Minima {#minima}\n\n${quote}`;
    const first = clause(quote, 0, "#requests");
    const sameScope = checkNormativeCompleteness(spec, [first, clause(quote, 1, "#requests")]);
    assert.deepEqual(
      sameScope.flatMap(({ must }) => must.unquoted).map(({ line }) => line),
      [9]
    );
    const splitScope = checkNormativeCompleteness(spec, [first, clause(quote, 1, "#minima")]);
    assert.deepEqual(
      splitScope.flatMap(({ must }) => must.unquoted),
      []
    );
  });

  it("cannot assemble a single quote across two physical sections with the same number", () => {
    const first = "The AS MUST keep the original.";
    const second = "The AS MUST preserve the copy.";
    const spec = `## 7. First {#first}\n\n${first}\n\n## 7. Second {#second}\n\n${second}`;
    const checked = checkNormativeCompleteness(spec, [clause(`${first} [...] ${second}`, 0, "#first")]);
    assert.deepEqual(
      checked.flatMap(({ must }) => must.unquoted).map(({ line }) => line),
      [3, 7]
    );
  });

  it("counts one fragment occurrence only once even when its text repeats", () => {
    const sentence = "The AS MUST keep the original.";
    assert.equal(
      missing(
        `${sentence}

${sentence}`,
        sentence
      ),
      2
    );
    assert.equal(missing("The AS MUST keep the original and MUST keep the original.", "MUST keep the original"), 1);
  });

  it("counts several obligations when the citation physically spans them", () => {
    const first = "The AS MUST keep the original.";
    const second = "The AS MUST keep the copy.";
    assert.equal(missing(`${first} ${second}`, `${first} ${second}`), 0);
    assert.equal(missing(first, "The AS [...] MUST keep [...] the original."), 0);
    assert.equal(missing(first, "the original. [...] MUST keep"), 1);
  });

  it("finds ordered placements even when the first option blocks another citation", () => {
    const text = "First: The AS MUST keep a copy. The AS MUST keep a copy. The AS MUST keep a copy.";
    const pair = "The AS MUST keep a copy. The AS MUST keep a copy.";
    assert.equal(missing(text, pair, "First: The AS MUST keep a copy."), 0);
  });

  it("accounts for requested and minimum time bounds separately in locked Core", () => {
    for (const [removed, line] of [
      ["6.11-18", 1202],
      ["6.15-19", 1262],
    ] as const) {
      const remaining = CLAUSE_MATRIX.filter(({ clauseId }) => clauseId !== removed);
      const unquoted = checkNormativeCompleteness(SPEC, remaining)
        .flatMap(({ must }) => must.unquoted)
        .filter(({ text }) => text === "The AS MUST NOT convert or round a bound.");
      assert.deepEqual(
        unquoted.map((sentence) => sentence.line),
        [line]
      );
    }
  });

  it("assigns independent citations across more than ten indistinguishable occurrences", () => {
    const statement = "The AS MUST keep the original.";
    const entries = Array.from({ length: 12 }, () => statement);
    assert.equal(missing(entries.join(" "), ...entries.slice(1)), 1);
    assert.equal(missing(entries.join(" "), ...entries), 0);
  });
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

test("assessment inventory keeps non-keyword duties without runnable cases and retired history", () => {
  const build = (completeness as Record<string, unknown>).buildAssessmentInventory;
  assert.equal(typeof build, "function", "assessment inventory is a separate projection");
  const only = REQUIREMENTS.filter(({ id }) => ["CL-28", "AS-13", "AS-17"].includes(id));
  const selected = CLAUSE_MATRIX.filter(({ requirementIds }) => requirementIds.some((id) => id === "CL-28" || id === "AS-13"));
  assert.ok(only.some(({ id, statement }) => id === "CL-28" && !hasKeywordFamily(statement, "must")));
  assert.ok(selected.some(({ requirementIds, text }) => requirementIds.includes("AS-13") && !hasKeywordFamily(text, "must")));
  const fixture = selected.map((clause) => ({ ...clause, caseIds: [] }));
  const make = build as (clauses: readonly ClauseEntry[], requirements: typeof only) => {
    duties: readonly { role: string; clauseId?: string; requirementIds: readonly string[]; caseIds: readonly string[] }[];
    retired: readonly { id: string; role: string }[];
  };
  const inventory = make(fixture, only);
  assert.ok(inventory.duties.some((item) => item.role === "client" && item.requirementIds.includes("CL-28") && item.caseIds.length === 0));
  const authored = fixture.filter(({ requirementIds }) => requirementIds.includes("AS-13"));
  assert.ok(authored.length > 1, "fixture must distinguish cited portions");
  for (const clause of authored) {
    assert.ok(inventory.duties.some((item) => item.role === "authorization-server" && item.clauseId === clause.clauseId && item.requirementIds.includes("AS-13")));
  }
  assert.deepEqual(inventory.retired.map(({ id, role }) => ({ id, role })), [{ id: "AS-17", role: "authorization-server" }]);
  assert.ok(!inventory.duties.some((item) => item.requirementIds.includes("AS-17")));
  const synthetic = [
    { ...fixture[0]!, clauseId: "9.99-1", role: ["client", "authorization-server"] as const, requirementIds: ["CL-28"] },
    { ...fixture[0]!, clauseId: "9.99-2", role: ["client"] as const, requirementIds: ["CL-28"] },
  ];
  assert.deepEqual(make(synthetic, only).duties.map(({ role, clauseId }) => [role, clauseId]), [
    ["client", "9.99-1"], ["authorization-server", "9.99-1"], ["client", "9.99-2"], ["authorization-server", undefined],
  ]);
});
