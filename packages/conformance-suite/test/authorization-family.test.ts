// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import { AUTHORIZATION_FAULTS, AUTHORIZATION_MEMORY_LIMIT } from "../src/harness/families/authorization.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { AUTHORIZATION_CASES, AUTHORIZATION_EVIDENCE_GAPS } from "../src/tests/authorization-family.ts";

const planned = [
  "AS-1",
  "AS-2",
  "AS-5",
  "AS-6",
  "AS-14",
  "AS-27",
  "AS-33",
  "6.6-6",
  "6.11-4",
  "6.11-5",
  "AS-7",
  "AS-34",
  "AS-45",
  "AS-49",
  "AS-52",
  "AS-54",
  "AS-55",
  "AS-56",
  "AS-57",
  "AS-3",
  "AS-4",
  "AS-11",
  "AS-13",
  "AS-15",
  "AS-16",
  "AS-24",
  "AS-28",
  "AS-29",
  "AS-30",
  "AS-31",
  "AS-46",
  "AS-51",
  "AS-53",
  "7.2-13",
  "AS-12",
  "AS-21",
  "AS-22",
  "AS-23",
  "AS-36",
  "AS-48",
  "AS-50",
  "5.10-2",
  "5.10-4",
  "5.10-8",
  "7.4-4",
  "7.4-5",
];
const subject = { id: "In-process Authorization Server", version: "0.1", limits: [AUTHORIZATION_MEMORY_LIMIT] };
const plan = AUTHORIZATION_CASES.map(({ caseId, requirement }) => ({ caseId, requirement }));

function run(testCase: FamilyCase<"authorization">, fault?: AuthorizationFault) {
  const authorization = createAuthorizationStandIn();
  authorization.fault(fault);
  return runFamilyCase(testCase, { families: { authorization } });
}

test("every authorization case passes clean and contributes to the scoped report", async () => {
  assert.deepEqual(new Set(plan.map(({ requirement }) => requirement.id)), new Set(planned));
  assert.deepEqual(new Set(AUTHORIZATION_FAULTS), new Set(planned));
  const results = await Promise.all(AUTHORIZATION_CASES.map((testCase) => run(testCase)));
  for (const result of results) {
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  }
  const report = buildAssessmentReport({ subject, plan, results });
  assert.equal(report.exitCode, 0);
  assert.equal(report.required.length + report.should.length, plan.length);
});

for (const fault of AUTHORIZATION_FAULTS) {
  test(`the ${fault} fault fails only its own authorization cases`, async () => {
    const results = await Promise.all(AUTHORIZATION_CASES.map((testCase) => run(testCase, fault)));
    for (const [index, result] of results.entries()) {
      assert.equal(result.outcome, plan[index]?.requirement.id === fault ? "fail" : "pass", JSON.stringify(result));
    }
  });
}

test("an absent Authorization Server adapter yields a named unverified result", async () => {
  const [first] = AUTHORIZATION_CASES;
  assert.ok(first);
  assert.deepEqual(await runFamilyCase(first, {}), {
    caseId: first.caseId,
    outcome: "not-verified",
    missingInput: "Family adapter: authorization",
  });
});

test("a broader assessment keeps the missing deployment and profile inputs visible", () => {
  const report = buildAssessmentReport({
    subject,
    plan: AUTHORIZATION_EVIDENCE_GAPS,
    results: AUTHORIZATION_EVIDENCE_GAPS,
  });
  assert.equal(report.exitCode, 2);
  assert.equal(report.required.length, AUTHORIZATION_EVIDENCE_GAPS.length);
  for (const row of report.required) {
    assert.equal(row.outcome, "not-verified");
    assert.ok(row.missingInput.trim());
  }
});
