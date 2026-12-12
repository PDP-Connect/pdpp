// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The clause roll-up and the per-requirement report.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { renderMarkdown } from "../src/report/markdown.ts";
import type { ClauseCaseOutcome, ClauseResult } from "../src/report/requirements.ts";
import {
  assessClause,
  buildRequirementsReport,
  caseRole,
  readSpecText,
  rollUpClauseResult,
} from "../src/report/requirements.ts";
import type { CaseResult } from "../src/report/result.ts";
import { buildReport, exitCodeFor } from "../src/report/result.ts";
import type { Outcome } from "../src/report/roll-up.ts";
import { isUndecidedRollUp } from "../src/report/roll-up.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { INPUT, reason } from "../src/report/verdict.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { EVIDENCE_PROCEDURES, validateEvidenceProcedures } from "../src/requirements/evidence-plans.ts";
import type { Observable } from "../src/requirements/matrix.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { clauseFragments, makeSpecLocator, normalizeSpecText } from "../src/requirements/spec-scan.ts";
import { ALL_CASES, runAssessedSuite, SUITE } from "../src/suite.ts";
import { SUITE_SHA256 } from "../src/suite-identity.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { legacyRecord, selectedRow } from "./legacy-record-kit.ts";

const FAILING_CASE = /RS-7\/expired-sync-cursor-reported-as-gone/u;
const MISSING_CITATION = /not found in the spec/u;
/** A case of a role the target does not claim: it decides nothing and reads Not applicable with the role as its basis. */
const UNCLAIMED = "unclaimed";
type RolledCase = Outcome | typeof UNCLAIMED;
const reasonFor = (outcome: Outcome) => {
  switch (outcome) {
    case "warning":
      return reason.shouldDeparture("A SHOULD departure.");
    case "inconclusive":
      return reason.rerun("Run it again.");
    case "not-run":
      return reason.control("owner-review.approve", "Needs a control.");
    case "error":
      return reason.suiteError("The suite broke.");
    default:
      return;
  }
};
const caseFor = (found: RolledCase): ClauseCaseOutcome => {
  if (found === UNCLAIMED) {
    return { outcome: "not-applicable", basis: "role:resource-server" };
  }
  const why = reasonFor(found);
  return { outcome: found, ...(why && { reason: why }) };
};
const roll = (
  cases: readonly RolledCase[],
  observable: Observable = "black-box-http",
  gapNote?: string,
  level?: "must" | "should"
) =>
  rollUpClauseResult({
    cases: cases.map(caseFor),
    clauseId: "9.9-9",
    observable,
    ...(gapNote ? { gapNote } : {}),
    ...(level ? { level } : {}),
  });

test("roll-up: a failing case fails the clause, even when others pass or the clause is review-only", () => {
  assert.equal(roll(["pass", "fail"]).result, "fail");
  assert.equal(roll(["fail", "not-run", "not-run"]).result, "fail");
  assert.equal(roll(["fail"], "review-only").result, "fail");
});

test("roll-up: a failing case on a SHOULD clause is a Warning, which never blocks a claim", () => {
  const folded = roll(["fail"], "black-box-http", undefined, "should");
  assert.equal(folded.result, "warning");
  assert.deepEqual(
    folded.reasons.map(({ code }) => code),
    ["should-departure"]
  );
});

test("roll-up: a warning without a passing mandatory observation cannot establish conformance", () => {
  assert.equal(roll(["pass"]).result, "pass");
  assert.equal(roll(["pass", "warning"]).result, "pass");
  assert.equal(roll(["warning"]).result, "error");
  assert.deepEqual(
    roll(["warning"]).reasons.map(({ code }) => code),
    ["suite-error"]
  );
});

/** Every case of the clause reports the given outcome for its own role. */
const resultsFor = (clause: (typeof CLAUSE_MATRIX)[number], outcome: CaseResult["outcome"] = "pass") =>
  new Map(clause.caseIds.map((caseId) => [caseId, { outcome }] as const));

const clauseWith = (predicate: (c: (typeof CLAUSE_MATRIX)[number]) => boolean) => {
  const clause = CLAUSE_MATRIX.find(predicate);
  assert.ok(clause, "the matrix has no clause of the shape this test needs");
  return clause;
};

/** The clause decided nothing: one of Inconclusive, Not run, Error or Uncovered. */
const assertUndecided = (result: ClauseResult | undefined, message?: string) =>
  assert.ok(result !== undefined && isUndecidedRollUp(result), message ?? `${result} decided nothing`);

const asRoles = (clause: (typeof CLAUSE_MATRIX)[number]) =>
  new Set(clause.role.filter((r) => r === "authorization-server" || r === "resource-server" || r === "client"));

