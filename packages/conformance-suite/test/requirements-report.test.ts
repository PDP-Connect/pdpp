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
import { clauseFragments, makeSpecLocator, normalizeSpecText } from "../src/requirements/spec-scan.ts";
import { ALL_CASES, SUITE } from "../src/suite.ts";

const SYNTHETIC_FAILURE = /synthetic failure/u;
const MISSING_CITATION = /not found in the spec/u;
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
  assert.equal(
    rollUpClauseResult({
      caseOutcomes: ["unsupported"],
      observable: "black-box-http",
      conditional: true,
      partial: true,
    }).result,
    "skip"
  );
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

test("roll-up exempts a fully covered conditional clause when its condition is absent", () => {
  const supportedOnlyWhenApplicable = { observable: "black-box-http", conditional: true } as const;
  assert.equal(
    rollUpClauseResult({ ...supportedOnlyWhenApplicable, caseOutcomes: ["unsupported"] }).result,
    "not-applicable"
  );
  assert.equal(roll(["unsupported"]).result, "skip");
  assert.equal(roll(["not-run"]).result, "not-tested");
});

test("roll-up leaves missing, skipped, or unsupported alternate proofs incomplete", () => {
  assert.equal(roll(["pass", "skip"]).result, "skip");
  assert.equal(roll(["skip"]).result, "skip");
  assert.equal(roll(["pass", "not-tested"]).result, "not-tested");
  assert.equal(roll(["pass", "unsupported"]).result, "skip");
  assert.equal(roll(["pass", "not-run"]).result, "pass");
});

test("an advisory remains visible for a SHOULD clause", () => {
  assert.equal(
    rollUpClauseResult({ caseOutcomes: ["advisory"], observable: "black-box-http", level: "should" }).result,
    "advisory"
  );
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
const run = { startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:00:01.000Z", timestampsFixed: false };

function reportWith(outcomeOf: (caseId: string) => CaseResult["outcome"]) {
  const cases: CaseResult[] = ALL_CASES.map((c) => ({
    caseId: c.caseId,
    ...(c.requirementId === undefined ? { clauseId: c.clauseId } : { requirementId: c.requirementId }),
    outcome: outcomeOf(c.caseId),
    assertion: c.assertion,
    ...(outcomeOf(c.caseId) === "fail" ? { detail: "synthetic failure" } : {}),
  }));
  return buildReport({ suite: SUITE, target: { ...target, roles: [...target.roles] }, run, cases });
}

test("headline: every case passing still exits 2 while a MUST clause is partial, skipped or untested", () => {
  const report = reportWith(() => "pass");
  // Every Section 9 requirement that has a case passes...
  assert.ok(
    report.requirements.every((r) => r.outcome === "pass" || r.outcome === "not-tested" || r.requirement.retired)
  );
  // ...yet clause-level evidence is incomplete, so the headline must not claim completion.
  const incomplete = report.summary.incompleteMustClauses.map((c) => c.clauseId);
  assert.ok(incomplete.includes("8.15-5"), "8.15-5 is acknowledged-partial and must block completion");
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
  assert.ok(section.includes("Executable coverage counts cases only."));
  assert.ok(section.includes("| — | — | — | No review evidence attached. | — | — | — |"));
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
    const heading = lines.slice(0, e.specLine).findLast((raw) => raw.startsWith("## "));
    assert.ok(heading?.startsWith(e.section === "A" ? "## Appendix A" : `## ${e.section}.`), e.clauseId);
  }
});

test("section citations disambiguate repeated text and reject quotations from another section", () => {
  const text = "Clients MUST keep the value.";
  const locate = makeSpecLocator(["## 2. First", text, "## 3. Second", text, "## Appendix A", text].join("\n"));
  assert.deepEqual([locate(text, "2"), locate(text, "3"), locate(text, "A")], [2, 4, 6]);

  const [seed] = CLAUSE_MATRIX;
  assert.ok(seed);
  assert.throws(
    () =>
      buildRequirementsReport(
        reportWith(() => "pass"),
        SPEC,
        [{ ...seed, clauseId: "99.0-test" }]
      ),
    MISSING_CITATION
  );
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
  const clause = out.must.find((e) => e.clauseId === "4.4-11");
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

test("per-clause results distinguish an unclaimed role from missing proof within a claimed role", () => {
  const report = buildReport({ suite: SUITE, target: { ...target, roles: ["resource-server"] }, run, cases: [] });
  const clauses = buildRequirementsReport(report, SPEC);
  const unclaimed = clauses.must.find((entry) => entry.clauseId === "6.3-1");
  const missing = clauses.must.find((entry) => entry.clauseId === "4.4-11");
  assert.equal(unclaimed?.result, "not-applicable");
  assert.deepEqual(unclaimed?.applicableByRole, []);
  assert.equal(missing?.result, "not-tested");
  assert.ok(missing?.cases.some((entry) => entry.outcome === "not-tested"));
});

test("a passing AS case cannot satisfy a different claimed role on the same clause", () => {
  const allPass = buildRequirementsReport(
    reportWith(() => "pass"),
    SPEC
  );
  const roleResults = allPass.must.find((entry) => entry.clauseId === "5.8-4")?.applicableByRole;
  assert.equal(roleResults?.find(({ role }) => role === "authorization-server")?.result, "pass");
  assert.equal(roleResults?.find(({ role }) => role === "client")?.result, "not-tested");
});

test("a failed clause omitted by Section 9 is visible in the headline and exits 1", () => {
  const standalone = "5.4-5/client-does-not-override-display-descriptions";
  const report = reportWith((id) => (id === standalone ? "fail" : "pass"));
  assert.deepEqual(report.summary.failedRequirements, []);
  assert.equal(report.clauseCases.find(({ caseId }) => caseId === standalone)?.outcome, "fail");
  assert.ok(report.summary.failedMustClauses.includes("5.4-5"));
  assert.equal(exitCodeFor(report), 1);
});
