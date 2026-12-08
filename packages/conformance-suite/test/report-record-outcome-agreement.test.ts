// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The report's Markdown prints, for every record, exactly the outcome its JSON scores.
//
// Protected risk: a case result printed as the record's verdict. A record can hold several cases, and a declaration
// can settle the record apart from what a case saw. A reader who sees "PASS · <id>" on a duty the JSON scores as
// another party's takes that duty for the service's own pass.

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult, AssessmentReport } from "../src/report/result.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { FIXTURE_AUDITED_REVISION, hostedClientFixtureDeclarations } from "./fixtures/hosted-client-target.ts";

const subject = { id: "hosted service", version: "0", limits: [] };
const evidence = [{ source: "stand-in", observation: "observed" }] as const;
const ROW = /^\s*(?<label>[A-Z][A-Za-z -]*?(?: \([^)]*\))*) · (?<id>[^\s·]+) · Core line \d+/u;
const CASE_ROW = /^CASE (?<seen>[A-Z -]+) \(record: (?<record>[A-Z -]+)\)$/u;
const QUALIFIER = / \([^)]*\)$/u;
const TWO_CASES = [
  { caseId: "case-a", outcome: "pass", evidence },
  { caseId: "case-b", outcome: "not-verified", missingInput: "An input only the app holds", cause: "target" },
] satisfies AssertionResult[];

const words = (outcome: string) => outcome.replaceAll("-", " ").toUpperCase();

/** Every row of the Markdown that names a record, with the outcome its label states for that record. */
function printedRows(markdown: string): { id: string; label: string; stated: string }[] {
  const rows: { id: string; label: string; stated: string }[] = [];
  for (const line of markdown.split("\n")) {
    const match = ROW.exec(line.trimEnd());
    if (!(match?.groups?.label && match.groups.id)) {
      continue;
    }
    const { label, id } = match.groups;
    // A case row states its own case result, and names the record's outcome in brackets.
    const stated = CASE_ROW.exec(label)?.groups?.record ?? label.replace(QUALIFIER, "");
    rows.push({ id, label, stated: stated.replaceAll("-", " ").replace("NOT TESTED DIRECTLY", "NOT TESTED") });
  }
  return rows;
}

function assertEveryPrintedOutcomeIsTheJsonOutcome(report: AssessmentReport) {
  const markdown = renderAssessmentMarkdown(report);
  const json = JSON.parse(JSON.stringify(report)) as AssessmentReport;
  const outcomes = new Map(json.records.map((row) => [row.record.id, words(row.outcome)]));
  const rows = printedRows(markdown);
  assert.ok(rows.length > 0, "the Markdown prints rows");
  for (const { id, label, stated } of rows) {
    if (!outcomes.has(id)) {
      continue;
    }
    assert.equal(stated, outcomes.get(id), `${id} is printed as "${label}"`);
    if (stated !== "PASS") {
      assert.ok(!label.startsWith("PASS"), `${id}: a PASS label on a record that is ${stated}`);
    }
  }
  return { rows, outcomes };
}

test("a pass case under a record that is another party's is never printed as a PASS row", () => {
  const found = CORE_RECORDS.find((entry) => entry.id === "4.4-8");
  assert.ok(found);
  const plan = buildAssessmentPlan({
    roles: ["client"],
    records: [found],
    cases: [
      { caseId: "case-a", requirement: found },
      { caseId: "case-b", requirement: found },
    ],
    notTested: [],
    declarations: {
      hostedClientService: { dataHolder: "the app", holdsRecordPayload: false, source: "the maker's declaration" },
    },
  });
  const report = assessPlan({ subject, plan, results: TWO_CASES });
  assert.equal(report.records[0]?.outcome, "other-party");
  assert.equal(report.counts.pass, 0);
  const markdown = renderAssessmentMarkdown(report);
  assert.ok(!markdown.split("\n").some((line) => line.startsWith("PASS")), "no row begins with PASS");
  assert.ok(!markdown.includes("PASS · 4.4-8"));
  assert.ok(markdown.includes("OTHER PARTY · 4.4-8"));
  assert.ok(markdown.includes("CASE PASS (record: OTHER PARTY) · 4.4-8"));
  // The case row sits with its record, not among the subject's own rows.
  const lines = markdown.split("\n");
  const own = lines.findIndex((line) => line.startsWith("OTHER PARTY · 4.4-8"));
  const caseRow = lines.findIndex((line) => line.includes("CASE PASS (record: OTHER PARTY)"));
  assert.ok(own >= 0 && caseRow > own);
  assert.ok(!markdown.includes("no case observed this duty"));
  assertEveryPrintedOutcomeIsTheJsonOutcome(report);
});

test("for every record of a full hosted-client report, the printed outcome is the JSON outcome", () => {
  const declarations = hostedClientFixtureDeclarations(FIXTURE_AUDITED_REVISION);
  const plan = buildAssessmentPlan({ roles: ["client"], declarations });
  // A spread of observed results, so a record meets every outcome and a declaration meets each one.
  const results: AssertionResult[] = plan.cases.map(({ caseId }, index) => {
    switch (index % 7) {
      case 3:
        return { caseId, outcome: "fail", detail: "The duty was broken.", evidence };
      case 5:
        return { caseId, outcome: "not-verified", missingInput: "An input", cause: "target" };
      default:
        return { caseId, outcome: "pass", evidence };
    }
  });
  const report = assessPlan({ subject, plan, results });
  const outcomes = new Set(report.records.map(({ outcome }) => outcome));
  for (const wanted of ["pass", "fail", "other-party", "not-applicable", "not-verified"] as const) {
    assert.ok(outcomes.has(wanted), `the fixture report holds a ${wanted} record`);
  }
  const { rows, outcomes: printed } = assertEveryPrintedOutcomeIsTheJsonOutcome(report);
  const shown = new Set(rows.map(({ id }) => id));
  for (const row of report.records) {
    if (row.outcome !== "optional") {
      assert.ok(shown.has(row.record.id) || !printed.has(row.record.id), `${row.record.id} is printed`);
    }
  }
  // Other-party duties stay apart: none prints a PASS row, and they are not counted as passes.
  const apart = new Set(
    report.records.filter(({ outcome }) => outcome === "other-party").map(({ record }) => record.id)
  );
  assert.ok(apart.size > 0);
  for (const { id, label } of rows) {
    assert.ok(!(apart.has(id) && label.startsWith("PASS")), `${id} prints ${label}`);
  }
  assert.equal(report.counts.otherParty, apart.size);
});

test("a stale hosted statement prints its passing case as a case result, not as the record's PASS", () => {
  const revision = "a".repeat(40);
  const plan = buildAssessmentPlan({ roles: ["client"], declarations: hostedClientFixtureDeclarations(revision) });
  const results: AssertionResult[] = plan.cases.map(({ caseId }) => ({ caseId, outcome: "pass", evidence }));
  const report = assessPlan({ subject, plan, results });
  assert.ok(report.records.some(({ outcome, basis }) => outcome === "not-verified" && basis === "stale-declaration"));
  assertEveryPrintedOutcomeIsTheJsonOutcome(report);
});
