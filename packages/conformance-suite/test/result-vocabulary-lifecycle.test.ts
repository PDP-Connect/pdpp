// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { CaseStop, stop } from "../src/harness/case-stop.ts";
import { interimLegacyCaseVerdict } from "../src/report/interim-legacy.ts";
import { ownerOf } from "../src/report/verdict.ts";
import { deploymentCase } from "../src/tests/lifecycle-case.ts";
import * as ownerLifecycle from "../src/tests/owner-lifecycle-kit.ts";

test("A4b: missing isolated lifecycle controls are a developer action, not suite work", async () => {
  const lifecycle = deploymentCase(
    "AS-42",
    "local-missing-lifecycle-control",
    "A fixture requiring the isolated lifecycle deployment.",
    "adapter-observed",
    async () => assert.fail("There is no fixture or transport to exercise")
  );
  const raw = await lifecycle.run({ adapter: {} } as Parameters<typeof lifecycle.run>[0]);
  assert.equal(raw.outcome, "not-run");
  assert.ok("reason" in raw);
  assert.equal(raw.reason.code, "control:lifecycleDeployment");
  assert.equal(ownerOf(raw.reason.code), "developer");
  const legacy = interimLegacyCaseVerdict(raw);
  assert.equal(legacy.outcome, "not-verified");
  assert.ok("cause" in legacy);
  assert.equal(legacy.cause, "target");
});

test("A4b: the owner family identifies its missing binding before opening a fixture", async () => {
  const owner = ownerLifecycle.ownerFixtureCase("local-missing-owner-lifecycle-control", ["AS-42a"], async () =>
    assert.fail("There is no owner lifecycle fixture to open")
  );
  await assert.rejects(
    () => owner.run({} as Parameters<typeof owner.run>[0]),
    (error: unknown) => {
      assert.ok(error instanceof CaseStop);
      assert.equal(error.outcome.reason.code, "control:tokens.openOwnerLifecycle");
      return true;
    }
  );
});

test("A4b: an owner fixture gap cannot become a pass, and an observed failure still wins", () => {
  const gap = stop.fixture("captured-owner-control", "Supply the matching owner-action capture.").outcome;
  const evidence = [{ source: "local fixture", observation: "A control ran." }] as const;
  const observed = { outcome: "pass", evidence } as const;
  const failed = { outcome: "fail", detail: "A violation was already observed.", evidence } as const;
  assert.deepEqual(ownerLifecycle.joinOwnerOutcomes([observed, gap]), gap);
  assert.deepEqual(ownerLifecycle.joinOwnerOutcomes([gap, failed]), failed);
});
