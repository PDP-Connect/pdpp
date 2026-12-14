// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 7.21-21b has two cases: the moved-clock case, which passes in every run in seconds, and the real one-hour wait, which
// confirms it. A run that does not execute the real wait must not list it as expected: the record is judged on the
// moved-clock case alone, and AS-39, which rolls it up, is not an error. A run that names the real wait, or carries an
// earlier result for it, plans it as before.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { registeredFamilyCaseList, registeredFamilyCases } from "../src/tests/family-registry.ts";

const REAL_WAIT = "7.21-21b/lifecycle-query-quota-admits-one-per-client-and-grant";
const MOVED_CLOCK = "7.21-21b/lifecycle-query-quota-holds-under-movable-clock";
const subject = { id: "fake adapter", version: "0", limits: [] };
const ids = (cases: readonly { caseId: string }[]) => cases.map(({ caseId }) => caseId);

test("an ordinary plan does not list the real-wait case, and the moved-clock case stays", () => {
  assert.ok(!ids(registeredFamilyCases()).includes(REAL_WAIT));
  assert.ok(ids(registeredFamilyCases()).includes(MOVED_CLOCK));
});

test("the real-wait case stays registered, so it runs by its id", () => {
  assert.ok(registeredFamilyCaseList().some(({ caseId }) => caseId === REAL_WAIT));
});

test("a run that asks for the real-wait case plans it", () => {
  assert.ok(ids(registeredFamilyCases(new Set([REAL_WAIT]))).includes(REAL_WAIT));
});

test("7.21-21b with only the moved-clock result is judged on it, with no suite error", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const item = plan.cases.find(({ caseId }) => caseId === MOVED_CLOCK);
  assert.ok(item);
  const report = assessPlan({
    subject,
    plan,
    results: [{ caseId: MOVED_CLOCK, outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] } as never],
  });
  const row = report.records.find(({ record }) => record.id === "7.21-21b");
  assert.ok(row, "7.21-21b is planned");
  assert.ok(!JSON.stringify(row).includes("Result for 7.21-21b/lifecycle-query-quota-admits"), JSON.stringify(row));
  assert.ok(row.state === "selected" && row.verdict !== "error", JSON.stringify(row));
});

test("with the real-wait case planned and unrun, 7.21-21b is an error as before", () => {
  const plan = buildAssessmentPlan({
    roles: ["authorization-server"],
    cases: registeredFamilyCases(new Set([REAL_WAIT])),
  });
  const report = assessPlan({
    subject,
    plan,
    results: [{ caseId: MOVED_CLOCK, outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] } as never],
  });
  const row = report.records.find(({ record }) => record.id === "7.21-21b");
  assert.ok(JSON.stringify(row).includes(REAL_WAIT), JSON.stringify(row));
});
