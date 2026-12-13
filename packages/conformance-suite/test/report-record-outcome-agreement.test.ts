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
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult, AssessmentReport, RecordResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { SIGNED_BLOB_EXPIRY_CASES, signedBlobDeadline } from "../src/tests/signed-blob-expiry.ts";
import { FIXTURE_AUDITED_REVISION, hostedClientFixtureDeclarations } from "./fixtures/hosted-client-target.ts";
import { admissionsBoundaryFixture } from "./fixtures/admissions-boundary.ts";
import { isUnclaimedRole, legacyCounts, legacyRecord } from "./legacy-record-kit.ts";

const subject = { id: "hosted service", version: "0", limits: [] };
const evidence = [{ source: "stand-in", observation: "observed" }] as const;
const ROW = /^(?<label>.+?) · (?<id>\S+) · Core line \d+(?: · |$)/u;
const CORE_LINE_ROW = / · Core line \d+/u;
const SIGNED_ROW = /Needs the implementer's signed statement · 5\.R868-1 · Core line 868/u;
const OPTIONAL_FIXTURE_ROW = /OPTIONAL · client · renderer-optional-fixture · Core line 445/u;
const UNRECOGNIZED_LABEL = /Unrecognized record label for 5\.R868-1/u;
const MISSING_ROW = /5\.R868-1 is missing from the Markdown/u;
const OPTIONAL_ROW = /^OPTIONAL · (?<role>[a-z-]+) · (?<id>\S+) · Core line \d+$/u;
const SHARED_ROW = /^(?<id>\S+) · Core line \d+ · (?<label>[^·]+)$/u;
const OUTCOME =
  /^(?:PASS|WARNING|FAIL|INCONCLUSIVE|NOT RUN|ERROR|OTHER PARTY|NOT APPLICABLE|NOT TESTED|OPTIONAL|UNCOVERED)$/u;
const STATEMENT_LABELS = new Set([
  "Needs the implementer's signed statement",
  "Attested, not reviewed",
  "Attested — reviewed",
]);
const CASE_ROW = /^CASE (?<seen>[A-Z -]+) \(record: (?<record>[A-Z -]+)\)$/u;
const QUALIFIER = / \((?:service part|conditional on Account change|Account model)\)$/u;
const TWO_CASES = [
  { caseId: "case-a", outcome: "pass", evidence },
  {
    caseId: "case-b",
    outcome: "not-run",
    reason: reason.fixture("input-only-app-holds", "An input only the app holds"),
  },
] satisfies AssertionResult[];

const words = (outcome: string) => outcome.replaceAll("-", " ").toUpperCase();

const UNCOVERED_WORDS: Readonly<Record<string, string>> = { "no-duty": "not-tested", permission: "optional" };

/** What the Markdown prints for a record: its verdict, or the reason it has none. */
function printed(row: RecordResult): string {
  switch (row.state) {
    case "selected":
      return row.verdict;
    case "not-applicable":
      return row.basis.code === "role:data-holder" ? "other-party" : "not-applicable";
    case "uncovered":
      return UNCOVERED_WORDS[row.why] ?? "uncovered";
    default:
      throw new Error("Unknown record state.");
  }
}

/** Every row that declares a Core-line record is parsed, or fails with its line. */
interface PrintedRow {
  id: string;
  label: string;
  optionalRole?: string;
  stated: string;
}

function printedRows(markdown: string): PrintedRow[] {
  const rows: PrintedRow[] = [];
  for (const [index, raw] of markdown.split("\n").entries()) {
    const line = raw.trim();
    if (!CORE_LINE_ROW.test(line)) {
      continue;
    }
    const optional = OPTIONAL_ROW.exec(line)?.groups;
    const parts = optional ?? ROW.exec(line)?.groups ?? SHARED_ROW.exec(line)?.groups;
    const id = parts?.id;
    const label = optional ? "OPTIONAL" : parts?.label;
    assert.ok(id && label, `Unrecognized record row at Markdown line ${index + 1}: ${line}`);
    const caseMatch = CASE_ROW.exec(label)?.groups;
    const normalized = (value: string) =>
      value.replaceAll("-", " ").toUpperCase().replace("NOT TESTED DIRECTLY", "NOT TESTED");
    if (caseMatch?.seen !== undefined) {
      assert.match(normalized(caseMatch.seen), OUTCOME, `Unrecognized case label for ${id}: ${label}`);
    }
    const stated = STATEMENT_LABELS.has(label)
      ? "NOT RUN"
      : normalized(caseMatch?.record ?? label.replace(QUALIFIER, ""));
    assert.match(stated, OUTCOME, `Unrecognized record label for ${id}: ${label}`);
    rows.push({ id, label, stated, ...(optional?.role && { optionalRole: optional.role }) });
  }
  return rows;
}