test("a sampled duty passes on its recorded cases and an observed failure still wins", async () => {
  const clause = clauseWith((candidate) => candidate.clauseId === "8.13-2");
  const cases = ALL_CASES.filter(({ caseId }) => clause.caseIds.includes(caseId));
  assert.equal(cases.length, 2);

  const clean = await runAssessedSuite(new SelfTestAdapter(), cases, {}, true);
  assert.ok(clean.assessment);
  // The formatter requires a clean revision for publication. Provide that identity for this test fixture.
  const report = shareableReport({
    ...clean.report,
    suite: { ...clean.report.suite, revision: "fixture", dirty: false },
  });
  const requirements = buildRequirementsReport(report, SPEC);
  const requirement = requirements.must.find(({ clauseId }) => clauseId === clause.clauseId);
  const record = selectedRow(clean.assessment.records.find(({ record: entry }) => entry.id === clause.clauseId));
  const exampleIds = [
    "RS-23/single-record-needs-explicit-instance-for-fan-in",
    "RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in",
  ];
  assert.equal(requirement?.result, "pass");
  assert.equal(legacyRecord(record).outcome, "pass");
  assert.deepEqual(
    record.testedOn?.map(({ caseId }) => caseId),
    exampleIds
  );
  assert.deepEqual(
    record.testedOn?.map(({ exchanges }) => exchanges.map(({ status }) => status)),
    [
      [200, 404, 400, 400],
      [200, 200, 404, 400, 400, 400, 400, 404, 200],
    ]
  );
  assert.deepEqual(record.testedOn?.[0]?.exchanges[0], {
    evidenceIndex: 1,
    operation: "GET /v1/streams/*/records/* (query: instance_id)",
    status: 200,
  });
  assert.deepEqual(requirement.testedOn, record.testedOn);
  assert.equal(record.sampleNote, "A pass means every tested example passed.");
  for (const rendered of [renderAssessmentMarkdown(clean.assessment), renderMarkdown(report)]) {
    assert.ok(rendered.includes("Tested on"));
    for (const caseId of exampleIds) {
      assert.ok(rendered.includes(caseId));
    }
  }

  const withoutSecond = await runAssessedSuite(new SelfTestAdapter(), cases.slice(0, 1), {}, true);
  assert.equal(
    legacyRecord(withoutSecond.assessment?.records.find(({ record: entry }) => entry.id === clause.clauseId)).outcome,
    "not-verified"
  );

  const faulted = await runAssessedSuite(
    new SelfTestAdapter(undefined, new Set(["allow-owner-fan-in-detail-without-instance"])),
    cases,
    {},
    true
  );
  const faultedRecord = faulted.assessment?.records.find(({ record: entry }) => entry.id === clause.clauseId);
  const faultedRequirement = buildRequirementsReport(faulted.report, SPEC).must.find(
    ({ clauseId }) => clauseId === clause.clauseId
  );
  assert.equal(legacyRecord(faultedRecord).outcome, "fail");
  assert.equal(faultedRequirement?.result, "fail");
});

test("a scoped review failure shows even when the executable slot is absent or inapplicable", () => {
  const clause = clauseWith((c) => c.clauseId === "6.10-1");
  const roles = asRoles(clause);
  const [role] = roles;
  assert.ok(role);
  const failed = new Map([[`${clause.clauseId}/${role}`, "fail"]]);
  const absent = assessClause(clause, new Map(), roles, failed);
  assert.equal(absent.result, "fail", "review fail with no executable case result");
  assert.equal(
    assessClause(clause, resultsFor(clause, "not-applicable"), roles, failed).result,
    "fail",
    "review fail with every executable case inapplicable"
  );
  assertUndecided(
    assessClause(clause, new Map(), roles, new Map([[`${clause.clauseId}/${role}`, "pass"]])).result,
    "a passing review still cannot close an absent executable slot"
  );
});

test("a failed scoped review fails a review-only clause; a passing review is reviewed, not a tested pass", () => {
  const clause = clauseWith((c) => c.observable === "review-only" && c.caseIds.length === 0);
  const roles = asRoles(clause);
  const [role] = roles;
  assert.ok(role);
  const key = `${clause.clauseId}/${role}`;
  const none = assessClause(clause, new Map(), roles);
  assertUndecided(none.result, "no review: nothing observed");
  assert.equal(assessClause(clause, new Map(), roles, new Map([[key, "fail"]])).result, "fail");
  assertUndecided(
    assessClause(clause, new Map(), roles, new Map([[key, "pass"]])).result,
    "a passing review is counted as reviewed by the readiness counts, not as a tested pass"
  );
  assertUndecided(
    assessClause(clause, new Map(), roles, new Map([[key, "pending"]])).result,
    "a pending review observes nothing"
  );
});

test("a partial clause with passing cases stays Not verified and names its open slot, but can still fail", () => {
  const clause = clauseWith(
    (c) =>
      c.level === "must" &&
      Object.values(c.partial ?? {}).some(({ scope }) => scope === "distinct") &&
      c.caseIds.length > 0 &&
      c.observable !== "review-only" &&
      EVIDENCE_PROCEDURES.find(({ clauseIds }) => clauseIds.includes(c.clauseId))?.method === "executable-coverage"
  );
  const [entry] = assessClause(clause, resultsFor(clause), asRoles(clause)).applicableByRole;
  assertUndecided(entry?.result);
  assert.ok(entry?.reasons.length, "an open slot names its reason");
  const failing = assessClause(clause, resultsFor(clause, "fail"), asRoles(clause));
  assert.equal(failing.result, "fail");
});

test("a mixed-evidence clause passes once its executable slot and its scoped review both pass", () => {
  const clause = clauseWith((c) => c.clauseId === "6.10-1");
  const roles = asRoles(clause);
  const [role] = roles;
  assert.ok(role);
  const pass = resultsFor(clause);
  assertUndecided(assessClause(clause, pass, roles).result, "no review: the review slot is open");
  assert.equal(assessClause(clause, pass, roles, new Map([[`${clause.clauseId}/${role}`, "pass"]])).result, "pass");
  assert.equal(assessClause(clause, pass, roles, new Map([[`${clause.clauseId}/${role}`, "fail"]])).result, "fail");
  assertUndecided(
    assessClause(clause, resultsFor(clause, "not-run"), roles, new Map([[`${clause.clauseId}/${role}`, "pass"]]))
      .result,
    "a review cannot close an open executable slot"
  );
});

