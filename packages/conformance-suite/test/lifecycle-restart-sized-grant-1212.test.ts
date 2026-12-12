// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The restore cases that watch a short grant end restart the product between issuance and the read before the ending.
// A restart takes the product's start-up time, which Core does not bound. These tests give the stand-in restarts that
// really take longer than the short lifetime allows, and check that each case asks for a grant that outlasts the
// restarts it measured, still reads after the real ending, and still fails the defect it is there to catch.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { LifecycleDefect } from "../src/harness/standins/lifecycle-deployment.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_ELECTION_CASES } from "../src/tests/lifecycle-election.ts";
import { realExpiry } from "../src/tests/lifecycle-real-expiry.ts";
import { targetWith } from "./fixtures/lifecycle-decided.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

realExpiry.lifetimeMs = 3200;
realExpiry.marginMs = 600;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The stand-in with snapshot and restore that each take `ms` of real time, as a slow product start-up does. */
function slowRestarts(ms: number, defect?: LifecycleDefect) {
  return targetWith((fixture: LifecycleFixture) => {
    const { captureMain, restoreMain } = fixture;
    assert.ok(captureMain && restoreMain);
    return {
      captureMain: async () => {
        await pause(ms);
        return captureMain();
      },
      restoreMain: async (snapshot: string) => {
        await pause(ms);
        await restoreMain(snapshot);
      },
    };
  }, defect);
}

const election = LIFECYCLE_ELECTION_CASES.find(({ caseId }) =>
  caseId.endsWith("/advance-election-survives-declared-restore-until-original-ending")
);
const stale = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
  caseId.endsWith("/D1-stale-advance-election-never-establishes-erasure")
);

it("AS-42 sizes its grant to two measured restarts that together outlast the short lifetime, and still passes", async () => {
  assert.ok(election);
  // Two restarts of 1500 ms leave less than the margin before a 3200 ms ending.
  const result = await runCase(election, makeContext(slowRestarts(1500), []));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});

it("AS-42 with slow restarts still fails a restore that loses the advance election", async () => {
  assert.ok(election);
  const result = await runCase(election, makeContext(slowRestarts(1500, "lose-advance-election-on-restore"), []));
  assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
});

it("AS-44 D1 sizes its grant to one measured restart that outlasts the short lifetime, and still passes", async () => {
  assert.ok(stale);
  const result = await runCase(stale, makeContext(slowRestarts(3000), []));
  assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
});