function assertEveryPrintedOutcomeIsTheJsonOutcome(
  report: AssessmentReport,
  markdown = renderAssessmentMarkdown(report)
) {
  const json = JSON.parse(JSON.stringify(report)) as AssessmentReport;
  const outcomes = new Map(json.records.map((row) => [row.record.id, words(printed(row))]));
  const roles = new Map(json.records.map(({ record }) => [record.id, record.role]));
  const rows = printedRows(markdown);
  assert.ok(rows.length > 0, "the Markdown prints rows");
  for (const { id, label, stated, optionalRole } of rows) {
    if (optionalRole !== undefined) {
      assert.equal(optionalRole, roles.get(id), `${id} is printed under the wrong role`);
    }
    assert.ok(outcomes.has(id), `${id} is printed but not in JSON`);
    assert.equal(stated, outcomes.get(id), `${id} is printed as "${label}"`);
    if (stated !== "PASS") {
      assert.ok(!label.startsWith("PASS"), `${id}: a PASS label on a record that is ${stated}`);
    }
  }
  const shown = new Set(rows.map(({ id }) => id));
  for (const row of json.records) {
    const { record } = row;
    // A record of a role the subject does not claim is counted, not listed.
    if (printed(row) !== "optional" && !isUnclaimedRole(row)) {
      assert.ok(shown.has(record.id), `${record.id} is missing from the Markdown`);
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
  assert.equal(legacyRecord(report.records[0]).outcome, "other-party");
  assert.equal(legacyCounts(report).pass, 0);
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
        return { caseId, outcome: "not-run", reason: reason.fixture("input-only-app-holds", "An input") };
      default:
        return { caseId, outcome: "pass", evidence };
    }
  });
  const report = assessPlan({ subject, plan, results });
  const outcomes = new Set(report.records.map(printed));
  for (const wanted of ["pass", "fail", "other-party", "not-applicable", "not-run"] as const) {
    assert.ok(outcomes.has(wanted), `the fixture report holds a ${wanted} record`);
  }
  const { rows } = assertEveryPrintedOutcomeIsTheJsonOutcome(report);
  // Other-party duties stay apart: none prints a PASS row, and they are not counted as passes.
  const apart = new Set(report.records.filter((row) => printed(row) === "other-party").map(({ record }) => record.id));
  assert.ok(apart.size > 0);
  for (const { id, label } of rows) {
    assert.ok(!(apart.has(id) && label.startsWith("PASS")), `${id} prints ${label}`);
  }
  assert.equal(legacyCounts(report).otherParty, apart.size);
});

test("a stale hosted statement prints its passing case as a case result, not as the record's PASS", () => {
  const revision = "a".repeat(40);
  const plan = buildAssessmentPlan({ roles: ["client"], declarations: hostedClientFixtureDeclarations(revision) });
  const results: AssertionResult[] = plan.cases.map(({ caseId }) => ({ caseId, outcome: "pass", evidence }));
  const report = assessPlan({ subject, plan, results });
  assert.ok(
    report.records.some(
      (row) =>
        row.state === "selected" && row.reasons.some(({ code }) => code.startsWith("input:implementation-statement"))
    )
  );
  assertEveryPrintedOutcomeIsTheJsonOutcome(report);
});