test("an evidenced absent condition is Not applicable; a mix with passing cases passes; a failure is kept", () => {
  assert.equal(roll(["not-applicable"]).result, "not-applicable");
  assert.equal(roll(["not-applicable", "not-applicable"]).result, "not-applicable");
  assert.equal(roll(["pass", "not-applicable"]).result, "pass");
  assertUndecided(roll(["not-applicable", "inconclusive"]).result);
  assert.equal(roll(["fail", "not-applicable"]).result, "fail");
  assert.equal(roll(["not-applicable", UNCLAIMED]).result, "not-applicable");
});

test("one role's Not applicable case never decides another role's result for the same clause", () => {
  const multiRole = clauseWith((c) => {
    const roles = new Set(c.caseIds.map((id) => caseRole(id)));
    const method = EVIDENCE_PROCEDURES.find(({ clauseIds }) => clauseIds.includes(c.clauseId))?.method;
    return (
      c.level === "must" &&
      roles.size >= 2 &&
      roles.has("client") &&
      !roles.has(undefined) &&
      method !== "mixed-evidence" &&
      c.observable !== "review-only"
    );
  });
  // Without the partial flag the result shows only what each role's own cases say.
  const clause = { ...multiRole, partial: undefined };
  const results = new Map(
    clause.caseIds.map(
      (caseId) => [caseId, { outcome: caseRole(caseId) === "client" ? "not-applicable" : "pass" }] as const
    )
  );
  const assessed = assessClause(
    clause,
    results as never,
    new Set(["authorization-server", "resource-server", "client"])
  );
  for (const { role, result } of assessed.applicableByRole) {
    const own = clause.caseIds.filter((id) => caseRole(id) === role);
    if (own.length === 0) {
      continue;
    }
    assert.equal(result, role === "client" ? "not-applicable" : "pass", role);
  }
});

test("an unresolvable failed case counts against every role bound by its clause", () => {
  const base = clauseWith(
    (c) =>
      c.level === "must" &&
      c.role.includes("authorization-server") &&
      c.role.includes("resource-server") &&
      c.caseIds.length > 0
  );
  const clause = { ...base, partial: undefined, caseIds: [...base.caseIds, "MISSING-ROLE/failed-observation"] };
  const results = new Map(
    clause.caseIds.map((caseId) => [caseId, { outcome: caseId.startsWith("MISSING-ROLE/") ? "fail" : "pass" }] as const)
  );
  const assessed = assessClause(clause, results as never, new Set(["authorization-server", "resource-server"]));
  assert.deepEqual(
    assessed.applicableByRole.map(({ result }) => result),
    ["fail", "fail"]
  );
});

test("an unresolvable passing case cannot close any role slot", () => {
  const base = clauseWith(
    (c) =>
      c.level === "must" &&
      c.role.includes("authorization-server") &&
      c.role.includes("resource-server") &&
      c.caseIds.length > 0
  );
  const clause = { ...base, partial: undefined, caseIds: ["MISSING-ROLE/passing-observation"] };
  const results = new Map(clause.caseIds.map((caseId) => [caseId, { outcome: "pass" }] as const));
  const assessed = assessClause(clause, results as never, new Set(["authorization-server", "resource-server"]));
  assert.deepEqual(
    assessed.applicableByRole.map(({ result }) => result),
    ["uncovered", "uncovered"]
  );
});

test("roll-up: a gap note describes what the evidence does not establish and never lowers a pass", () => {
  assert.equal(roll(["pass"], "black-box-http", "the expiry half is untested").result, "pass");
});

test("roll-up: review-only without a failure needs the maker's review and carries its gap note", () => {
  const rolled = roll([], "review-only", "internal ordering");
  assert.equal(rolled.result, "not-run");
  assert.deepEqual(rolled.reasons, [reason.input(INPUT.review("9.9-9"), "internal ordering")]);
  assert.equal(roll(["pass"], "review-only").result, "not-run");
});

test("roll-up: a clause no case decides is Uncovered, whatever its gap note says", () => {
  assert.deepEqual(roll([], "black-box-http", "needs a blob fixture"), { result: "uncovered", reasons: [] });
  assert.equal(roll([], "client-capture").result, "uncovered");
  assert.equal(roll([UNCLAIMED]).result, "uncovered");
});

test("roll-up: a case that decided nothing keeps the clause undecided, at the worst of them, with its own reason", () => {
  assert.equal(roll(["not-run"]).result, "not-run");
  assert.equal(roll(["inconclusive"]).result, "inconclusive");
  assert.equal(roll(["inconclusive", "not-run"]).result, "not-run");
  assert.equal(roll(["not-run", "error"]).result, "error");
  assert.deepEqual(
    roll(["pass", "not-run", "inconclusive"]).reasons.map(({ code }) => code),
    ["control:owner-review.approve"]
  );
});

test("roll-up leaves missing, skipped, or unsupported alternate proofs incomplete", () => {
  assert.equal(roll(["pass", "not-run"]).result, "not-run");
  assert.equal(roll(["pass", "inconclusive"]).result, "inconclusive");
  assert.equal(roll(["pass", UNCLAIMED]).result, "pass");
});

test("a warning remains visible for a SHOULD clause", () => {
  const rolled = roll(["warning"], "black-box-http", undefined, "should");
  assert.equal(rolled.result, "warning");
  assert.deepEqual(
    rolled.reasons.map(({ code }) => code),
    ["should-departure"]
  );
});

