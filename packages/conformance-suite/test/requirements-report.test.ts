// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The clause roll-up and the per-requirement report.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { renderMarkdown } from "../src/report/markdown.ts";
import type { ClauseCaseOutcome, ClauseResult } from "../src/report/requirements.ts";
import { buildRequirementsReport, readSpecText, rollUpClauseResult } from "../src/report/requirements.ts";
import type { CaseResult } from "../src/report/result.ts";
import { buildReport, exitCodeFor } from "../src/report/result.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import type { Observable } from "../src/requirements/matrix.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { clauseFragments, clauseSection, makeSpecLocator, normalizeSpecText } from "../src/requirements/spec-scan.ts";
import { ALL_CASES, SUITE } from "../src/suite.ts";

const SYNTHETIC_FAILURE = /synthetic failure/u;
const MISSING_CITATION = /Clause 3\.0-test text is not found in section 3/u;
const SECTION_HEADING = /^## (?:(?<number>\d+)\.|Appendix (?<appendix>[A-Z])\b)/u;
const roll = (
  caseOutcomes: readonly ClauseCaseOutcome[],
  observable: Observable = "black-box-http",
  gapNote?: string,
  partial = false
) => rollUpClauseResult({ caseOutcomes, observable, ...(gapNote ? { gapNote } : {}), ...(partial ? { partial } : {}) });

test("roll-up: a failing case fails the clause, even when others pass or the clause is review-only", () => {
  assert.equal(roll(["pass", "fail"]).result, "fail");
  assert.equal(roll(["fail", "skip", "unsupported"]).result, "fail");
  assert.equal(roll(["fail"], "review-only").result, "fail");
});

test("roll-up: all passing, including advisory, is a pass", () => {
  assert.equal(roll(["pass"]).result, "pass");
  assert.equal(roll(["pass", "advisory"]).result, "pass");
  assert.equal(roll(["advisory"]).result, "pass");
});

test("roll-up: a partial clause never reaches pass, but can still fail", () => {
  assert.deepEqual(roll(["pass"], "black-box-http", "the expiry half is untested", true), {
    result: "partial",
    reason: "the expiry half is untested",
  });
  assert.equal(roll(["pass", "advisory"], "black-box-http", undefined, true).result, "partial");
  assert.equal(roll(["pass", "skip"], "black-box-http", "gap", true).result, "skip");
  assert.equal(roll(["pass", "fail"], "black-box-http", "gap", true).result, "fail");
  assert.equal(roll(["unsupported"], "black-box-http", "gap", true).result, "not-applicable");
});

test("roll-up: review-only without a failure is untestable and carries its gap note", () => {
  assert.deepEqual(roll([], "review-only", "internal ordering"), { result: "untestable", reason: "internal ordering" });
  assert.equal(roll(["pass"], "review-only").result, "untestable");
});

test("roll-up: no case is not-tested and carries its gap note", () => {
  assert.deepEqual(roll([], "black-box-http", "needs a blob fixture"), {
    result: "not-tested",
    reason: "needs a blob fixture",
  });
  assert.equal(roll([], "client-capture").result, "not-tested");
});

test("roll-up: only unsupported or not-run cases is not-applicable", () => {
  assert.equal(roll(["unsupported"]).result, "not-applicable");
  assert.equal(roll(["unsupported", "not-run"]).result, "not-applicable");
  assert.equal(roll(["not-run"]).result, "not-applicable");
});

test("roll-up: a case that could not run never reads as a pass", () => {
  assert.equal(roll(["pass", "skip"]).result, "skip");
  assert.equal(roll(["skip"]).result, "skip");
  assert.equal(roll(["pass", "not-tested"]).result, "skip");
});

test("roll-up: unsupported beside evidence is ignored", () => {
  assert.equal(roll(["pass", "unsupported"]).result, "pass");
  assert.equal(roll(["pass", "not-run"]).result, "pass");
});

test("roll-up: blank notes cannot hide the default partial reason", () => {
  assert.deepEqual(roll(["pass"], "black-box-http", "   ", true), {
    result: "partial",
    reason: "The cases exercise only part of this clause.",
  });
});

test("roll-up: environmental skip does not report the partial coverage gap as its cause", () => {
  assert.deepEqual(roll(["unsupported", "advisory", "skip"], "client-capture", "missing evidence by design", true), {
    result: "skip",
  });
});