test("guard recognizes optional role columns and signed statements, and rejects unknown or omitted rows", () => {
  const signed = CORE_RECORDS.find(({ id }) => id === "5.R868-1");
  const may = CORE_RECORDS.find(({ id }) => id === "4.7-33");
  assert.ok(signed && may);
  const optional = { ...may, id: "renderer-optional-fixture" };
  const plan = buildAssessmentPlan({
    roles: ["client", signed.role],
    artifacts: ["source-declaration"],
    records: [signed, optional],
    cases: [],
    notTested: [],
  });
  const report = assessPlan({ subject, plan, results: [] });
  const markdown = renderAssessmentMarkdown(report);
  assert.match(markdown, SIGNED_ROW);
  assert.match(markdown, OPTIONAL_FIXTURE_ROW);
  assertEveryPrintedOutcomeIsTheJsonOutcome(report, markdown);
  assert.throws(
    () =>
      assertEveryPrintedOutcomeIsTheJsonOutcome(
        report,
        markdown.replace("Needs the implementer's signed statement ·", "Unsupported statement label ·")
      ),
    UNRECOGNIZED_LABEL
  );
  assert.throws(
    () =>
      assertEveryPrintedOutcomeIsTheJsonOutcome(
        report,
        markdown
          .split("\n")
          .filter((line) => !line.includes(" · 5.R868-1 · Core line "))
          .join("\n")
      ),
    MISSING_ROW
  );
});

test("signed-link and owner-ending boundaries keep the exact verdict in JSON and Markdown", () => {
  const { report } = admissionsBoundaryFixture();
  const { outcomes } = assertEveryPrintedOutcomeIsTheJsonOutcome(report);
  assert.deepEqual(Object.fromEntries(outcomes), {
    "7.15-4": "NOT RUN",
    "8.15-7": "NOT APPLICABLE",
    "8.15-8": "NOT RUN",
    "8.15-9": "PASS",
  });
});

test("signed-link deadline uses send time and the binding bound on the fixture clock", () => {
  const timing = { now: 4_000, introspectionSentAt: 3_000, cacheExpiresAt: 20_000 };
  assert.equal(signedBlobDeadline(timing, "cache"), 20_000);
  assert.equal(signedBlobDeadline(timing, "introspection"), undefined);
  const uncached = { now: timing.now, introspectionSentAt: timing.introspectionSentAt };
  assert.equal(signedBlobDeadline(uncached, "introspection"), 63_000);
  const earlierToken = { ...uncached, tokenExpiresAt: 12_000, grantExpiresAt: 13_000 };
  assert.equal(signedBlobDeadline(earlierToken, "introspection"), undefined);
  assert.equal(signedBlobDeadline(earlierToken, "token"), 12_000);
  const earlierGrant = { ...earlierToken, grantExpiresAt: 11_000 };
  assert.equal(signedBlobDeadline(earlierGrant, "token"), undefined);
  assert.equal(signedBlobDeadline(earlierGrant, "grant"), 11_000);
  assert.equal(signedBlobDeadline({ ...uncached, introspectionSentAt: 4_001 }, "introspection"), undefined);
});

test("an unbound archive does not decide the exact signed-link record and never opens a link", async () => {
  const testCase = SIGNED_BLOB_EXPIRY_CASES.find(({ caseId }) => caseId.endsWith("grant-deadline"));
  assert.ok(testCase);
  const forbidden = () => assert.fail("A saved receipt does not authorize a request or a new fixture");
  const verdict = await testCase.run({
    adapter: {
      signedBlobExpiryFixture: forbidden,
      families: {
        resources: {
          reviewReceipts: {
            signedLinkExpiry: {
              grant: {
                provenance: "independent-authorized-capture",
                deadlines: { cache: null, introspection: 550, token: 500, grant: 400 },
                before: { at: 399, status: 200, matchesKnownBytes: true },
                atDeadline: { at: 400, status: 404, matchesKnownBytes: false },
                fresh: { at: 400, status: 200, matchesKnownBytes: true },
              },
            },
          },
        },
      },
    } as unknown as TargetAdapter,
    path: forbidden,
    wellKnownPath: forbidden,
    streamWith: () => undefined,
    streams: [],
  });
  assert.equal(verdict.byRecord?.["RS-18d"]?.outcome, "pass");
  const exact = verdict.byRecord?.["8.15-9"];
  assert.equal(exact?.outcome, "not-run");
  assert.match(exact.reason?.text ?? "", /declared authority/u);
});
