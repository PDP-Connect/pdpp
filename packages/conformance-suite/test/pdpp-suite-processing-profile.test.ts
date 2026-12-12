// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { runFamilyBoth } from "./legacy-outcome-kit.ts";
import { legacyRecord } from "./legacy-record-kit.ts";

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
  const { typed: typedOutcomes, legacy: outcomes } = await runFamilyBoth(testCase(), {
    families: { authorization: family },
  });
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const report = assessPlan({ subject: { id: "fixture", version: "0", limits: [] }, plan, results: typedOutcomes });
  for (const id of IDS) {
    assert.equal(legacyRecord(report.records.find(({ record }) => record.id === id)).outcome, "not-applicable", id);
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
  const { legacy: outcomes } = await runFamilyBoth(testCase(), {
    families: { authorization: family },
  });
  assert.equal(outcomes.find((entry) => entry.caseId === `${CASE_ID}@AS-14a`)?.outcome, "fail");
  assert.equal(outcomes.filter((entry) => entry.outcome === "not-applicable").length, 0);
});

test("a nonempty inventory leaves processing conditions unverified while the original refusal checks pass", async () => {
  const family = createAuthorizationStandIn();
  family.fault("O7-2");
  const { legacy: outcomes } = await runFamilyBoth(testCase(), {
    families: { authorization: family },
  });
  assert.equal(outcomes.find((entry) => entry.caseId === `${CASE_ID}@AS-14a`)?.outcome, "pass");
  for (const id of IDS) {
    const result = outcomes.find((entry) => entry.caseId === `${CASE_ID}@${id}`);
    assert.ok(result?.outcome === "not-verified", id);
    assert.ok(result.missingInput.length > 40, id);
  }
});

const AUTHORITY_CASE_ID = "AS-36d/authorization-family-no-implicit-processing-authority";
const PROFILE_DUTY_IDS = ["AS-37c", "AS-37d", "C7-3", "C7-4", "C7-7"] as const;

test("on an empty advertisement a report judges AS-36d and 6.8-24a, and reads the profile duties Not applicable under Core 2660", async () => {
  const authorityCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId === AUTHORITY_CASE_ID);
  assert.ok(authorityCase);
  const { typed: typedOutcomes, legacy: outcomes } = await runFamilyBoth(authorityCase, {
    families: { authorization: createAuthorizationStandIn() },
  });
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const report = assessPlan({ subject: { id: "fixture", version: "0", limits: [] }, plan, results: typedOutcomes });
  for (const id of PROFILE_DUTY_IDS) {
    const row = report.records.find(({ record }) => record.id === id);
    assert.equal(legacyRecord(row).outcome, "not-applicable", id);
    const result = outcomes.find((entry) => entry.caseId === `${AUTHORITY_CASE_ID}@${id}`);
    assert.ok(result?.outcome === "not-applicable", id);
    const evidence = JSON.stringify(result.evidence);
    assert.ok(evidence.includes("Core 1146") && evidence.includes("Core 2660"), id);
  }
  // The suite sends a detail carrying an unsupported permission, so these are judged on its refusal, never Not applicable.
  for (const id of ["AS-36d", "6.8-24a", "6.8-24b"]) {
    assert.equal(legacyRecord(report.records.find(({ record }) => record.id === id)).outcome, "pass", id);
  }
});
