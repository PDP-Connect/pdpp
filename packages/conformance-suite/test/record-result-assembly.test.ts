// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How a record's verdict, reasons and the exit code come from its cases (result-model.md sections 3.1 and 3.2, and the
// blocked-by resolution of 5.2). The record layer has no `not-verified` string left to fall through to Pass, so these
// tests pin the other half of that guarantee: no undecided case, empty set, folded level or unresolved blocker can read
// as a Pass.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { RecordResult, SelectedRecord } from "../src/report/record-result.ts";
import type { AssertionResult, AssessmentReport } from "../src/report/result.ts";
import { countRecords } from "../src/report/result.ts";
import { foldFailForLevel, isUndecidedVerdict, reason } from "../src/report/verdict.ts";
import type { RequirementRecord } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const GOVERNING_MUST = /governing MUST/u;
const DOES_NOT_SELECT = /does not select/u;
const NOT_THE_CATALOGUE = /not in the catalogue/u;

const subject = { id: "fixture-app", version: "1", limits: [] };
const evidence = [{ source: "peer log", observation: "The duty was observed." }] as const;

const isCaseable = (record: RequirementRecord) =>
  record.role === "authorization-server" &&
  record.evidenceMethod === "exchange" &&
  record.trigger.kind === "unconditional";
const unconditionalOf = (level: RequirementRecord["level"]) => {
  const found = CORE_RECORDS.find((record) => record.level === level && isCaseable(record));
  assert.ok(found, `the catalogue has an unconditional ${level} record for the authorization server`);
  return found;
};
const [, secondMust] = CORE_RECORDS.filter((record) => record.level === "must" && isCaseable(record));

const pass = (caseId: string): AssertionResult => ({ caseId, outcome: "pass", evidence });
const fail = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "fail",
  detail: "The duty was broken.",
  evidence,
});

/** Each record gets one case named `case-<id>`; `extra` adds more cases to the first record. */
function assess(
  records: readonly RequirementRecord[],
  results: readonly AssertionResult[],
  extraCasesFor?: { readonly record: RequirementRecord; readonly caseIds: readonly string[] }
): AssessmentReport {
  const cases = [
    ...records.map((record) => ({ caseId: `case-${record.id}`, requirement: record })),
    ...(extraCasesFor?.caseIds.map((caseId) => ({ caseId, requirement: extraCasesFor.record })) ?? []),
  ];
  const plan = buildAssessmentPlan({ roles: ["authorization-server"], records, cases, notTested: [] });
  return assessPlan({ subject, plan, results });
}

const selected = (report: AssessmentReport, record: RequirementRecord): SelectedRecord => {
  const row = report.records.find((candidate) => candidate.record.id === record.id);
  assert.ok(row?.state === "selected", `${record.id} is selected`);
  return row;
};

test("a MUST record with every case passed is a Pass and the report exits 0", () => {
  const must = unconditionalOf("must");
  const report = assess([must], [pass(`case-${must.id}`)]);
  assert.equal(selected(report, must).verdict, "pass");
  assert.deepEqual(selected(report, must).reasons, []);
  assert.equal(report.exitCode, 0);
});

test("one failed case fails the record with a violation reason, and the report exits 1", () => {
  const must = unconditionalOf("must");
  const report = assess([must], [fail(`case-${must.id}`)]);
  const row = selected(report, must);
  assert.equal(row.verdict, "fail");
  assert.equal(row.reasons[0]?.code, "violation");
  assert.equal(report.exitCode, 1);
});

test("an undecided case beside a passed case keeps the record from Pass and the report from exit 0", () => {
  const must = unconditionalOf("must");
  const report = assess(
    [must],
    [
      pass(`case-${must.id}`),
      { caseId: "case-second", outcome: "not-run", reason: reason.fixture("seeded-stream", "A seeded stream") },
    ],
    { record: must, caseIds: ["case-second"] }
  );
  const row = selected(report, must);
  assert.equal(row.verdict, "not-run");
  assert.ok(isUndecidedVerdict(row.verdict));
  assert.equal(row.reasons[0]?.code, "fixture:seeded-stream");
  assert.equal(report.exitCode, 2);
});

test("a failed case outranks an undecided one and keeps both reasons", () => {
  const must = unconditionalOf("must");
  const report = assess(
    [must],
    [
      fail(`case-${must.id}`),
      { caseId: "case-second", outcome: "not-run", reason: reason.control("adapter.reset", "A reset control") },
    ],
    { record: must, caseIds: ["case-second"] }
  );
  const row = selected(report, must);
  assert.equal(row.verdict, "fail");
  assert.deepEqual(
    row.reasons.map(({ code }) => code),
    ["violation", "control:adapter.reset"]
  );
});

