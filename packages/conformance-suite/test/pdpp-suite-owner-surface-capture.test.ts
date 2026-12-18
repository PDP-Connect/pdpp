// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const RECORDED_REQUEST_NOT_PROOF = /The recorded request is not proof/u;

const ID = "7.18-29";
const CASE = "7.18-29/token-family-owner-erasure-confirmation";

test("owner erasure confirmation distinguishes client duties from proof", async () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  assert.equal(plan.entries.find(({ record }) => record.id === ID)?.kind, "cases");
  const scenario = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId === CASE);
  assert.ok(scenario);
  const fixture = await startClientFixture();
  try {
    const family = fixture.tokenLifecycle;
    const [pass] = await runFamilyAssertions(scenario, { families: { tokens: family } });
    assert.ok(pass?.outcome === "pass");
    assert.ok(
      pass.evidence.some(
        ({ source, observation }) => source === "Owner erasure confirmation" && observation.includes("unproven=true")
      )
    );
    assert.doesNotMatch(JSON.stringify(pass), RECORDED_REQUEST_NOT_PROOF);

    family.fault(ID);
    const [fail] = await runFamilyAssertions(scenario, { families: { tokens: family } });
    assert.equal(fail?.outcome, "fail");

    const { observeOwnerErasureConfirmation: _observe, ...noCapture } = family;
    const [unverified] = await runFamilyAssertions(scenario, { families: { tokens: noCapture } });
    assert.equal(legacyOutcomeName(unverified?.outcome), "not-verified");
  } finally {
    await fixture.close();
  }
});