test("roll-up: a clause with no procedure or gap note names the partial coverage reason", () => {
  const clause = {
    ...clauseWith((c) => c.partial?.["authorization-server"]?.scope === "distinct"),
    clauseId: "99.9-9",
  } as never as (typeof CLAUSE_MATRIX)[number];
  const { applicableByRole } = assessClause({ ...clause, gapNote: "   " }, resultsFor(clause), asRoles(clause));
  assert.equal(applicableByRole[0]?.result, "error");
  assert.equal(applicableByRole[0]?.reasons[0]?.text, clause.partial?.["authorization-server"]?.reason);
});

test("roll-up: a case that decided nothing does not carry the gap note as its reason", () => {
  const rolled = roll(["not-run", "warning", "not-run"], "client-capture", "missing evidence by design");
  assert.equal(rolled.result, "not-run");
  assert.ok(rolled.reasons.every(({ text }) => text !== "missing evidence by design"));
});

const SPEC = readSpecText();
const target = {
  id: "synthetic",
  version: "1",
  baseUrl: "http://localhost",
  roles: ["authorization-server", "resource-server", "client"] as const,
};
const run = { startedAt: "2026-01-01T00:00:00.000Z", finishedAt: "2026-01-01T00:00:01.000Z", timestampsFixed: false };

function reportWith(
  outcomeOf: (caseId: string) => CaseResult["outcome"],
  extraCases: readonly CaseResult[] = [],
  omittedCases: readonly { readonly caseId: string }[] = [],
  /** Registered cases the run never executed, as when an adapter or case was dropped. */
  withheld: ReadonlySet<string> = new Set()
) {
  const cases: CaseResult[] = ALL_CASES.filter((c) => !withheld.has(c.caseId)).map((c) => ({
    caseId: c.caseId,
    ...(c.requirementId === undefined ? { clauseId: c.clauseId } : { requirementId: c.requirementId }),
    outcome: outcomeOf(c.caseId),
    assertion: c.assertion,
    ...(outcomeOf(c.caseId) === "fail" ? { detail: "synthetic failure" } : {}),
  }));
  return buildReport({
    suite: SUITE,
    target: { ...target, roles: [...target.roles] },
    run,
    cases: [...cases, ...extraCases],
    registeredCases: [...ALL_CASES, ...extraCases, ...omittedCases],
  });
}

test("the owner DELETE endpoint verdict belongs to RS-1 without failing the §8.14 behavior clauses", () => {
  const endpoint = "RS-1/recorded-owner-delete-endpoint";
  const report = reportWith((id) => (id === endpoint ? "fail" : "not-run"));
  const rs1 = report.requirements.find(({ requirement }) => requirement.id === "RS-1");
  assert.equal(rs1?.caseOutcome, "fail");
  const clauses = buildRequirementsReport(report, SPEC).must.filter(({ clauseId }) => clauseId.startsWith("8.14-"));
  assert.equal(clauses.length, 3);
  for (const clause of clauses) {
    assert.equal(clause.result, "not-run", clause.clauseId);
    assert.ok(
      clause.cases.every(({ caseId }) => caseId !== endpoint),
      clause.clauseId
    );
  }
});

test("headline: every case passing still exits 2 while a MUST clause is partial, skipped or untested", () => {
  const report = reportWith(() => "pass");
  assert.ok(report.requirements.every((r) => r.caseOutcome !== "fail"));
  const incomplete = report.summary.incompleteMustClauses.map((c) => c.clauseId);
  assert.ok(incomplete.includes("8.15-5"), "8.15-5 is acknowledged-partial and must block completion");
  assert.equal(report.summary.allApplicableMustsTestedAndPassed, false);
  assert.equal(exitCodeFor(report), 2);
});

const REGISTERED_SINGLE_USE_CASES = ALL_CASES.filter(({ requirementId }) => requirementId === "AS-10").map(
  ({ caseId }) => [caseId, "pass"]
);

test("numbered result stays incomplete when passing and advisory cases have an unsupported sibling", () => {
  const report = reportWith(
    () => "pass",
    [
      {
        requirementId: "AS-10",
        caseId: "AS-10/fixture-unsupported",
        outcome: "not-run",
        assertion: "Requires an unavailable fixture.",
      },
      {
        requirementId: "AS-10",
        caseId: "AS-10/fixture-advisory",
        outcome: "warning",
        assertion: "The fixture records a SHOULD observation.",
      },
    ]
  );
  const result = report.requirements.find(({ requirement }) => requirement.id === "AS-10");
  assert.equal(result?.caseOutcome, "not-run");
  assert.equal(result?.outcome, "error");
  assert.deepEqual(
    result.cases.map(({ caseId, outcome }) => [caseId, outcome]),
    [...REGISTERED_SINGLE_USE_CASES, ["AS-10/fixture-unsupported", "not-run"], ["AS-10/fixture-advisory", "warning"]]
  );
});

test("numbered result shows a registered case omitted from a passing run", () => {
  const caseId = "AS-10/fixture-omitted";
  const report = reportWith(() => "pass", [], [{ caseId }]);
  const result = report.requirements.find(({ requirement }) => requirement.id === "AS-10");
  assert.equal(result?.caseOutcome, "inconclusive");
  assert.equal(result?.outcome, "error");
  assert.deepEqual(result.missingCaseIds, [caseId]);
  assert.deepEqual(
    result.cases.map(({ caseId: id, outcome }) => [id, outcome]),
    REGISTERED_SINGLE_USE_CASES
  );
  assert.ok(renderMarkdown(report).includes(`Missing cases: \`${caseId}\``));
});

const UNKNOWN_MANIFEST_CASE = /ZZ-9\/fixture-omitted/u;