test("a record with no result for its case is the suite's error, never a Pass", () => {
  const must = unconditionalOf("must");
  const report = assess([must], []);
  const row = selected(report, must);
  assert.equal(row.verdict, "error");
  assert.equal(row.reasons[0]?.code, "suite-error");
  assert.equal(report.exitCode, 2);
});

test("a record with no case in this suite release is Uncovered, which is not a verdict and never a Pass", () => {
  const must = unconditionalOf("must");
  const orphan = { ...must, id: "synthetic-uncovered-record" };
  const plan = buildAssessmentPlan({ roles: ["authorization-server"], records: [orphan], cases: [], notTested: [] });
  const report = assessPlan({ subject, plan, results: [] });
  const [row] = report.records;
  assert.ok(row?.state === "uncovered" && row.why === "no-case");
  assert.equal(report.counts.selected.pass, 0);
  assert.equal(report.exitCode, 2, "an empty selected set is never a complete pass");
});

test("a SHOULD departure is a Warning that does not block the claim", () => {
  const should = unconditionalOf("should");
  const must = unconditionalOf("must");
  const report = assess([must, should], [pass(`case-${must.id}`), fail(`case-${should.id}`)]);
  const row = selected(report, should);
  assert.equal(row.verdict, "warning");
  assert.equal(row.reasons[0]?.code, "should-departure");
  assert.equal(report.exitCode, 0);
});

// Core 885, 2052 and 856 are SHOULDs: a case that observes the departure must publish a Warning, never a Fail.
for (const id of ["5.6-13", "8.L2052a", "5.L856-1"]) {
  test(`${id} is a SHOULD record, so an observed departure folds to a Warning`, () => {
    const record = CORE_RECORDS.find((candidate) => candidate.id === id);
    assert.equal(record?.level, "should");
    assert.equal(foldFailForLevel(record.level, "departure").verdict, "warning");
  });
}

test("a failed normative-statement record Fails like a MUST and never reads Error", () => {
  const statement = CORE_RECORDS.find(
    ({ level, role }) => level === "normative-statement" && role === "authorization-server"
  );
  assert.ok(statement);
  const report = assess([statement], [fail(`case-${statement.id}`)]);
  const row = selected(report, statement);
  assert.equal(row.verdict, "fail");
  assert.equal(row.reasons[0]?.code, "violation");
  assert.equal(report.exitCode, 1);
});

test("a broken run on a normative-statement record is still an Error", () => {
  const statement = CORE_RECORDS.find(
    ({ level, role }) => level === "normative-statement" && role === "authorization-server"
  );
  assert.ok(statement);
  const report = assess([statement], []);
  const row = selected(report, statement);
  assert.equal(row.verdict, "error");
  assert.equal(row.reasons[0]?.code, "suite-error");
});

test("a failed MAY record cannot Fail: it is the suite's error naming the governing MUST", () => {
  const may = unconditionalOf("may");
  const report = assess([may], [fail(`case-${may.id}`)]);
  const row = selected(report, may);
  assert.equal(row.verdict, "error");
  assert.equal(row.reasons[0]?.code, "suite-error");
  assert.match(row.reasons[0]?.text ?? "", GOVERNING_MUST);
  assert.notEqual(report.exitCode, 0);
  assert.notEqual(report.exitCode, 1, "a MAY record is never an observed Fail");
});

test("the report counts every record once, by state and verdict", () => {
  const must = unconditionalOf("must");
  assert.ok(secondMust);
  const report = assess([must, secondMust], [pass(`case-${must.id}`), fail(`case-${secondMust.id}`)]);
  const { counts } = report;
  assert.equal(counts.records, report.records.length);
  const bySelected = Object.values(counts.selected).reduce((sum, count) => sum + count, 0);
  const uncovered = Object.values(counts.uncovered).reduce((sum, count) => sum + count, 0);
  assert.equal(bySelected + counts.notApplicable.capability + counts.notApplicable.role + uncovered, counts.records);
  assert.equal(counts.selected.pass, 1);
  assert.equal(counts.selected.fail, 1);
  assert.deepEqual(countRecords(report.records), counts);
});

// ---- blocked-by resolution (5.2) ----

const blocked = (caseId: string, target: string): AssertionResult => ({
  caseId,
  outcome: "not-run",
  reason: reason.blockedBy(target, `Needs ${target} first.`),
  violation: { recordId: target, detail: `${target} was broken while this case set up.`, evidence },
});