const SPEC = readSpecText();
const target = {
  id: "synthetic",
  version: "1",
  baseUrl: "http://localhost",
  roles: ["authorization-server", "resource-server", "client"] as const,
};
const run = { startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:00:01.000Z", reproducible: false };

function reportWith(outcomeOf: (caseId: string) => CaseResult["outcome"]) {
  const cases: CaseResult[] = ALL_CASES.map((c) => ({
    caseId: c.caseId,
    requirementId: c.requirementId,
    outcome: outcomeOf(c.caseId),
    assertion: c.assertion,
    ...(outcomeOf(c.caseId) === "fail" ? { detail: "synthetic failure" } : {}),
  }));
  return buildReport({ suite: SUITE, target: { ...target, roles: [...target.roles] }, run, cases });
}

test("headline: every case passing still exits 2 while a MUST clause is partial, skipped or untested", () => {
  const report = reportWith(() => "pass");
  // Every Section 9 requirement that has a case passes...
  assert.ok(report.requirements.every((r) => r.outcome === "pass" || r.outcome === "not-tested"));
  // ...yet clause-level evidence is incomplete, so the headline must not claim completion.
  const incomplete = report.summary.incompleteMustClauses.map((c) => c.clauseId);
  assert.ok(incomplete.includes("8.12-2"), "8.12-2 is acknowledged-partial and must block completion");
  assert.equal(report.summary.allApplicableMustsTestedAndPassed, false);
  assert.equal(exitCodeFor(report), 2);
});

test("headline: a failing requirement exits 1 regardless of clause completion", () => {
  const report = reportWith((id) => (id === "RS-1/get-blob-bytes" ? "fail" : "pass"));
  assert.equal(exitCodeFor(report), 1);
});

test("headline: 'has a case' and 'rolls up to pass' are separate numbers", () => {
  const report = reportWith(() => "pass");
  const { mustWithCase, mustClausesPassed, mustTotal } = report.clauseCoverage;
  assert.ok(mustClausesPassed < mustWithCase, "partial clauses have a case but do not pass");
  assert.ok(mustWithCase < mustTotal);
});

test("Markdown keeps case presence separate from passing clause evidence", () => {
  const report = reportWith(() => "pass");
  const { mustWithCase, mustTotal, mustClausesPassed } = report.clauseCoverage;
  assert.ok(mustClausesPassed < mustWithCase);
  const markdown = renderMarkdown(report);
  assert.ok(markdown.includes(`${mustWithCase}/${mustTotal} MUST-level clauses have at least one case`));
  assert.ok(markdown.includes(`and ${mustClausesPassed} roll up to pass`));
});

test("Markdown names an uncovered MUST that is absent from the requirement table", () => {
  const report = {
    ...reportWith(() => "pass"),
    unmappedMustClauses: [{ clauseId: "synthetic-gap", gapNote: "Fixture evidence missing" }],
  };
  const markdown = renderMarkdown(report);
  const section = markdown.slice(markdown.indexOf("### Uncovered MUST clauses under no Section 9 item"));
  assert.ok(section.includes("- `synthetic-gap`: Fixture evidence missing"));
});

test("Markdown reports zero coverage denominators as not applicable", () => {
  const report = reportWith(() => "pass");
  const markdown = renderMarkdown({
    ...report,
    coverage: [],
    clauseCoverage: {
      ...report.clauseCoverage,
      mustWithCase: 0,
      mustTotal: 0,
      mustClausesPassed: 0,
      total: 0,
    },
  });
  assert.ok(markdown.includes("Coverage (tested/applicable): 0/0 (n/a)"));
  assert.ok(markdown.includes("0/0 MUST-level clauses have at least one case (n/a)"));
  assert.ok(!markdown.includes("NaN"));
});

test("Markdown states that no human review evidence is attached", () => {
  const report = reportWith(() => "pass");
  const markdown = renderMarkdown({ ...report, reviewEvidence: [] });
  const reviewEvidence = markdown.indexOf("## Review evidence");
  assert.ok(reviewEvidence > markdown.indexOf("## Coverage"));
  const section = markdown.slice(reviewEvidence);
  assert.ok(section.includes("They do not create cases, change coverage, or count as tested."));
  assert.ok(section.includes("| — | — | No review evidence attached. | — | — | — |"));
});

test("the requirements report has one entry per MUST clause and one per SHOULD clause", () => {
  const out = buildRequirementsReport(
    reportWith(() => "pass"),
    SPEC
  );
  assert.deepEqual(
    out.must.map((e) => e.clauseId),
    CLAUSE_MATRIX.filter((c) => c.level === "must").map((c) => c.clauseId)
  );
  assert.deepEqual(
    out.should.map((e) => e.clauseId),
    CLAUSE_MATRIX.filter((c) => c.level === "should").map((c) => c.clauseId)
  );
  assert.ok(out.must.every((e) => e.level === "must") && out.should.every((e) => e.level === "should"));
  const total = (counts: Record<ClauseResult, number>) => Object.values(counts).reduce((a, b) => a + b, 0);
  assert.equal(total(out.summary.must), out.must.length);
  assert.equal(total(out.summary.should), out.should.length);
});

test("every entry's specLine is the line its clause text starts on", () => {
  const lines = SPEC.split("\n");
  for (const e of buildRequirementsReport(
    reportWith(() => "pass"),
    SPEC
  ).must) {
    const first = clauseFragments(e.text)[0] ?? "";
    const window = normalizeSpecText(lines.slice(e.specLine - 1, e.specLine + 7).join(" "));
    assert.ok(window.includes(first), `${e.clauseId} is not at spec-core.md line ${e.specLine}`);
  }
});

test("the header names the spec file, its SHA-256, the suite version, the target and the run time", () => {
  const out = buildRequirementsReport(
    reportWith(() => "pass"),
    SPEC
  );
  assert.equal(out.header.specFile, SPEC_SOURCE.path);
  assert.equal(out.header.specSha256, createHash("sha256").update(SPEC).digest("hex"));
  assert.equal(out.header.suiteVersion, SUITE.version);
  assert.equal(out.header.targetId, "synthetic");
  assert.equal(out.header.runAt, run.startedAt);
});

test("a failing case surfaces as a failing clause with the case detail", () => {
  const out = buildRequirementsReport(
    reportWith((id) => (id === "RS-7/expired-sync-cursor-reported-as-gone" ? "fail" : "pass")),
    SPEC
  );
  const clause = out.must.find((e) => e.clauseId === "4.3-2");
  assert.equal(clause?.result, "fail");
  assert.match(clause?.reason ?? "", SYNTHETIC_FAILURE);
  assert.equal(out.summary.must.fail, out.must.filter((e) => e.result === "fail").length);
});

test("an uncovered, observable clause is not-tested and a review-only clause is untestable", () => {
  const out = buildRequirementsReport(
    reportWith(() => "pass"),
    SPEC
  );
  const byId = new Map(out.must.map((e) => [e.clauseId, e]));
  assert.equal(byId.get("12.4-3")?.result, "not-tested");
  assert.equal(byId.get("12.4-1")?.result, "untestable");
  assert.ok(byId.get("12.4-1")?.reason);
});

test("section citations disambiguate repeated text and fail closed on drift", () => {
  const text = "Clients MUST keep the value.";
  const spec = ["## 2. First", text, "## 3. Second", text, "## Appendix A", text].join("\n");
  const [seed] = CLAUSE_MATRIX;
  assert.ok(seed);
  const clauses = ["2", "3", "A"].map((section) => ({
    ...seed,
    clauseId: `${section}.0-test`,
    text,
    level: "must" as const,
  }));
  const out = buildRequirementsReport(
    reportWith(() => "pass"),
    spec,
    clauses
  );
  assert.deepEqual(
    out.must.map((entry) => entry.specLine),
    [2, 4, 6]
  );
  const [, secondClause] = clauses;
  assert.ok(secondClause);
  assert.throws(
    () =>
      buildRequirementsReport(
        reportWith(() => "pass"),
        `## 2. First\n${text}\n## 3. Second\nMissing.`,
        [secondClause]
      ),
    MISSING_CITATION
  );
});

test("an elided clause cannot quote a fragment from another section", () => {
  const first = "Clients MUST keep the value.";
  const second = "Servers MUST return a checkpoint.";
  const [seed] = CLAUSE_MATRIX;
  assert.ok(seed);
  const clause = { ...seed, clauseId: "3.0-test", text: `${first} [...] ${second}`, level: "must" as const };
  const report = reportWith(() => "pass");
  const spec = `## 3. First\n${first}\n## 4. Second\n${second}`;
  assert.throws(() => buildRequirementsReport(report, spec, [clause]), MISSING_CITATION);
  assert.equal(buildRequirementsReport(report, `## 3. First\n${first}\n\n${second}`, [clause]).must[0]?.specLine, 2);
});

test("locator windows cannot cross a same-level heading, including unnumbered headings", () => {
  const locate = makeSpecLocator(
    "## 2. First\nClients MUST\n## Notes\nkeep the value.\n## Appendix A\nClients MUST\nkeep the value."
  );
  assert.equal(locate("Clients MUST ## Notes keep the value.", "2"), undefined);
  assert.equal(locate("keep the value.", "2"), undefined);
  assert.equal(locate("Clients MUST keep the value.", "A"), 6);
  assert.equal(locate("Clients MUST", "99"), undefined);
});

test("every real clause cites its own section", () => {
  const lines = SPEC.split("\n");
  const locate = makeSpecLocator(SPEC);
  for (const clause of CLAUSE_MATRIX) {
    const section = clauseSection(clause.clauseId);
    const line = locate(clause.text, section);
    assert.ok(line !== undefined, clause.clauseId);
    const heading = lines.slice(0, line).findLast((raw) => raw.startsWith("## "));
    const match = SECTION_HEADING.exec(heading ?? "");
    assert.equal(match?.groups?.number ?? match?.groups?.appendix, section, clause.clauseId);
  }
});
