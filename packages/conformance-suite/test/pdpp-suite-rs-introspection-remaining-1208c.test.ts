// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { RESOURCE_FAULTS } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const PRIVATE_VALUES = /Fixture records|127\.0\.0\.1/u;
const RECORD = "8.L2052a";
const CASE = "8.L2052a/metadata-publishes-consent-resource-name";

test("the resource-name recommendation has a direct registered case rather than a gap", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const entry = plan.entries.find(({ record }) => record.id === RECORD);
  assert.equal(entry?.kind, "cases");
  assert.ok(entry.cases.some(({ caseId, legacy }) => caseId === CASE && legacy === undefined));
});

test("a clean fixture names the resource; removing only its name fails with no name in the report", async () => {
  const resourceCase = RESOURCE_CASES.find(({ caseId }) => caseId === CASE);
  assert.ok(resourceCase);
  const fault = RESOURCE_FAULTS.find((candidate) => candidate === RECORD);
  assert.ok(fault);
  const fixture = await startResourceStandIn();
  try {
    const run = () => runFamilyAssertions(resourceCase, { families: { resources: fixture } });
    const [clean] = await run();
    assert.equal(clean?.outcome, "pass");
    assert.ok(clean.evidence.some(({ observation }) => observation.includes("HTTP 200;")));
    assert.doesNotMatch(JSON.stringify(clean.evidence), PRIVATE_VALUES);
    fixture.fault(fault);
    const [missing] = await run();
    assert.equal(missing?.outcome, "fail");
    assert.ok(missing.evidence.some(({ observation }) => observation.includes("HTTP 200;")));
  } finally {
    await fixture.close();
  }
});
