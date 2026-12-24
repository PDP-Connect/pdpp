// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-44 P1a on a target that runs on its real clock, as a deployed product does. The stand-in refuses a fixed
// start instant exactly as the kit's launcher does (a control stop), so the case takes the real-clock path: the ending
// of each grant is judged inside the window of the request that ended it. A defect the virtual-clock test catches must
// also be caught here, and a clean server must pass.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { stop } from "../src/harness/case-stop.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { createLifecycleDeployment } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_RECORDED_EVENT_CASES } from "../src/tests/lifecycle-recorded-events.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const SUFFIX = "/P1a-partial-multi-grant-action-records-each-grant";
const FIXED_START = Date.UTC(2026, 0, 1);

const realClockTarget = (defect?: LifecycleDefect): TargetAdapter => {
  const deployment = createLifecycleDeployment(defect);
  return {
    baseUrl: "https://fixture.invalid",
    targetId: "lifecycle-real-clock",
    targetVersion: "1",
    roles: ["authorization-server"],
    capabilities: {
      blobs: false,
      incrementalSync: false,
      ownerTokens: false,
      refreshTokens: true,
      selfExport: false,
      separatedDeployment: false,
      singleUseGrants: true,
      views: false,
    },
    lifecycleDeployment: {
      ...deployment,
      open: async (time, lifetimes) => {
        // The product opens at its own current time, whatever instant the case names.
        const fixture = await deployment.open(Math.max(time, Date.now()), lifetimes);
        return (
          fixture && {
            ...fixture,
            advanceTo: async (at) => {
              // The product's clock is its own: an instant before the fixture opened is a missing control.
              if (at < Date.now() - 1000) {
                throw stop.control("lifecycleDeployment.open.advanceTo", "The product runs on its real clock.");
              }
              await fixture.advanceTo(at);
            },
          }
        );
      },
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    revokeGrant: () => Promise.resolve(),
    setup: () => Promise.resolve({ streams: [] }),
    teardown: () => Promise.resolve(),
  };
};

const scenario = () => {
  const found = LIFECYCLE_RECORDED_EVENT_CASES.find(({ caseId }) => caseId.endsWith(SUFFIX));
  assert.ok(found);
  return found;
};

it("P1a on the real clock: a clean server passes", async () => {
  assert.ok(FIXED_START < Date.now());
  const result = await runCase(scenario(), makeContext(realClockTarget(), []));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

for (const defect of [
  "report-multi-grant-complete-with-pending",
  "discard-recorded-grants-on-partial-write",
  "replace-interrupted-instruction-on-retry",
  "accept-long-after-ending",
] as const) {
  it(`P1a on the real clock: catches ${defect}`, async () => {
    const result = await runCase(scenario(), makeContext(realClockTarget(defect), []));
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

it("P1a on the real clock: accepts a delete committed but not acknowledged before the interruption", async () => {
  const result = await runCase(scenario(), makeContext(realClockTarget("commit-interrupted-child-write"), []));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("P1a on the real clock: accepts a deletion recorded one millisecond after the ending of the same request", async () => {
  const result = await runCase(scenario(), makeContext(realClockTarget("accept-just-after-ending"), []));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});