const rowOf = (report: AssessmentReport, id: string): RecordResult => {
  const row = report.records.find(({ record }) => record.id === id);
  assert.ok(row, id);
  return row;
};

test("a record blocked by a failed record keeps its blocked-by reason and stays undecided", () => {
  assert.ok(secondMust);
  const first = unconditionalOf("must");
  const report = assess([first, secondMust], [fail(`case-${first.id}`), blocked(`case-${secondMust.id}`, first.id)]);
  const row = rowOf(report, secondMust.id);
  assert.ok(row.state === "selected");
  assert.equal(row.verdict, "not-run");
  assert.equal(row.reasons[0]?.code, `blocked-by:${first.id}`);
});

test("a record blocked by a record that cannot judge the violation shows what that record needs first", () => {
  assert.ok(secondMust);
  // The violation is real, but a permission cannot itself fail (§3.4), so the blocking record is the suite's error and
  // its dependent shows what that record needs first.
  const first = unconditionalOf("may");
  assert.ok(first);
  const report = assess([first, secondMust], [blocked(`case-${secondMust.id}`, first.id), pass(`case-${first.id}`)]);
  const own = rowOf(report, first.id);
  assert.ok(own.state === "selected");
  assert.equal(own.verdict, "error");
  const row = rowOf(report, secondMust.id);
  assert.ok(row.state === "selected");
  assert.equal(row.reasons[0]?.code, "suite-error");
  assert.match(row.reasons[0]?.text ?? "", new RegExp(`needs ${first.id} first`, "u"));
  assert.notEqual(row.verdict, "pass");
});

test("a record whose own case is undecided becomes a Fail when another case observes its duty broken", () => {
  assert.ok(secondMust);
  const first = unconditionalOf("must");
  const report = assess(
    [first, secondMust],
    [
      { caseId: `case-${first.id}`, outcome: "not-run", reason: reason.fixture("seeded-stream", "A seeded stream") },
      blocked(`case-${secondMust.id}`, first.id),
    ]
  );
  const own = rowOf(report, first.id);
  assert.ok(own.state === "selected");
  assert.equal(own.verdict, "fail");
  assert.equal(own.violations?.[0]?.caseId, `case-${secondMust.id}`);
  const row = rowOf(report, secondMust.id);
  assert.ok(row.state === "selected");
  assert.equal(row.reasons[0]?.code, `blocked-by:${first.id}`);
  assert.notEqual(row.verdict, "pass");
});

test("a record blocked by a record this run does not select is the suite's error", () => {
  assert.ok(secondMust);
  const unclaimed = CORE_RECORDS.find(({ role }) => role === "client");
  assert.ok(unclaimed, "the catalogue has a client record, which an authorization-server run does not claim");
  const records = [secondMust, unclaimed];
  const cases = [{ caseId: `case-${secondMust.id}`, requirement: secondMust }];
  const plan = buildAssessmentPlan({ roles: ["authorization-server"], records, cases, notTested: [] });
  const report = assessPlan({ subject, plan, results: [blocked(`case-${secondMust.id}`, unclaimed.id)] });
  const row = rowOf(report, secondMust.id);
  assert.ok(row.state === "selected");
  assert.equal(row.verdict, "error");
  assert.equal(row.reasons[0]?.code, "suite-error");
  assert.match(row.reasons[0]?.text ?? "", DOES_NOT_SELECT);
});

test("a record blocked by a record that is not in the catalogue is the suite's error", () => {
  const first = unconditionalOf("must");
  const report = assess([first], [blocked(`case-${first.id}`, "NO-SUCH-RECORD")]);
  const row = rowOf(report, first.id);
  assert.ok(row.state === "selected");
  assert.equal(row.verdict, "error");
  assert.match(row.reasons[0]?.text ?? "", NOT_THE_CATALOGUE);
});

test("two records that each observe the other's duty broken both fail, and the report exits 1", () => {
  assert.ok(secondMust);
  const first = unconditionalOf("must");
  const report = assess(
    [first, secondMust],
    [blocked(`case-${first.id}`, secondMust.id), blocked(`case-${secondMust.id}`, first.id)]
  );
  for (const record of [first, secondMust]) {
    const row = rowOf(report, record.id);
    assert.ok(row.state === "selected");
    assert.equal(row.verdict, "fail");
    assert.equal(
      row.reasons.some(({ code }) => code === `blocked-by:${record.id === first.id ? secondMust.id : first.id}`),
      true
    );
  }
  assert.equal(report.exitCode, 1);
});
