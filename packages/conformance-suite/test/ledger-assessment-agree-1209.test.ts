// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMarkdown } from "../src/report/markdown.ts";
import type { AssertionPlanItem, AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport, buildReport, withAssessedRecords } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";

const diagnostics = buildReport({
  suite: { name: "fixture", version: "0.1" },
  target: {
    id: "report fixture",
    version: "1",
    baseUrl: "https://fixture.invalid",
    roles: ["authorization-server"],
  },
  run: { startedAt: "2026-12-09T00:00:00Z", finishedAt: "2026-12-09T00:00:01Z", timestampsFixed: true },
  cases: [
    {
      caseId: "AS-14/reserved-ai-training-permission-refused",
      requirementId: "AS-14",
      outcome: "fail",
      assertion: "Fixture legacy case reported an aggregate failure.",
    },
  ],
});

const record: AssertionPlanItem = {
  caseId: "fixture-observation@record-fixture",
  requirement: {
    id: "record-fixture",
    level: "must",
    role: "authorization-server",
    coreLine: 10,
    evidenceMethod: "exchange",
    text: "The fixture names one mandatory report record.",
    trigger: { kind: "unconditional" },
  },
};

function checkViews(results: readonly AssertionResult[]) {
  const assessment = buildAssessmentReport({
    subject: { id: "report fixture", version: "1", limits: [] },
    plan: [record],
    results,
  });
  // No server or adapter is invoked: the injected fault is a synthetic report observation.
  const serialized = JSON.parse(JSON.stringify(assessment)) as typeof assessment;
  const failed = serialized.records.flatMap((row) =>
    row.state === "selected" && row.verdict === "fail" ? [row.record.id] : []
  );
  const rendered = renderMarkdown(withAssessedRecords(diagnostics, assessment));
  const ledger = rendered.split("### Full record ledger\n")[1]?.split("\n## ")[0] ?? "";
  const fromLedger = [...ledger.matchAll(/^\| ([^|]+) \| FAIL \|/gmu)].map((match) => match[1]);
  const failureBlock = rendered.split("## Failures\n")[1]?.split("\n## ")[0] ?? "";
  const fromSummary = [...failureBlock.matchAll(/`([^`]+)`/gu)].map((match) => match[1]);
  assert.deepEqual(fromLedger, failed);
  assert.deepEqual(fromSummary, failed);
  assert.doesNotMatch(rendered, /Failed MUST clauses:/u);
  assert.match(rendered, /Legacy Section 9 diagnostics \(not Core record verdicts\)/u);
  return { failed, rendered };
}

test("the failure summary and record ledger follow the same observed record as assessment.json", () => {
  const { failed } = checkViews([
    {
      caseId: record.caseId,
      outcome: "fail",
      detail: "The synthetic observation violates this one record.",
      evidence: [{ source: "fixture", observation: "An expected marker is absent." }],
    },
  ]);
  assert.deepEqual(failed, [record.requirement.id]);
});

test("an aggregate legacy failure cannot turn missing record evidence into a record failure or pass", () => {
  const { failed, rendered } = checkViews([
    {
      caseId: record.caseId,
      outcome: "not-run",
      reason: reason.fixture("report-fixture", "The fixture has no observation for this record."),
    },
  ]);
  assert.deepEqual(failed, []);
  assert.match(rendered, /\| record-fixture \| NOT RUN \|/u);
  assert.match(rendered, /This is not a complete-pass claim/u);
});

test("case-only runs still show legacy failures without implying a Core record ledger", () => {
  const rendered = renderMarkdown(diagnostics);
  assert.match(rendered, /Failed MUST clauses:/u);
  assert.doesNotMatch(rendered, /Full record ledger/u);
});
