// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The page join decides the report-publisher records on the joined conformance page. The risk is a join that judges
// reports itself (a second source of truth beside the suite's report checks), invents a row, or touches product
// records. The oracle is the suite's own inspectors on the same bytes; the cheaper inspector tests
// (assessment-publisher-findings.test.ts) do not cover how their findings become page records, counts and exit code.

import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectReportVerdicts } from "../src/publisher/report-verdicts.ts";
import {
  pageJoinLines,
  REPORT_PUBLISHER_RECORDS,
  reportPublisherFindings,
  withReportPublisherRecords,
} from "../src/report/page-join.ts";
import type { AssessmentReport, RecordResult } from "../src/report/record-result.ts";
import { countRecords } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { CORE_RECORDS, requirementRecord } from "../src/requirements/records/index.ts";

const PUBLISHER = "conformance-report-publisher";
const unclaimed = (id: string, role: string): RecordResult => ({
  record: requirementRecord(id),
  caseIds: [],
  state: "not-applicable",
  basis: { code: `role:${role}`, role },
});
// A product record the run decided; the join must leave it exactly as it is.
const product: RecordResult = {
  record: requirementRecord("RS-14"),
  caseIds: ["legacy:RS-14/example"],
  state: "selected",
  verdict: "pass",
  reasons: [],
  evidenceMode: "observed",
};

function page(records: readonly RecordResult[], extra: Record<string, unknown> = {}): AssessmentReport {
  return {
    assessmentVersion: "3",
    subject: { id: "example-subject", version: "1.0.0" },
    spec: SPEC_SOURCE,
    required: [],
    should: [],
    may: [],
    signedStatements: [],
    records,
    counts: countRecords(records),
    exitCode: 0,
    ...extra,
  } as unknown as AssessmentReport;
}

// A target claiming authorization-server and resource-server only, as an older v3 page: no observations, no procedure
// rows. Its client records are not applicable by role, which is how the report checks read the claimed roles.
const clientRecord = CORE_RECORDS.find(({ role }) => role === "client");
const olderPage = () =>
  page([
    product,
    ...(clientRecord ? [unclaimed(clientRecord.id, "client")] : []),
    ...REPORT_PUBLISHER_RECORDS.map(({ id }) => unclaimed(id, PUBLISHER)),
  ]);

const TOTALS_WITH_ONE_FAIL = /^report-publisher records 17: .*fail 1/u;

/** How a page row reads as a finding status: a selected not-run row is an incomplete check. */
function shownAs(row: RecordResult): string {
  if (row.state !== "selected") {
    return row.state;
  }
  return row.verdict === "not-run" ? "incomplete" : row.verdict;
}

test("each report-publisher record takes the suite's own finding on the same page, and nothing else changes", () => {
  const before = olderPage();
  const findings = reportPublisherFindings(before);
  const after = withReportPublisherRecords(before);
  const byId = new Map(after.records.map((row) => [row.record.id, row]));

  for (const { id, ending, caseId, basis } of REPORT_PUBLISHER_RECORDS) {
    const row = byId.get(id);
    assert.ok(row, id);
    if (ending === "maintainers") {
      assert.deepEqual(
        row,
        { record: requirementRecord(id), caseIds: [], state: "uncovered", why: "no-case", text: basis },
        id
      );
      continue;
    }
    const finding = findings.get(id);
    assert.ok(finding, `the suite returned no finding for ${id}`);
    assert.equal(shownAs(row), finding.status, id);
    if (row.state === "selected") {
      // The programme's check over the report decided it, not an observation of the product; the row cites that check.
      assert.equal(row.evidenceMode, "judged:programme", id);
      assert.deepEqual(row.caseIds, [caseId], id);
      assert.deepEqual(
        row.reasons,
        row.verdict === "pass"
          ? []
          : [
              row.verdict === "fail"
                ? reason.violation(finding.reason)
                : reason.input("report-evidence", finding.reason),
            ],
        id
      );
    } else {
      // Not applicable because the rule's scenario names only the client role, which this target does not claim.
      assert.equal(row.state, "not-applicable", id);
      assert.deepEqual(row.basis, { code: "role:client", role: "client", condition: finding.condition }, id);
      assert.ok(finding.condition, `${id}: the suite's finding names the Core condition`);
    }
  }
  // The verdict rule's own findings, read independently of the page join's map.
  for (const finding of inspectReportVerdicts(new TextEncoder().encode(JSON.stringify(before))).findings) {
    assert.equal(findings.get(finding.rule)?.status, finding.status, finding.rule);
  }
  assert.deepEqual(byId.get("RS-14"), product);
  const clientRow = before.records.find((row) => row.record.id === clientRecord?.id);
  assert.deepEqual(byId.get(clientRecord?.id ?? ""), clientRow, "the product's own not-applicable row is untouched");
  assert.deepEqual(after.counts, countRecords(after.records));
  assert.deepEqual(withReportPublisherRecords(after).records, after.records, "a second join changes nothing");
});

