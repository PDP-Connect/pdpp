// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const HTTP_OK = /HTTP 200/u;
const REQUIRED = [
  ["7-1398-6", "7-1398-6/instance-rights-stay-with-their-stream"],
  ["7-1398-7", "7-1398-7/fan-in-requires-explicit-handles"],
  ["7-1403-6", "7-1403-6/omitting-resource-selector-serves-all-records"],
] as const;
test("record scope cases are registered in the resource assessment", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const [record, caseId] of REQUIRED) {
    const entry = plan.entries.find((planned) => planned.record.id === record);
    assert.ok(entry?.kind === "cases", `${record} is not a gap`);
    assert.ok(entry.cases.some((item) => item.caseId === caseId));
  }
});
async function run(caseId: string, fault?: (typeof REQUIRED)[number][0]) {
  const candidate = RESOURCE_CASES.find((item) => item.caseId === caseId);
  assert.ok(candidate, "the scoped resource-model probe is registered");
  const peer = await startResourceStandIn();
  try {
    if (fault) {
      peer.fault(fault);
    }
    return (await runFamilyAssertions(candidate, { families: { resources: peer } })).find(
      (item) => item.caseId === caseId
    );
  } finally {
    await peer.close();
  }
}
for (const [record, caseId] of REQUIRED) {
  test(`${record} passes with shape-only deciding exchanges`, async () => {
    const result = await run(caseId);
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
    const text = JSON.stringify(result);
    assert.match(text, HTTP_OK);
  });
  test(`${record} fails under its seeded fault`, async () => {
    const result = await run(caseId, record);
    assert.equal(result?.outcome, "fail", JSON.stringify(result));
  });
}
