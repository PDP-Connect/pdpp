// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-39 (Core 2555) restates the grant lifecycle operation for a public client. Its own case observes only the
// retired-token query and write; it passes only with every restated component record passing in the same report.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { settleJoinedPrerequisites, type AssertionResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { SUMMARY_RECORD_COMPONENTS } from "../src/requirements/summary-components.ts";

const subject = { id: "synthetic AS", version: "1", limits: [] };
const SUMMARY = "AS-39";
const components = SUMMARY_RECORD_COMPONENTS[SUMMARY] ?? [];
const pass = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "pass",
  evidence: [{ source: "Controlled fixture", observation: "Observed." }],
});
const plan = buildAssessmentPlan({
  cases: [SUMMARY, ...components].map((id) => ({ caseId: id, requirement: requirementRecord(id) })),
  notTested: [],
  records: [SUMMARY, ...components].map((id) => requirementRecord(id)),
  roles: ["authorization-server"],
});
const rowOf = (results: readonly AssertionResult[]) =>
  assessPlan({ plan, results: [...results], subject }).records.find(({ record }) => record.id === SUMMARY);

test("AS-39 names its component records, each a Core lifecycle record", () => {
  assert.ok(components.length > 0);
  for (const id of components) assert.equal(requirementRecord(id).role, "authorization-server", id);
});

test("AS-39 passes only when every component record passes", () => {
  const all = rowOf([SUMMARY, ...components].map(pass));
  assert.ok(all?.state === "selected" && all.verdict === "pass", JSON.stringify(all));
  const [first, ...rest] = components as [string, ...string[]];
  const waiting = rowOf([
    pass(SUMMARY),
    ...rest.map(pass),
    { caseId: first, outcome: "not-run", reason: reason.fixture("one-hour-slot", "The slot result is pending.") },
  ]);
  assert.ok(waiting?.state === "selected" && waiting.verdict === "not-run", JSON.stringify(waiting));
  // The blocked-by reason resolves to the component's own reason, naming the component.
  assert.ok(waiting.reasons.some(({ text }) => text.includes(first)), JSON.stringify(waiting.reasons));
});

test("AS-39 fails with a failing component", () => {
  const [first, ...rest] = components as [string, ...string[]];
  const row = rowOf([
    pass(SUMMARY),
    ...rest.map(pass),
    { caseId: first, outcome: "fail", detail: "Contradicted.", evidence: [{ source: "s", observation: "o" }] },
  ]);
  assert.ok(row?.state === "selected" && row.verdict === "fail", JSON.stringify(row));
});

test("a joined summary keeps its own real observation and takes the outcome of exact joined components", () => {
  const make = (ids: readonly string[], results: readonly AssertionResult[]) => assessPlan({
    plan: buildAssessmentPlan({
      cases: ids.map((id) => ({ caseId: id, requirement: requirementRecord(id) })),
      records: ids.map((id) => requirementRecord(id)), roles: ["authorization-server"],
    }), subject, results: [...results],
  });
  const first = make([SUMMARY], [pass(SUMMARY)]);
  const other = make(components, components.map(pass));
  const find = (rows: typeof first.records) => rows.find(({ record }) => record.id === SUMMARY);
  const records = [...first.records, ...other.records];
  const cases = [...first.required, ...other.required, ...first.should, ...other.should, ...first.may, ...other.may];
  assert.equal(find(settleJoinedPrerequisites(records, cases))?.state, "selected");
  const joined = find(settleJoinedPrerequisites(records, cases));
  assert.ok(joined?.state === "selected" && joined.verdict === "pass");
  const absent = find(settleJoinedPrerequisites(first.records, cases));
  assert.ok(absent?.state === "selected" && absent.verdict === "not-run");
  const noOwn = find(settleJoinedPrerequisites(records, cases.filter(({ caseId }) => caseId !== SUMMARY)));
  assert.ok(noOwn?.state === "selected" && noOwn.verdict === "not-run");
});

test("AS-39 is Not run when a component is not in the report", () => {
  const partial = buildAssessmentPlan({
    cases: [{ caseId: SUMMARY, requirement: requirementRecord(SUMMARY) }],
    notTested: [],
    records: [requirementRecord(SUMMARY)],
    roles: ["authorization-server"],
  });
  const row = assessPlan({ plan: partial, results: [pass(SUMMARY)], subject }).records.find(({ record }) => record.id === SUMMARY);
  assert.ok(row?.state === "selected" && row.verdict === "not-run", JSON.stringify(row));
});
