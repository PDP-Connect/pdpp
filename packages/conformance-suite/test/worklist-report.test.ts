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
import { buildWorklist } from "../src/report/worklist.ts";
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
    evidence: [
      {
        request: {
          method: "POST",
          url: `https://example.invalid/${PRIVATE_MARKER}`,
          headers: { "x-fixture": PRIVATE_MARKER },
        },
        response: { status: 400, headers: { "x-fixture": PRIVATE_MARKER }, body: PRIVATE_MARKER },
      },
    ],
  };
  const base = buildReport({
    suite: { name: "inert worklist fixture", version: "0.0.0", revision: SPEC_SOURCE.revision, dirty: false },
    target: {
      id: "inert-worklist-target",
      version: "1",
      baseUrl: "https://example.invalid",
      roles: ["authorization-server"],
    },
    run: { startedAt: AT, finishedAt: AT, timestampsFixed: true },
    cases: [failure],
  });
  const records: readonly RecordSummary[] = [
    selected("AS-2d", "fail", [reason.violation("Second failure has no captured exchange.")]),
    selected("AS-2a", "not-run", [reason.blockedBy("AS-1", "Blocked until the first fix.")]),
    selected("AS-1", "fail", [reason.violation(PRIVATE_MARKER)], [FAILURE_CASE]),
    selected("AS-2b", "not-run", [
      reason.blockedBy("AS-2d", "Secondary blocker."),
      reason.blockedBy("AS-1", "First blocker."),
    ]),
    selected("AS-2c", "not-run", [reason.blockedBy("AS-1", "Blocked until the first fix.")]),
    selected("AS-3a", "warning", [reason.shouldDeparture("Non-blocking fixture warning.")]),
    selected("AS-3b", "not-run", [
      reason.control("shared-control", "Provide the same control."),
      reason.control(INPUT.capability("views"), "Answer the linked capability."),
    ]),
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
      findings: [
        {
          item: "views",
          answer: null,
          outcome: "not-run",
          reason: reason.control(INPUT.capability("views"), "The capability answer is missing."),
        },
      ],
    },
  };
}

test("the shareable worklist prioritizes decisive fixes and retains every open record and cause", () => {
  const report = reportFixture();
  const shareable = shareableReport(report);
  const list = shareable.worklist;
  assert.ok(list, "report.json needs the actionable worklist, in addition to its full records");
  assert.deepEqual(
    list.actions
      .filter(({ action }) => action === "fix-fail")
      .map(({ key, records: members }) => [key, members.map(({ id }) => id)]),
    [
      ["AS-1", ["AS-1", "AS-2a", "AS-2b", "AS-2c"]],
      ["AS-2d", ["AS-2b", "AS-2d"]],
    ]
  );
  assert.equal(list.actions[0]?.key, "AS-1");
  assert.equal(list.actions[0]?.touches, 4);
  assert.equal(list.actions[0]?.decides, 3);
  assert.equal(list.actions[0]?.owner, "product");
  assert.deepEqual(
    list.actions.find(({ key }) => key === "shared-control")?.records.map(({ id }) => id),
    ["AS-3b", "AS-4"]
  );
  assert.equal(list.actions.find(({ key }) => key === "approval-screen")?.action, "judge-screen");
  assert.equal(list.actions.find(({ key }) => key === "statement-list")?.action, "statement-list");
  assert.equal(list.actions.find(({ key }) => key === "undecided")?.action, "rerun");
  assert.equal(list.actions.find(({ key }) => key === "views")?.capability?.outcome, "not-run");
  assert.deepEqual(
    list.warnings.flatMap(({ records }) => records.map(({ id }) => id)),
    ["AS-3a"]
  );
  const assigned = [...list.actions, ...list.warnings].flatMap(({ records }) => records.map(({ id }) => id));
  const wanted = (report.records ?? []).flatMap((row) =>
    row.state === "selected" && row.verdict !== "pass" ? [row.id] : []
  );
  assert.equal(assigned.filter((id) => id === "AS-2b").length, 2);
  assert.equal(assigned.filter((id) => id === "AS-3b").length, 2);
  assert.deepEqual(
    [...new Set(assigned)].sort((a, b) => a.localeCompare(b)),
    [...wanted].sort((a, b) => a.localeCompare(b))
  );
  assert.deepEqual(shareable.records, report.records, "the worklist does not replace or filter the record ledger");
});

