import assert from "node:assert/strict";
import { test } from "node:test";
import { CaseStop, stop } from "../src/harness/case-stop.ts";
import { withObservedPush } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { atOtherOwnerPageStage, secondOwnerInstancePicker } from "../src/harness/seed/other-owner-server.ts";
import type { Evidence } from "../src/report/result.ts";
import { missingRecoveryOwnershipEvidence } from "../src/tests/lifecycle-recovery.ts";

test("the ordinary multi-instance picker is given the isolated owner's observed connection", async () => {
  const isolated = secondOwnerInstancePicker({ multiInstance: true }, "synthetic-second-owner-connection");
  assert.equal(await isolated.ownerInstance?.(), "synthetic-second-owner-connection");
  assert.deepEqual(secondOwnerInstancePicker({ multiInstance: false }, undefined), {});
  assert.throws(() => secondOwnerInstancePicker({ multiInstance: true }, undefined), /first seeded connection/u);
});

test("only existing sanitized push evidence survives an ordinary owner review stop", async () => {
  const evidence: Evidence = {
    request: { method: "POST", url: "https://example.invalid/par", headers: {} },
    response: { status: 201, headers: {}, body: "" },
  };
  const pageStop = stop.control("kit.pages", "inert text that must not reach the report");
  await assert.rejects(atOtherOwnerPageStage("review", async () => {
    throw withObservedPush(pageStop, evidence);
  }), (error) => {
    assert.ok(error instanceof CaseStop);
    assert.equal(error.outcome.reason.code, "control:lifecycleDeployment.issue.secondOwner.pages-review");
    assert.deepEqual(error.exchange, evidence);
    assert.doesNotMatch(error.message, /inert text/u);
    return true;
  });
  assert.equal(withObservedPush(pageStop), pageStop);
  const verdict = missingRecoveryOwnershipEvidence(null, "control stop control:lifecycleDeployment.issue.secondOwner.pages-review", [evidence]);
  assert.equal(verdict?.outcome, "not-run");
  assert.deepEqual(verdict?.evidence, [evidence]);
});
