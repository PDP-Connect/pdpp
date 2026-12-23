// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2562 (AS-46a, AS-46b, AS-46d): the owner-lifecycle cases that observe these three duties give each record its own
// verdict. A record bound through LEGACY_RECORD_CASES reads that verdict; the aggregate never stands in for it, so a
// case that returned none left the record an Error on the reader page.

import assert from "node:assert/strict";
import { test } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { lifecycleTarget } from "./fixtures/lifecycle-target.ts";

const RECORDS = ["AS-46a", "AS-46b", "AS-46d"] as const;
const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
const planned = plan.cases.filter(({ requirement }) => (RECORDS as readonly string[]).includes(requirement.id));

test("each of AS-46a, AS-46b and AS-46d plans the cases that observe it", () => {
  const byRecord = (id: string) => planned.filter(({ requirement }) => requirement.id === id).map(({ legacy }) => legacy?.caseId);
  assert.deepEqual(byRecord("AS-46a"), ["AS-46/P7-security-revocation-offers-later-disposition"]);
  assert.deepEqual(byRecord("AS-46b"), [
    "AS-46/P9-decommission-shows-undelivered-erasure",
    "AS-46/P9-decommission-distinguishes-four-disposition-stages",
  ]);
  assert.deepEqual(byRecord("AS-46d"), ["AS-42/P1-keep-then-owner-erasure"]);
});

test("a run of those cases gives every record its own verdict, never the missing-verdict error", async () => {
  const ids = new Set(planned.map(({ legacy }) => legacy?.caseId));
  const cases = LIFECYCLE_DURABILITY_CASES.filter(({ caseId }) => ids.has(caseId));
  assert.equal(cases.length, ids.size);
  const context = makeContext(lifecycleTarget(), []);
  const results: Awaited<ReturnType<typeof runCase>>[] = [];
  for (const testCase of cases) {
    results.push(await runCase(testCase, context));
  }
  // A case may judge more records than these three (P7 also judges 7.15-4 under its own Core condition); each of these
  // it plans for carries its own verdict.
  for (const { legacy, requirement } of planned) {
    const result = results.find(({ caseId }) => caseId === legacy?.caseId);
    assert.ok(result?.byRecord?.[requirement.id], `${legacy?.caseId} carries a verdict for ${requirement.id}`);
  }
  const decided = legacyAssertionResults(plan, results).filter(({ caseId }) => RECORDS.some((id) => caseId.endsWith(`@${id}`)));
  assert.equal(decided.length, planned.length);
  for (const result of decided) {
    assert.notEqual(result.outcome, "error", JSON.stringify(result));
  }
});


test("decommission without an owner review control reports why it could not run", async () => {
  const testCase = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
    caseId.endsWith("/P9-decommission-distinguishes-four-disposition-stages")
  );
  assert.ok(testCase);
  const context = makeContext(lifecycleTarget(() => ({ ownerReview: undefined }) as never), []);

  const result = await runCase(testCase, context);

  assert.equal(result.outcome, "not-run");
  assert.equal(result.byRecord?.["AS-46b"]?.outcome, "not-run");
  assert.equal(result.reason?.code, "control:lifecycleDeployment.open.ownerReview");
});
