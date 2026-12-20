import assert from "node:assert/strict";
import { test } from "node:test";
import { CaseStop, stop } from "../src/harness/case-stop.ts";
import { secondRunOf } from "../src/harness/families/flip-auth-privacy.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { atOtherOwnerPageStage, matchesPreregisteredCallback, otherOwnerSetupProblem } from "../src/harness/seed/other-owner-server.ts";

test("the ordinary second-owner journey receives only its own allocated callback", () => {
  const run = {
    bases: { as: "http://127.0.0.1:31001", rs: "http://127.0.0.1:31001", callback: "http://127.0.0.1:31210" },
    parameters: { clients: [{ name: "client", type: "public", registration: "preregistered" }] },
    secrets: {},
  } as unknown as KitRun;
  const fixture = {
    id: "fixture-child", health: "http://127.0.0.1:31002/health", instance: 2,
    values: { as: "http://127.0.0.1:31002", rs: "http://127.0.0.1:31002", callback: "http://127.0.0.1:31211" },
    stop: async () => ({ clean: true }),
  };
  const child = secondRunOf(run, fixture);
  assert.equal(child.bases.callback, fixture.values.callback);
  assert.equal(otherOwnerSetupProblem(run, child), undefined);
  assert.equal(matchesPreregisteredCallback(child, `${String(fixture.values.callback)}/callback`), true);
  assert.equal(matchesPreregisteredCallback(child, run.bases.callback + "/callback"), false);
  assert.equal(otherOwnerSetupProblem(run, { ...child, bases: { ...child.bases, callback: String(run.bases.callback) } }), "callback");
  const noChildCallback = secondRunOf(run, { ...fixture, values: { as: fixture.values.as, rs: fixture.values.rs } });
  assert.equal(noChildCallback.bases.callback, undefined);
  assert.equal(otherOwnerSetupProblem(run, noChildCallback), "callback");
});

test("a page-control stop identifies the isolated-stage name without copying page data", async () => {
  for (const stage of ["sign-in", "review"] as const) {
    await assert.rejects(atOtherOwnerPageStage(stage, async () => {
      throw stop.control("kit.pages", "inert private page text");
    }), (error) => {
      assert.ok(error instanceof CaseStop);
      assert.equal(error.outcome.reason.code, `control:lifecycleDeployment.issue.secondOwner.pages-${stage}`);
      assert.doesNotMatch(error.message, /private page text/u);
      return true;
    });
  }
  assert.equal(await atOtherOwnerPageStage("sign-in", async () => "ok"), "ok");
});
