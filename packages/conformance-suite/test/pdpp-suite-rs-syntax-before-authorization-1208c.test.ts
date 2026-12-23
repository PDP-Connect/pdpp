// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { object } from "../src/tests/resource-family-kit.ts";

const REDACTED_EVIDENCE = /Deciding HTTP .*shape/u;
const PRIVATE_VALUES = /Bearer |label\.x|Fields outside the grant/u;
// The `wire` copy of an exchange is the private record (a87682c53f); every public view drops it, so the leak check reads the rest.
const withoutWire = (value: unknown) => JSON.stringify(value, (key, member: unknown) => (key === "wire" ? undefined : member));
const cases = [
  ["4.7-14a", "explicit-fields-syntax-before-stream"],
  ["4.7-14b", "active-grant-before-field-comparison"],
  ["4.7-14c", "stream-before-field-comparison"],
] as const;

test("dotted field syntax wins over an ungranted stream on the ordinary HTTP route", async () => {
  const family = await startResourceStandIn();
  try {
    const { instances, streams } = family.fixture.cast;
    const { token } = await family.grant([
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const url = new URL(`${family.queryBase}/streams/${encodeURIComponent(streams.related)}/records`);
    url.searchParams.set("fields", "label.x");
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}`, "PDPP-Version": "0.1" } });
    assert.equal(response.status, 400);
    const error = object(object(await response.json()).error);
    assert.equal(error.code, "invalid_request");
    assert.equal(error.param, "fields");
  } finally {
    await family.close();
  }
});

for (const [record, suffix] of cases) {
  test(`${record}: the clean peer passes and the isolated fault fails`, async () => {
    const check = RESOURCE_CASES.find(({ caseId }) => caseId === `${record}/${suffix}`);
    assert.ok(check);
    const family = await startResourceStandIn();
    try {
      const checkWire = () => runFamilyCase(check, { families: { resources: family } });
      const pass = await checkWire();
      assert.equal(pass.outcome, "pass", JSON.stringify(pass));
      assert.match(JSON.stringify(pass), REDACTED_EVIDENCE);
      assert.doesNotMatch(withoutWire(pass), PRIVATE_VALUES);
      family.fault(record);
      const fail = await checkWire();
      assert.equal(fail.outcome, "fail", JSON.stringify(fail));
    } finally {
      await family.close();
    }
  });
}

test("the three observed ordering decisions replace suite gaps", () => {
  const roles = ["resource-server"] as const;
  const current = buildAssessmentPlan({ roles });
  const changed = new Set<string>(cases.map(([record, slug]) => `${record}/${slug}`));
  const previous = buildAssessmentPlan({
    roles,
    cases: current.cases.filter(({ caseId, legacy }) => !changed.has(caseId) && legacy === undefined),
  });
  const gaps = (plan: typeof current) => plan.entries.filter(({ kind }) => kind === "gap").length;
  assert.equal(gaps(previous) - gaps(current), 3);
});
