// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import type { CaseVerdict } from "../src/harness/runner.ts";
import { legacyOutcomeName } from "../src/harness/runner.ts";
import { deploymentCase } from "../src/tests/lifecycle-case.ts";

function exercise(run: () => Promise<CaseVerdict>) {
  const scenario = deploymentCase("LC-1", "test", "Test cleanup", "adapter-observed", run);
  return scenario.run({
    adapter: {
      lifecycleDeployment: {
        adapterId: "test",
        operationSurfaces: ["operation"],
        storageSurfaces: ["storage"],
        failureDomains: ["domain"],
        open: async () => ({
          close: () => Promise.reject(new Error("synthetic cleanup error")),
        }),
      },
    },
  } as unknown as Parameters<typeof scenario.run>[0]);
}

test("cleanup does not hide an observed lifecycle violation", async () => {
  const verdict = await exercise(async () => ({ outcome: "fail", detail: "observed violation" }));
  assert.equal(verdict.outcome, "fail");
  assert.ok("detail" in verdict);
  assert.equal(verdict.detail, "observed violation");
});

test("cleanup failure leaves an otherwise successful fixture unverified", async () => {
  const verdict = await exercise(async () => ({ outcome: "pass" }));
  assert.equal(legacyOutcomeName(verdict.outcome), "not-verified");
});

test("cleanup never replaces the primary scenario error", async () => {
  const primary = new Error("primary scenario error");
  await assert.rejects(
    async () => exercise(() => Promise.reject(primary)),
    (error) => error === primary
  );
});