test("rejects an omitted manifest entry that names no known item or standalone clause", () => {
  const caseId = "ZZ-9/fixture-omitted";
  assert.throws(() => reportWith(() => "pass", [], [{ caseId }]), UNKNOWN_MANIFEST_CASE);
});

test("numbered result requires complete in-role MUST evidence even when all its cases pass", () => {
  const report = reportWith(() => "pass");
  const result = report.requirements.find(({ requirement }) => requirement.id === "AS-4");
  assert.equal(result?.caseOutcome, "pass");
  assert.equal(result?.outcome, "error");
  assert.ok(result.clauseIds.includes("7.2-6"));
  assert.equal(report.summary.incompleteMustClauses.find(({ clauseId }) => clauseId === "7.2-6")?.result, "error");
});

test("a failed case dominates an omitted registered sibling in a numbered result", () => {
  const report = reportWith(
    (caseId) => (caseId === "AS-10/single-use-grant-consumed" ? "fail" : "pass"),
    [],
    [{ caseId: "AS-10/fixture-omitted" }]
  );
  const result = report.requirements.find(({ requirement }) => requirement.id === "AS-10");
  assert.equal(result?.caseOutcome, "fail");
  assert.equal(result?.outcome, "fail");
  assert.equal(exitCodeFor(report), 1);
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

test("a Core-only report shows Source declaration checks as separate suite reach", () => {
  const report = reportWith(() => "pass");
  const musts = CLAUSE_MATRIX.filter((clause) => clause.level === "must");
  const sourceChecks = musts.filter((clause) => clause.externalCheckIds?.length);
  assert.ok(sourceChecks.length > 0);
  assert.equal(report.clauseCoverage.mustWithCase, musts.filter((clause) => clause.caseIds.length).length);
  assert.equal(report.clauseCoverage.mustWithSourceCheck, sourceChecks.length);
  assert.ok(
    renderMarkdown(report).includes(
      `${sourceChecks.length} MUST-level clauses have a check in the separate Source declaration runner. This Core run did not execute those checks.`
    )
  );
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
  assert.ok(section.includes("The governance review uses these findings."));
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

test("an elided clause cannot quote a fragment from another section", () => {
  const fromSection4 = CLAUSE_MATRIX.find((clause) => clause.clauseId === "4.4-11");
  const fromSection12 = CLAUSE_MATRIX.find((clause) => clause.clauseId === "12.4-1");
  assert.ok(fromSection4 && fromSection12);
  const crossSectionClause = { ...fromSection4, text: `${fromSection4.text} [...] ${fromSection12.text}` };
  const report = buildReport({ suite: SUITE, target: { ...target, roles: [...target.roles] }, run, cases: [] });
  assert.throws(() => buildRequirementsReport(report, SPEC, [crossSectionClause]), MISSING_CITATION);
});

test("the header names the spec file, its SHA-256, the suite version, the target and the run time", () => {
  const out = buildRequirementsReport(
    reportWith(() => "pass"),
    SPEC
  );
  assert.equal(out.header.specFile, SPEC_SOURCE.path);
  assert.equal(out.header.specSha256, createHash("sha256").update(SPEC).digest("hex"));
  assert.equal(out.header.suiteVersion, SUITE.version);
  assert.equal(out.header.suiteSha256, SUITE_SHA256);
  assert.equal(SUITE_SHA256.length, 64);
  assert.equal(out.header.targetId, "synthetic");
  assert.equal(out.header.runAt, run.startedAt);
});

test("a failing case surfaces as a failing clause that names the case; its private detail stays out", () => {
  const out = buildRequirementsReport(
    reportWith((id) => (id === "RS-7/expired-sync-cursor-reported-as-gone" ? "fail" : "pass")),
    SPEC
  );
  const clause = out.must.find((e) => e.clauseId === "4.4-11");
  assert.equal(clause?.result, "fail");
  assert.match(clause?.reasons.map(({ text }) => text).join(" ") ?? "", FAILING_CASE);
  assert.equal(out.summary.must.fail, out.must.filter((e) => e.result === "fail").length);
});

test("a clause whose cases left no result is an Error, and a review-only clause needs its review", () => {
  const report = buildReport({ suite: SUITE, target, run, cases: [] });
  const out = buildRequirementsReport(report, SPEC);
  const byId = new Map(out.must.map((e) => [e.clauseId, e]));
  assert.equal(byId.get("12.4-3")?.result, "error");
  assert.equal(byId.get("2.2-2")?.observable, "adapter-observed");
  assert.equal(byId.get("2.2-2")?.result, "error");
  assert.equal(byId.get("10.3-1")?.result, "error");
  assert.equal(byId.get("6.12-30")?.result, "not-run");

  const separated = CLAUSE_MATRIX.find(({ clauseId }) => clauseId === "8.3-8");
  assert.ok(separated);
  const capturedCases = new Map(separated.caseIds.map((caseId) => [caseId, { outcome: "pass" as const }]));
  assert.equal(
    assessClause(separated, capturedCases, new Set(["authorization-server", "resource-server"])).result,
    "error"
  );
});

test("single-instance reads remain required when the caller omits the optional selector", () => {
  const owner = "RS-23/owner-single-instance-read-allows-omitted-selector";
  const client = "RS-23/client-single-instance-read-allows-omitted-selector";
  for (const outcome of ["not-run", "fail"] as const) {
    const report = reportWith((id) => (id === client ? outcome : "pass"));
    const read = buildRequirementsReport(report, SPEC).must.find((row) => row.clauseId === "8.13-4");
    assert.equal(read?.cases.filter((c) => c.caseId === owner || c.caseId === client).length, 2);
    assert.equal(read?.result, outcome);
  }
});

test("mixed-derivative cases leave retained-example storage unverified", () => {
  const clause = CLAUSE_MATRIX.find(({ clauseId }) => clauseId === "7.18-3");
  assert.ok(clause);
  const outcomes = new Map(clause.caseIds.map((id) => [id, { outcome: "pass" as const }]));
  assert.equal(assessClause(clause, outcomes, new Set(["client"])).result, "error");
});

test("existing list and sync cases leave the unobserved §8.12 variants incomplete", () => {
  const out = buildRequirementsReport(
    reportWith(() => "pass"),
    SPEC
  );
  const byId = new Map(out.must.map((entry) => [entry.clauseId, entry]));
  for (const id of [
    "8.12-9",
    "8.12-11",
    "8.12-16",
    "8.12-17",
    "8.12-20",
    "8.12-23",
    "8.12-28",
    "8.12-29",
    "8.12-30",
    "8.12-31",
    "8.12-32",
  ]) {
    assert.ok(isUndecidedRollUp(byId.get(id)?.result as never), `${id} stays undecided`);
  }
  assert.equal(byId.get("8.12-27")?.result, "pass");
  assert.deepEqual(
    byId.get("8.12-27")?.cases.map(({ caseId }) => caseId),
    ["RS-21/recorded-sync-expansion-refusals"]
  );
});

test("owner view checkpoint rejection gives no credit to the client restart clause", () => {
  const server = CLAUSE_MATRIX.find(({ clauseId }) => clauseId === "8.12-25");
  const client = CLAUSE_MATRIX.find(({ clauseId }) => clauseId === "8.12-26");
  assert.ok(server && client);
  assert.equal(server.observable, "adapter-observed");
  assert.deepEqual(server.caseIds, ["RS-21/owner-view-field-change-invalidates-checkpoint"]);
  const outcomes = new Map(server.caseIds.map((id) => [id, { outcome: "pass" as const }]));
  const roles = new Set(["resource-server", "client"] as const);
  assert.equal(assessClause(server, outcomes, roles).result, "pass");
  const clientCase = "8.12-26/recorded-owner-view-sync-restart";
  assert.deepEqual(client.caseIds, [clientCase]);
  const restart = assessClause(client, outcomes, roles);
  assert.equal(restart.result, "error");
  assert.deepEqual(restart.cases, [{ caseId: clientCase, outcome: "error", reason: restart.cases[0]?.reason }]);
  outcomes.set(clientCase, { outcome: "pass" });
  assert.equal(assessClause(client, outcomes, roles).result, "pass");
  assert.equal(assessClause(client, outcomes, new Set(["resource-server"])).result, "not-applicable");
});

test("detail expansion reports the client obligation independently of the owner permission", () => {
  const report = reportWith(() => "pass");
  const out = buildRequirementsReport(report, SPEC);
  const client = out.must.find(({ clauseId }) => clauseId === "8.13-7");
  assert.equal(client?.text, "client-token requests reject it in v0.1 before declaration lookup.");
  assert.equal(client?.specAnchor, "#get-a-single-record");
  assert.deepEqual(client?.role, ["resource-server"]);
  assert.equal(client?.result, "not-run");
  assert.ok(client?.gapNote?.includes("lookup order"));
  assert.equal(
    out.must.some(({ clauseId }) => clauseId === "8.13-7a"),
    false
  );
  assert.equal(report.summary.incompleteMustClauses.find(({ clauseId }) => clauseId === "8.13-7")?.result, "not-run");
});

test("per-clause results distinguish an unclaimed role from missing proof within a claimed role", () => {
  const report = buildReport({ suite: SUITE, target: { ...target, roles: ["resource-server"] }, run, cases: [] });
  const clauses = buildRequirementsReport(report, SPEC);
  const unclaimed = clauses.must.find((entry) => entry.clauseId === "6.3-1");
  const missing = clauses.must.find((entry) => entry.clauseId === "4.4-11");
  assert.equal(unclaimed?.result, "not-applicable");
  assert.deepEqual(unclaimed?.applicableByRole, []);
  assertUndecided(missing?.result);
  assert.ok(missing?.cases.some((entry) => isUndecidedRollUp(entry.outcome)));
});

test("a passing AS case cannot satisfy a different claimed role on the same clause", () => {
  const roleResults = (report: ReturnType<typeof reportWith>) =>
    buildRequirementsReport(report, SPEC).must.find((entry) => entry.clauseId === "5.8-4")?.applicableByRole;
  const clientCase = "CL-1/selected-view-uri-is-sent-as-an-opaque-identifier";
  assert.ok(ALL_CASES.some(({ caseId }) => caseId === clientCase));

  // Seeded omission: every other case passes, but the client's own case never ran.
  const omitted = roleResults(reportWith(() => "pass", [], [], new Set([clientCase])));
  const as = omitted?.find(({ role }) => role === "authorization-server");
  const client = omitted?.find(({ role }) => role === "client");
  assertUndecided(as?.result);
  assertUndecided(client?.result);
  assert.equal(client?.evidenceProcedureId, "views-and-declaration-evolution");

  // Control: the client's own case is what moves the client role off not-tested.
  const present = roleResults(reportWith(() => "pass"))?.find(({ role }) => role === "client");
  assertUndecided(present?.result);
});

// A missing binding or empty input would otherwise leave an unresolved clause
// without usable instructions in both the JSON and the generated matrix.
test("evidence procedures cover the locked MUST inventory and reject seeded omissions", () => {
  validateEvidenceProcedures(CLAUSE_MATRIX);

  const seed = EVIDENCE_PROCEDURES.find(({ id }) => id === "lifecycle-sender-proof");
  assert.ok(seed);
  const replace = (procedure: typeof seed) => EVIDENCE_PROCEDURES.map((entry) => (entry === seed ? procedure : entry));
  assert.throws(
    () => validateEvidenceProcedures(CLAUSE_MATRIX, replace({ ...seed, clauseIds: seed.clauseIds.slice(1) })),
    { message: "Missing evidence procedures for MUST clauses: 7.21-8." }
  );
  for (const field of ["setup", "controls", "observe", "applicabilityEvidence"] as const) {
    assert.throws(() => validateEvidenceProcedures(CLAUSE_MATRIX, replace({ ...seed, [field]: " " })), {
      message: `Evidence procedure lifecycle-sender-proof is missing ${field}.`,
    });
  }
});

test("the procedure audit rejects mismatched observability and eligible mixed-evidence passes", () => {
  const wire = CLAUSE_MATRIX.find(({ clauseId }) => clauseId === "2.2-2");
  const mixed = CLAUSE_MATRIX.find(({ clauseId }) => clauseId === "6.10-1");
  const wirePlan = EVIDENCE_PROCEDURES.find(({ clauseIds }) => clauseIds.includes("2.2-2"));
  const mixedPlan = EVIDENCE_PROCEDURES.find(({ clauseIds }) => clauseIds.includes("6.10-1"));
  assert.ok(wire && wirePlan && mixed && mixedPlan);
  assert.throws(
    () =>
      validateEvidenceProcedures(
        [{ ...wire, observable: "review-only" }],
        [{ ...wirePlan, clauseIds: [wire.clauseId] }]
      ),
    {
      message:
        "MUST clause 2.2-2 is review-only but procedure separated-introspection requires only executable evidence.",
    }
  );
  assert.throws(
    () => validateEvidenceProcedures([{ ...mixed, observable: "client-capture", partial: undefined }], [mixedPlan]),
    { message: "MUST clause 6.10-1 must remain partial until its mixed evidence is complete." }
  );
  assert.throws(() => validateEvidenceProcedures([mixed], [{ ...mixedPlan, review: "" }]), {
    message: "Mixed evidence procedure training-description-meaning must describe the review.",
  });
  assert.throws(() => validateEvidenceProcedures([mixed], [{ ...mixedPlan, method: "deployment-review" }]), {
    message: "Deployment review cannot replace the executable cases for MUST clause 6.10-1.",
  });
});

test("unresolved role results reference a concrete procedure and the locked clause as the oracle", () => {
  const report = buildReport({ suite: SUITE, target: { ...target, roles: ["authorization-server"] }, run, cases: [] });
  const out = buildRequirementsReport(report, SPEC);
  const clause = out.must.find(({ clauseId }) => clauseId === "6.8-3");
  assert.ok(clause);
  assert.equal(clause.specAnchor, "#processing-permissions");
  assert.ok(clause.text.includes("MUST NOT advertise or grant"));
  const [finding] = clause.applicableByRole;
  assert.equal(finding?.role, "authorization-server");
  const procedure = out.evidenceProcedures.find(({ id }) => id === finding?.evidenceProcedureId);
  assert.ok(procedure);
  assert.equal(procedure.method, "specification-review");
  assert.ok(procedure.profileScope?.includes("registered processing-permission profile"));
  assert.ok(procedure.observe.includes("profile verdict by role"));
  assert.ok(procedure.applicabilityEvidence.includes("supported issuance configuration"));
  assert.ok(out.evidenceDecisions.incomplete.includes("missing or inconclusive"));
});

test("Core role verdicts follow the locked antecedents and exclude external actors", () => {
  const report = buildReport({
    suite: SUITE,
    target: { ...target, roles: ["authorization-server", "resource-server", "client"] },
    run,
    cases: [],
  });
  const out = buildRequirementsReport(report, SPEC);
  const byId = new Map(out.must.map((entry) => [entry.clauseId, entry]));
  const rolesFor = (id: string) => byId.get(id)?.applicableByRole.map(({ role }) => role);
  assert.deepEqual(rolesFor("6.1-8"), ["authorization-server"]);
  assert.deepEqual(rolesFor("7.22-8"), ["authorization-server"]);
  for (const id of [
    "6.6-1",
    "7.3-7",
    "7.14-5",
    "7.14-6",
    "7.16-2",
    "7.18-14",
    "7.18-16",
    "7.18-17",
    "7.18-18",
    "7.18-21",
  ]) {
    assert.deepEqual(rolesFor(id), ["client"], id);
  }
  assert.deepEqual(rolesFor("5.6-9"), ["authorization-server"]);
  for (const id of ["7.10-1", "8.15-4", "8.17-7", "8.17-21"]) {
    assert.deepEqual(rolesFor(id), ["resource-server"], id);
  }
  for (const [id, actor] of [
    ["4.6-3", "source-declaration"],
    ["6.7-5", "profile-publisher"],
    ["6.8-5", "registry-maintainer"],
    ["7.3-11", "profile-publisher"],
    ["7.8-2", "profile-publisher"],
    ["8.3-20", "profile-publisher"],
    ["8.17-2", "profile-publisher"],
    ["9.4-1", "conformance-report-publisher"],
    ["10.2-11", "specification-publisher"],
    ["10.4-1", "collection-runtime"],
  ]) {
    assert.ok(id);
    const clause = byId.get(id);
    assert.equal(clause?.result, "not-applicable", id);
    assert.deepEqual(clause.applicableByRole, [], id);
    assert.deepEqual(clause.externalActorEvidence?.actors, [actor], id);
    assert.ok(
      out.evidenceProcedures.some(
        ({ id: procedureId }) => procedureId === clause.externalActorEvidence?.evidenceProcedureId
      ),
      id
    );
    assert.ok(!report.summary.incompleteMustClauses.some(({ clauseId }) => clauseId === id), id);
  }
  assert.equal(byId.get("4.6-3")?.externalActorEvidence?.sourceCheckId, "primary-key-string-types");
  assert.equal(byId.get("5.5-1")?.externalActorEvidence?.sourceCheckId, "language-tag-syntax");
  assert.equal(byId.get("5.6-4")?.externalActorEvidence?.sourceCheckId, "period-content-disclosure-flag");
  assert.equal(byId.get("7.3-11")?.externalActorEvidence?.profilePublisherCheckId, "child-source-client-association");
  assert.equal(byId.get("7.8-2")?.externalActorEvidence?.profilePublisherCheckId, "successor-read-deadline");
  assert.equal(byId.get("8.17-2")?.externalActorEvidence?.profilePublisherCheckId, "companion-core-contract");
  assert.equal(byId.get("8.17-23")?.externalActorEvidence?.profilePublisherCheckId, undefined);
  assert.deepEqual(rolesFor("5.3-4"), ["authorization-server"]);
  assert.equal(byId.get("5.3-4")?.externalActorEvidence, undefined);
});

test("a failed clause omitted by Section 9 is visible in the headline and exits 1", () => {
  const standalone = "5.4-5/client-does-not-override-display-descriptions";
  const report = reportWith((id) => (id === standalone ? "fail" : "pass"));
  assert.deepEqual(report.summary.failedRequirements, []);
  assert.equal(report.clauseCases.find(({ caseId }) => caseId === standalone)?.outcome, "fail");
  assert.ok(report.summary.failedMustClauses.includes("5.4-5"));
  assert.equal(exitCodeFor(report), 1);
});

test("a duplicated case input cannot hide a failure, whichever copy comes last", () => {
  const base = reportWith(() => "pass");
  const source = base.requirements.flatMap((r) => r.cases)[0] ?? base.clauseCases[0];
  assert.ok(source);
  const failed = { ...source, outcome: "fail" as const, detail: "synthetic failure" };
  const passed = { ...source, outcome: "pass" as const };
  const clauseIdsOf = (copies: readonly CaseResult[]) =>
    buildRequirementsReport({ ...base, requirements: [], clauseCases: copies }, SPEC)
      .must.filter((entry) => entry.cases.some((c) => c.caseId === source.caseId))
      .map((entry) => entry.cases.find((c) => c.caseId === source.caseId)?.outcome);
  for (const copies of [
    [failed, passed],
    [passed, failed],
  ]) {
    const outcomes = clauseIdsOf(copies);
    assert.ok(outcomes.length > 0);
    assert.ok(
      outcomes.every((outcome) => outcome === "fail"),
      outcomes.join()
    );
  }
});

test("two review packets for one clause and role cannot hide a failed review", () => {
  const clause = clauseWith((c) => c.clauseId === "6.10-1");
  const role = clause.role.find((r) => r === "authorization-server" || r === "resource-server" || r === "client");
  assert.ok(role);
  const base = reportWith(() => "pass");
  // Only the fields the roll-up reads; the receipt's other fields are irrelevant here.
  const packet = (outcome: "pass" | "fail") =>
    ({ clauseId: clause.clauseId, role, outcome }) as unknown as (typeof base.reviewEvidence)[number];
  for (const packets of [
    [packet("fail"), packet("pass")],
    [packet("pass"), packet("fail")],
  ]) {
    const out = buildRequirementsReport({ ...base, reviewEvidence: packets }, SPEC);
    assert.equal(out.must.find((e) => e.clauseId === clause.clauseId)?.result, "fail");
  }
});

test("a case that measured the trigger absent decides the record Not applicable despite a distinct partial; a pass stays suite-error", () => {
  const clause = clauseWith((candidate) => candidate.clauseId === "7.23-8");
  const roles = asRoles(clause);
  const [trigger] = clause.triggerAbsentCaseIds ?? [];
  assert.ok(trigger && clause.caseIds.includes(trigger), "the trigger case is one of the clause's cases");
  assert.equal(clause.partial?.["resource-server"]?.scope, "distinct");
  const others = (outcome: CaseResult["outcome"]) =>
    new Map(clause.caseIds.map((caseId) => [caseId, { outcome: caseId === trigger ? "not-applicable" : outcome }] as const));
  // Measured absent decides, whatever the other cases did (here: not run, as on a product with no wire to hold).
  assert.equal(assessClause(clause, others("not-run"), roles).result, "not-applicable");
  assert.equal(assessClause(clause, others("pass"), roles).result, "not-applicable");
  // A failing case still fails the clause.
  assert.equal(assessClause(clause, others("fail"), roles).result, "fail");
  // Every case passing meets the partial as before.
  assert.equal(assessClause(clause, resultsFor(clause, "pass"), roles).result, "error");
});

test("7.23-1 decides from the observed case: the served statement is judged, and no statement slot is left", () => {
  const clause = clauseWith((candidate) => candidate.clauseId === "7.23-1");
  const roles = asRoles(clause);
  assert.equal(clause.partial, undefined);
  assert.equal(assessClause(clause, resultsFor(clause, "pass"), roles).result, "pass");
  assert.equal(assessClause(clause, resultsFor(clause, "fail"), roles).result, "fail");
});
