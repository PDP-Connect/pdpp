// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const IDS = [
  "AS-36a",
  "AS-36b",
  "AS-36c",
  "AS-36e",
  "AS-36f",
  "AS-36g",
  "AS-37a",
  "AS-37e",
  "6.8-22-mn",
  "7-1650-0",
  "6.R1289-1",
  "6.R1296-1",
] as const;
const CASE_ID = "AS-14a/authorization-family-closed-processing-permissions";
const testCase = () => {
  const value = AUTHORIZATION_CASES.find(({ caseId }) => caseId === CASE_ID);
  assert.ok(value);
  return value;
};

test("locked Core processing conditions are inapplicable only on decided empty inventory", async () => {
  const family = createAuthorizationStandIn();
  const outcomes = await runFamilyAssertions(testCase(), { families: { authorization: family } });
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const report = assessPlan({ subject: { id: "fixture", version: "0", limits: [] }, plan, results: outcomes });
  for (const id of IDS) {
    assert.equal(report.records.find(({ record }) => record.id === id)?.outcome, "not-applicable", id);
    const caseId = `${CASE_ID}@${id}`;
    const result = outcomes.find((entry) => entry.caseId === caseId);
    const { trigger } = requirementRecord(id);
    assert.ok(trigger.kind !== "unconditional");
    assert.ok(result && result.outcome === "not-applicable", id);
    assert.deepEqual(result.condition, { coreLine: trigger.coreLine, condition: trigger.condition });
    assert.ok(result.evidence.length > 0);
    assert.ok(
      plan.cases.some((entry) => entry.caseId === caseId),
      id
    );
  }
  const unsupported = outcomes.find((entry) => entry.caseId === `${CASE_ID}@AS-14a`);
  assert.equal(unsupported?.outcome, "pass");
});

test("advertising the reserved profile fails the refusal gate and cannot establish absence", async () => {
  const family = createAuthorizationStandIn();
  family.fault("6.9-7");
  const outcomes = await runFamilyAssertions(testCase(), { families: { authorization: family } });
  assert.equal(outcomes.find((entry) => entry.caseId === `${CASE_ID}@AS-14a`)?.outcome, "fail");
  assert.equal(outcomes.filter((entry) => entry.outcome === "not-applicable").length, 0);
});

test("a nonempty inventory leaves processing conditions unverified while the original refusal checks pass", async () => {
  const family = createAuthorizationStandIn();
  family.fault("O7-2");
  const outcomes = await runFamilyAssertions(testCase(), { families: { authorization: family } });
  assert.equal(outcomes.find((entry) => entry.caseId === `${CASE_ID}@AS-14a`)?.outcome, "pass");
  for (const id of IDS) {
    const result = outcomes.find((entry) => entry.caseId === `${CASE_ID}@${id}`);
    assert.ok(result?.outcome === "not-verified", id);
    assert.ok(result.missingInput.length > 40, id);
  }
});
