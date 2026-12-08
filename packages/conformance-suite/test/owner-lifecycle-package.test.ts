// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { OWNER_PACKAGE_CASES } from "../src/tests/owner-lifecycle-package.ts";
import type { LifecycleDefect } from "./fixtures/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";

const packageMutations: readonly (readonly [string, LifecycleDefect, string?])[] = [
  ["P1a-1", "package-delete-skips-ended-child"],
  ["P1a-2", "report-multi-grant-complete-with-pending", "P1a-3"],
  ["P1a-3", "package-retry-resets-clocks", "P1a-2"],
];

for (const [record, fault, sibling] of packageMutations) {
  test(`${record} detects package fault ${fault} through the shared credential`, async (t) => {
    const peer = await startClientFixture();
    t.after(peer.close);
    const scenario = OWNER_PACKAGE_CASES.find(({ requirements }) => requirements.some(({ id }) => id === record));
    assert.ok(scenario);
    const run = (defect?: LifecycleDefect) =>
      runFamilyAssertions(scenario, {
        families: {
          tokens: {
            ...peer.tokenLifecycle,
            async openOwnerLifecycle() {
              let now = Date.UTC(2027, 0, 1);
              const fixture = await createLifecycleDeployment(defect).open(now);
              assert.ok(fixture);
              return {
                ...fixture,
                now: () => now,
                advanceTo: async (time) => {
                  await fixture.advanceTo(time);
                  now = time;
                },
              };
            },
          },
        },
      });
    const clean = await run();
    assert.ok(
      clean.every(({ outcome }) => outcome === "pass"),
      JSON.stringify(clean)
    );
    const mutated = await run(fault);
    const resultFor = (id: string) => mutated[scenario.requirements.findIndex((requirement) => requirement.id === id)];
    assert.equal(resultFor(record)?.outcome, "fail", JSON.stringify(mutated));
    if (sibling) {
      assert.equal(resultFor(sibling)?.outcome, "pass", JSON.stringify(mutated));
    }
    const main = await runFamilyAssertions(scenario, { families: { tokens: peer.tokenLifecycle } });
    assert.ok(main.every((item) => item.outcome === "not-verified" && item.missingInput.includes("issued package")));
  });
}
