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

  for (const { id, ending } of REPORT_PUBLISHER_RECORDS) {
    const row = byId.get(id);
    assert.ok(row, id);
    if (ending === "maintainers") {
      assert.equal(row.state, "uncovered", id);
      continue;
    }
    const finding = findings.get(id);
    assert.ok(finding, `the suite returned no finding for ${id}`);
    assert.equal(shownAs(row), finding.status, id);
    if (row.state === "selected" && row.verdict !== "pass") {
      assert.deepEqual(
        row.reasons.map(({ text }) => text),
        [finding.reason],
        id
      );
    }
  }
  // The verdict rule's own findings, read independently of the page join's map.
  for (const finding of inspectReportVerdicts(new TextEncoder().encode(JSON.stringify(before))).findings) {
    assert.equal(findings.get(finding.rule)?.status, finding.status, finding.rule);
  }
  assert.deepEqual(byId.get("RS-14"), product);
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
