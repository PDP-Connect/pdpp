// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const PRIVATE_NOTICE = /keep using its existing copy|erasure exclusions|Bearer /u;
const cases = [
  ["7.12-1", "owner-revokes-before-narrower-grant"],
  ["7.12-2", "narrowing-explains-delete"],
  ["7.12-3", "narrowing-explains-keep"],
] as const;
const caseId = (id: string, suffix: string) => `${id}/authorization-family-${suffix}`;

for (const [id, suffix] of cases) {
  test(`${id} clean and isolated fault on the real owner narrowing route`, async () => {
    const check = AUTHORIZATION_CASES.find((candidate) => candidate.caseId === caseId(id, suffix));
    assert.ok(check, "the suite must register the exact owner narrowing record");
    const clean = createAuthorizationStandIn();
    const passed = await runFamilyCase(check, { families: { authorization: clean } });
    assert.equal(passed.outcome, "pass", JSON.stringify(passed));
    assert.doesNotMatch(JSON.stringify(passed), PRIVATE_NOTICE);
    const faulty = createAuthorizationStandIn();
    faulty.fault(id);
    const failed = await runFamilyCase(check, { families: { authorization: faulty } });
    assert.equal(failed.outcome, "fail", JSON.stringify(failed));
  });
}

test("each narrowing record gets one deciding family case in place of a gap", () => {
  const roles = ["authorization-server"] as const;
  const current = buildAssessmentPlan({ roles });
  const ids = new Set(cases.map(([id, suffix]) => caseId(id, suffix)));
  const prior = buildAssessmentPlan({
    roles,
    cases: current.cases.filter(({ caseId: key, legacy }) => !ids.has(key) && legacy === undefined),
  });
  const gaps = (plan: typeof current) => plan.entries.filter(({ kind }) => kind === "gap").length;
  assert.equal(gaps(prior) - gaps(current), 3);
  for (const [id, suffix] of cases) {
    const entry = current.entries.find(({ record }) => record.id === id);
    assert.equal(entry?.kind, "cases");
    if (entry?.kind === "cases") {
      assert.deepEqual(
        entry.cases.map((x) => x.caseId),
        [caseId(id, suffix)]
      );
    }
  }
});