test("Markdown opens with the JSON worklist, pins the Core link, and keeps all verdicts and scopes in the ledger", () => {
  const report = reportFixture();
  const published = shareableReport(report);
  const read = (text: string) => text.split("\n# ", 1)[0];
  const markdown = renderMarkdown(published);
  const worklist = read(markdown);
  assert.ok(worklist);
  assert.ok(markdown.startsWith("## Worklist\n"));
  assert.equal(read(renderMarkdown(report)), worklist);
  const reference = published.worklist?.actions[0]?.records[0]?.requirement;
  assert.equal(reference?.coreLine, requirementRecord("AS-1").coreLine);
  assert.equal(
    reference?.href,
    `https://github.com/PDP-Connect/pdpp/blob/${SPEC_SOURCE.revision}/spec-core.md#L${requirementRecord("AS-1").coreLine}`
  );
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

test("transitive blocked-by chains keep each reachable terminal fail, once per group", () => {
  const records = [
    selected("AS-5a", "not-run", [reason.blockedBy("AS-2a", "Wait for the first dependency.")]),
    selected("AS-2d", "fail", [reason.violation("A later failure.")]),
    selected("AS-2a", "not-run", [
      reason.blockedBy("AS-2d", "Also blocked by the later failure."),
      reason.blockedBy("AS-2b", "Wait for the intermediate dependency."),
    ]),
    selected("AS-2b", "not-run", [
      reason.blockedBy("AS-2a", "This branch returns to the previous dependency."),
      reason.blockedBy("AS-1", "This branch ends at a failure."),
    ]),
    selected("AS-1", "fail", [reason.violation("The first failure.")]),
  ];
  const list = buildWorklist({ records });
  assert.ok(list);
  assert.deepEqual(
    list.actions.map(({ action, key, records: members }) => [action, key, members.map(({ id }) => id)]),
    [
      ["fix-fail", "AS-1", ["AS-1", "AS-2a", "AS-2b", "AS-5a"]],
      ["fix-fail", "AS-2d", ["AS-2a", "AS-2b", "AS-2d", "AS-5a"]],
    ]
  );
  assert.deepEqual(list.actions[0]?.records.find(({ id }) => id === "AS-2a")?.reasonCodes, [
    "blocked-by:AS-2b",
    "blocked-by:AS-2d",
  ]);
});

test("cycles and endpoints that are missing or not a Fail do not invent a terminal failure", () => {
  const records = [
    selected("AS-1", "fail", [reason.violation("An unrelated failure.")]),
    selected("AS-2a", "not-run", [reason.blockedBy("AS-2b", "Wait for another unresolved record.")]),
    selected("AS-2b", "not-run", [reason.blockedBy("AS-2a", "The dependency returns to the first record.")]),
    selected("AS-2c", "not-run", [reason.blockedBy("AS-6b", "This record is absent from the report.")]),
    selected("AS-2d", "not-run", [reason.blockedBy("AS-5a", "The answer did not decide another record.")]),
    selected("AS-5a", "inconclusive", [
      reason.rerun("This record needs a rerun."),
      reason.blockedBy("AS-1", "An inconclusive record is not an intermediate Not run edge."),
    ]),
    selected("AS-5b", "not-run", [reason.blockedBy("AS-6a", "This record passed.")]),
    selected("AS-6a", "pass"),
  ];
  const list = buildWorklist({ records });
  assert.ok(list);
  assert.deepEqual(
    list.actions
      .filter(({ action }) => action === "fix-fail")
      .map(({ records: members }) => members.map(({ id }) => id)),
    [["AS-1"]]
  );
  assert.deepEqual(
    list.actions
      .filter(({ action }) => action === "resolve-blocker")
      .map(({ key, records: members }) => [key, members.map(({ id }) => id)]),
    [
      ["AS-2a", ["AS-2b"]],
      ["AS-2b", ["AS-2a"]],
      ["AS-5a", ["AS-2d"]],
      ["AS-6a", ["AS-5b"]],
      ["AS-6b", ["AS-2c"]],
    ]
  );
  assert.deepEqual(
    list.actions.find(({ action }) => action === "rerun")?.records.map(({ id }) => id),
    ["AS-5a"]
  );
});