test("an older page keeps its missing evidence visible and gets no invented row", () => {
  const without = olderPage().records.filter((row) => row.record.id !== "HD-report-3");
  const after = withReportPublisherRecords(page(without));
  assert.equal(
    after.records.some((row) => row.record.id === "HD-report-3"),
    false,
    "a publisher row the page lacks is not created"
  );
  assert.equal(after.records.length, without.length);
  const lines = pageJoinLines(after);
  assert.ok(
    lines.some((line) => line.startsWith("HD-report-3\tnot-decided\tno row on the page")),
    lines.join("\n")
  );
  // With no procedure rows HD-test-1 cannot pass: the missing evidence stays a missing input, never a pass.
  const hdTest1 = after.records.find((row) => row.record.id === "HD-test-1");
  assert.ok(hdTest1?.state === "selected" && hdTest1.verdict !== "pass", JSON.stringify(hdTest1));
});

test("a failed report check makes the page's exit code 1 by the suite's own exit rule", () => {
  // An older page with no procedure rows: the suite's HD-test-1 check finds subcases without a row and fails.
  const before = olderPage();
  assert.equal(reportPublisherFindings(before).get("HD-test-1")?.status, "fail");
  const after = withReportPublisherRecords(before);
  const hdTest1 = after.records.find((row) => row.record.id === "HD-test-1");
  assert.ok(hdTest1?.state === "selected" && hdTest1.verdict === "fail", JSON.stringify(hdTest1));
  assert.equal(after.exitCode, 1);
  assert.match(pageJoinLines(after).at(-1) ?? "", TOTALS_WITH_ONE_FAIL);
});

test("a decided row keeps the statement answer it carried", () => {
  const declaredAnswer = { recordId: "HD-report-2", status: "not-applicable", reason: "example" } as const;
  const before = olderPage();
  const records = before.records.map((entry) =>
    entry.record.id === "HD-report-2" ? { ...entry, declaredAnswer } : entry
  );
  const row = withReportPublisherRecords(page(records)).records.find(({ record }) => record.id === "HD-report-2");
  assert.ok(row?.state === "selected", JSON.stringify(row));
  assert.deepEqual(row.declaredAnswer, declaredAnswer);
});

// Every publisher record already decided as a pass (a page the join has nothing left to decide on), beside one product
// pass: the exit code is then the suite's rule on the statement mismatch alone.
const settledPage = (statementMismatch: boolean) =>
  page(
    [
      product,
      ...REPORT_PUBLISHER_RECORDS.map(
        ({ id }): RecordResult => ({
          record: requirementRecord(id),
          caseIds: [],
          state: "selected",
          verdict: "pass",
          reasons: [],
          evidenceMode: "judged:programme",
        })
      ),
    ],
    statementMismatch ? { statementMismatch: { assessedRevision: "a", reviewedRevision: "b" } } : {}
  );

test("the exit code follows the suite's rule: a statement mismatch keeps a passing page at 2", () => {
  assert.equal(withReportPublisherRecords(settledPage(false)).exitCode, 0);
  assert.equal(withReportPublisherRecords(settledPage(true)).exitCode, 2);
  // A failed report check is still 1 with a mismatch: the mismatch never hides a fail.
  assert.equal(
    withReportPublisherRecords(
      page(olderPage().records, { statementMismatch: { assessedRevision: "a", reviewedRevision: "b" } })
    ).exitCode,
    1
  );
});

test("a publisher record the page cannot decide holds the exit code at 2", () => {
  // Product rows alone would exit 0, but the page claims the publisher role and decides none of its records.
  assert.equal(withReportPublisherRecords(page([product])).exitCode, 2);
  assert.ok(
    pageJoinLines(page([product])).every((line, k, all) => k === all.length - 1 || line.includes("\tnot-decided\t"))
  );
});
