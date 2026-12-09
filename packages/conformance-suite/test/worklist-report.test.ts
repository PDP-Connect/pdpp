// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderMarkdown } from "../src/report/markdown.ts";
import type { RecordSummary } from "../src/report/record-result.ts";
import type { CaseResult, ConformanceReport } from "../src/report/result.ts";
import { buildReport } from "../src/report/result.ts";
import { shareableReport } from "../src/report/shareable.ts";
import { INPUT, reason } from "../src/report/verdict.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

type Selected = Extract<RecordSummary, { state: "selected" }>;
const FAILURE_CASE = "AS-1/inert-worklist-failure";
const AT = "2026-12-09T00:00:00.000Z";
const PRIVATE_MARKER = "fixture-private-content-do-not-project";

function selected(
  id: string,
  verdict: Selected["verdict"],
  reasons: Selected["reasons"] = [],
  caseIds: readonly string[] = []
): RecordSummary {
  assert.equal(requirementRecord(id).id, id);
  return { id, state: "selected", verdict, evidenceMode: "observed", reasons, caseIds };
}

function reportFixture(): ConformanceReport {
  const failure: CaseResult = {
    caseId: FAILURE_CASE,
    requirementId: "AS-1",
    assertion: "Inert published HTTP status",
    detail: PRIVATE_MARKER,
    outcome: "fail",
    durationMs: 0,
    evidence: [{
      request: { method: "POST", url: `https://example.invalid/${PRIVATE_MARKER}`, headers: { "x-fixture": PRIVATE_MARKER } },
      response: { status: 400, headers: { "x-fixture": PRIVATE_MARKER }, body: PRIVATE_MARKER },
    }],
  };
  const base = buildReport({
    suite: { name: "inert worklist fixture", version: "0.0.0", revision: SPEC_SOURCE.revision, dirty: false },
    target: { id: "inert-worklist-target", version: "1", baseUrl: "https://example.invalid", roles: ["authorization-server"] },
    run: { startedAt: AT, finishedAt: AT, timestampsFixed: true },
    cases: [failure],
  });
  const records: readonly RecordSummary[] = [
    selected("AS-2d", "fail", [reason.violation("Second failure has no captured exchange.")]),
    selected("AS-2a", "not-run", [reason.blockedBy("AS-1", "Blocked until the first fix.")]),
    selected("AS-1", "fail", [reason.violation(PRIVATE_MARKER)], [FAILURE_CASE]),
    selected("AS-2b", "not-run", [reason.blockedBy("AS-2d", "Secondary blocker."), reason.blockedBy("AS-1", "First blocker.")]),
    selected("AS-2c", "not-run", [reason.blockedBy("AS-1", "Blocked until the first fix.")]),
    selected("AS-3a", "warning", [reason.shouldDeparture("Non-blocking fixture warning.")]),
    selected("AS-3b", "not-run", [reason.control("shared-control", "Provide the same control.")]),
    selected("AS-4", "not-run", [reason.control("shared-control", "Provide a differently worded reason.")]),
    selected("AS-5a", "not-run", [reason.input(INPUT.review("approval-screen"), "Judge the review screen.")]),
    selected("AS-5b", "not-run", [reason.input(INPUT.statementList, "Provide the statement list.")]),
    selected("AS-5c", "inconclusive", [reason.rerun("The first run did not decide the record.")]),
    selected("AS-6a", "pass"),
    { id: "AS-6b", caseIds: [], state: "uncovered", why: "no-case", text: "No case." },
    { id: "AS-6c", caseIds: [], state: "not-applicable", basis: { code: "role:client", role: "client" } },
  ];
  return {
    ...base,
    records,
    capabilityConsistency: {
      caseId: "capability-consistency",
      outcome: "not-run",
      findings: [{
        item: "views", answer: null, outcome: "not-run",
        reason: reason.control(INPUT.capability("views"), "The capability answer is missing."),
      }],
    },
  };
}

test("the shareable worklist puts the failure blocking three records first and allocates every open record once", () => {
  const report = reportFixture();
  const shareable = shareableReport(report);
  const list = shareable.worklist;
  assert.ok(list, "report.json needs the actionable worklist, in addition to its full records");
  assert.deepEqual(list.actions.filter(({ action }) => action === "fix-fail").map(({ key, records }) => [
    key, records.map(({ id }) => id),
  ]), [["AS-1", ["AS-1", "AS-2a", "AS-2b", "AS-2c"]], ["AS-2d", ["AS-2d"]]]);
  assert.equal(list.actions[0]?.key, "AS-1");
  assert.deepEqual(list.actions.find(({ key }) => key === "shared-control")?.records.map(({ id }) => id), ["AS-3b", "AS-4"]);
  assert.equal(list.actions.find(({ key }) => key === "approval-screen")?.action, "judge-screen");
  assert.equal(list.actions.find(({ key }) => key === "statement-list")?.action, "statement-list");
  assert.equal(list.actions.find(({ key }) => key === "undecided")?.action, "rerun");
  assert.equal(list.actions.find(({ key }) => key === "views")?.capability?.outcome, "not-run");
  assert.deepEqual(list.warnings.flatMap(({ records }) => records.map(({ id }) => id)), ["AS-3a"]);
  const assigned = [...list.actions, ...list.warnings].flatMap(({ records }) => records.map(({ id }) => id));
  const wanted = (report.records ?? []).flatMap((row) => row.state === "selected" && row.verdict !== "pass" ? [row.id] : []);
  assert.equal(new Set(assigned).size, assigned.length);
  assert.deepEqual([...assigned].sort(), [...wanted].sort());
  assert.deepEqual(shareable.records, report.records, "the worklist does not replace or filter the record ledger");
});

test("Markdown opens with the JSON worklist, pins the Core link, and keeps all verdicts and scopes in the ledger", () => {
  const report = reportFixture();
  const published = shareableReport(report);
  const read = (markdown: string) => markdown.split("\n# ", 1)[0];
  const markdown = renderMarkdown(published);
  const worklist = read(markdown);
  assert.ok(worklist);
  assert.ok(markdown.startsWith("## Worklist\n"));
  assert.equal(read(renderMarkdown(report)), worklist);
  const reference = published.worklist?.actions[0]?.records[0]?.requirement;
  assert.equal(reference?.coreLine, requirementRecord("AS-1").coreLine);
  assert.equal(reference?.href, `https://github.com/PDP-Connect/pdpp/blob/${SPEC_SOURCE.revision}/spec-core.md#L${requirementRecord("AS-1").coreLine}`);
  assert.ok(reference?.href && worklist.includes(reference.href));
  assert.ok(worklist.includes("observed HTTP status 400"));
  assert.ok(!worklist.includes(PRIVATE_MARKER));
  assert.ok(!JSON.stringify(published.worklist).includes(PRIVATE_MARKER));
  assert.deepEqual(published.worklist?.actions[0]?.observed, [{ caseId: FAILURE_CASE, httpStatuses: [400] }]);
  assert.equal(published.worklist?.actions[1]?.observed, undefined);
  assert.ok(markdown.includes("### Full record ledger"));
  assert.ok(markdown.includes("| AS-6a | PASS |"));
  assert.ok(markdown.includes("| AS-6b | UNCOVERED |"));
  assert.ok(markdown.includes("| AS-6c | NOT APPLICABLE |"));
});
