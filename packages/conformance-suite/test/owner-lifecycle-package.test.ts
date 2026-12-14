// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { REAL_PAUSE } from "../src/tests/owner-lifecycle-kit.ts";
import { OWNER_PACKAGE_CASES } from "../src/tests/owner-lifecycle-package.ts";

const packageMutations: readonly (readonly [LifecycleDefect, readonly string[]])[] = [
  ["package-delete-skips-ended-child", ["P1a-1", "P1a-3"]],
  ["report-multi-grant-complete-with-pending", ["P1a-2"]],
  ["package-retry-resets-clocks", ["P1a-3"]],
  ["package-records-wrong-instruction-clocks", ["P1a-1", "P1a-2", "P1a-3"]],
];

for (const [fault, fails] of packageMutations) {
  test(`all package records report the expected outcome for ${fault}`, async (t) => {
    const peer = await startClientFixture();
    t.after(peer.close);
    const { openOwnerLifecycle: _owner, ...tokens } = peer.tokenLifecycle;
    const openPackageLifecycle = async (defect?: LifecycleDefect) => {
      let now = Date.UTC(2027, 0, 1);
      const fixture = await createLifecycleDeployment(defect).open(now);
      assert.ok(fixture);
      const advanceTo = async (time: number) => {
        await fixture.advanceTo(time);
        now = time;
      };
      // The case pauses in real time. This stand-in keeps its own clock, so the pause moves it by the pause length.
      REAL_PAUSE.wait = async (ms) => advanceTo(now + ms);
      return { ...fixture, now: () => now, advanceTo };
    };
    for (const scenario of OWNER_PACKAGE_CASES) {
      const run = (defect?: LifecycleDefect) =>
        runFamilyAssertions(scenario, {
          families: { tokens: { ...tokens, openPackageLifecycle: () => openPackageLifecycle(defect) } },
        });
      // biome-ignore lint/performance/noAwaitInLoops: package scenarios use distinct ephemeral deployments.
      const clean = await run();
      assert.ok(
        clean.every(({ outcome }) => outcome === "pass"),
        JSON.stringify(clean)
      );
      const mutated = await run(fault);
      assert.deepEqual(
        mutated.map(({ outcome }) => outcome),
        scenario.requirements.map(({ id }) => (fails.includes(id) ? "fail" : "pass"))
      );
      const main = await runFamilyAssertions(scenario, { families: { tokens } });
      assert.ok(main.every((item) => item.outcome === "not-applicable" && item.condition.coreLine === 2660));
      // Each rests on the metadata reply that omits the package disconnect endpoint.
      assert.ok(
        main.every((item) => item.outcome === "not-applicable" && item.exchanges?.some(({ response }) => response.status === 200)),
        JSON.stringify(main)
      );
    }
  });
}
