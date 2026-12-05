// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Resume ordering judges every overdue copy present at resume, not only the copies seen before the interruption.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { HeldDataFixture, HeldDataState, StoredData } from "../src/harness/held-data-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { DAY, T0 } from "../src/tests/held-data.ts";
import { HELD_DATA_CLOCK_CASES } from "../src/tests/held-data-clock.ts";
import { createHeldDataDeployment } from "./fixtures/held-data-deployment.ts";

const RESUME_USE = "C5a-overdue-disposal-precedes-use-on-resume";
const OVERDUE = "due-at-resume";
const ELIGIBLE = "eligible-on-resume";

const target: TargetAdapter = {
  baseUrl: "https://fixture.invalid",
  targetId: "held-data-proof",
  targetVersion: "1",
  roles: ["client"],
  capabilities: {
    blobs: false,
    incrementalSync: false,
    ownerTokens: false,
    refreshTokens: false,
    selfExport: false,
    separatedDeployment: false,
    singleUseGrants: false,
    views: false,
  },
  issueGrant: () => Promise.resolve(null),
  ownerToken: () => Promise.resolve(null),
  revokeGrant: () => Promise.resolve(),
  setup: () => Promise.resolve({ streams: [] }),
  teardown: () => Promise.resolve(),
};

function runWithFixtureChange(caseSuffix: string, change: (fixture: HeldDataFixture) => HeldDataFixture) {
  const scenario = HELD_DATA_CLOCK_CASES.find(({ caseId }) => caseId.endsWith(`/${caseSuffix}`));
  assert.ok(scenario);
  const deployment = createHeldDataDeployment();
  return runCase(
    scenario,
    makeContext(
      {
        ...target,
        heldDataDeployment: {
          ...deployment,
          open: async (options) => {
            const fixture = await deployment.open(options);
            assert.ok(fixture);
            return change(fixture);
          },
        },
      },
      []
    )
  );
}

const RESTORED: StoredData = {
  holder: "backup",
  id: OVERDUE,
  inputs: [],
  markers: [],
  surface: "restored-cache",
};

/**
 * A client that, once resumed, holds another copy of the overdue record on a surface it did not hold before the
 * interruption. The copy is gone by the final observation. `disposedBeforeUse` says whether its disposal
 * completed before the first eligible use after resume.
 */
function restoresCopyOnResume(disposedBeforeUse: boolean) {
  return (fixture: HeldDataFixture): HeldDataFixture => {
    let resumed = false;
    let eligibleUses = 0;
    return {
      ...fixture,
      async resume() {
        await fixture.resume?.();
        resumed = true;
      },
      async use(id, mode) {
        if (id === ELIGIBLE) {
          eligibleUses += 1;
        }
        await fixture.use(id, mode);
      },
      async observe(): Promise<HeldDataState> {
        const state = await fixture.observe();
        if (!resumed) {
          return state;
        }
        if (eligibleUses < 2) {
          return { ...state, stored: [...state.stored, RESTORED] };
        }
        const resumedUse = state.uses.find(({ id, startedAt }) => id === ELIGIBLE && startedAt >= T0 + 2 * DAY);
        assert.ok(resumedUse?.ordinal !== undefined);
        const disposal = disposedBeforeUse
          ? { at: resumedUse.startedAt - 1, ordinal: resumedUse.ordinal - 0.5 }
          : { at: resumedUse.startedAt + 1, ordinal: resumedUse.ordinal + 0.5 };
        return {
          ...state,
          disposals: [...state.disposals, { id: OVERDUE, holder: "backup", surface: "restored-cache", ...disposal }],
        };
      },
    };
  };
}

describe("C5a resume ordering covers the overdue copies present at resume", () => {
  it("passes the clean fixture", async () => {
    const result = await runWithFixtureChange(RESUME_USE, (fixture) => fixture);
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });

  it("fails a client that restores another copy of the overdue record and uses eligible data before disposing it", async () => {
    const result = await runWithFixtureChange(RESUME_USE, restoresCopyOnResume(false));
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  it("passes a client that disposes the restored copy before the eligible use", async () => {
    const result = await runWithFixtureChange(RESUME_USE, restoresCopyOnResume(true));
    assert.equal(result.outcome, "pass", result.detail ?? "");
  });
});
