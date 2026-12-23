import assert from "node:assert/strict";
import { test } from "node:test";
import { reason } from "../src/report/verdict.ts";
import { withPermissionVerdict } from "../src/tests/authorization-family-admission.ts";

test("permission evidence cannot substitute for an absent ordinary grant control", () => {
  const missing = { outcome: "not-run" as const, reason: reason.fixture("ordinary-grant-control", "An ordinary issued grant.") };
  const pass = { outcome: "pass" as const, evidence: [{ source: "fixture", observation: "observed" }] as const };
  assert.equal(withPermissionVerdict(missing, pass)["AS-36d"].outcome, "not-run");
  assert.equal(withPermissionVerdict(missing, pass)["6.8-24a"].outcome, "not-run");
});
