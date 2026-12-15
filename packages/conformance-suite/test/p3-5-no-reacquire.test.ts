// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// P3-5 (Core 2669): "Choosing not to reacquire does not fail this case." The sentence gives the client a choice and binds
// no one, so no outside test can break it. What a test can show is that the narrowing case obeys it: the case asks the
// authorization server for an erased old grant and a distinct new one, never for a reacquisition by the client, and it
// answers only for the record that states the server's duty.

import assert from "node:assert/strict";
import { it } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { NOT_TESTED_DIRECTLY } from "../src/requirements/not-tested.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { lifecycleTarget, recordedOwnerReview } from "./fixtures/lifecycle-target.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const NARROWING = "AS-46/P3-narrowing-erases-old-grant-and-binds-new-fields";
const narrowing = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) => caseId === NARROWING);

it("a narrowing after which the client never reacquires passes, and answers for P3-2 alone", async () => {
  assert.ok(narrowing);
  // The stand-in client does nothing after the owner narrows: it holds the old grant's answer and never asks for new data.
  const result = await runCase(narrowing, makeContext(lifecycleTarget(recordedOwnerReview), []));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
  assert.deepEqual(Object.keys(result.byRecord ?? {}), ["P3-2"]);
});

it("the authorization server that keeps the old grant fails the same case, so passing is not the case's default", async () => {
  assert.ok(narrowing);
  const result = await runCase(narrowing, makeContext(lifecycleTarget(recordedOwnerReview, "narrow-in-place"), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  assert.equal(result.byRecord?.["P3-2"]?.outcome, "fail");
});

it("P3-5 stays a record that states no duty, with Core 2669 as its reason, and no case claims it", () => {
  const listed = NOT_TESTED_DIRECTLY.find(({ id }) => id === "P3-5");
  assert.ok(listed);
  assert.match(listed.reason, /Core 2669/u);
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  assert.equal(plan.entries.find(({ record }) => record.id === "P3-5")?.kind, "not-tested");
});
