// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { HeldDataFixture, HeldDataState } from "../src/harness/held-data-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { DELETE_BOUND, HELD_DATA_CASES, HOUR, T0 } from "../src/tests/held-data.ts";
import { createHeldDataDeployment } from "./fixtures/held-data-deployment.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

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

function run(suffix: string, change: (fixture: HeldDataFixture) => HeldDataFixture) {
  const scenario = HELD_DATA_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(scenario, suffix);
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

const observeAs =
  (change: (state: HeldDataState) => HeldDataState) =>
  (fixture: HeldDataFixture): HeldDataFixture => ({
    ...fixture,
    observe: async () => change(await fixture.observe()),
  });

describe("held-data case ordering of observed failures and missing evidence", () => {
  it("P3 fails a surviving old-grant copy even when acquisitions were not observed", async () => {
    const clean = await run("P3-narrower-grant-does-not-relabel-an-old-acquisition", (fixture) => fixture);
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    const result = await run("P3-narrower-grant-does-not-relabel-an-old-acquisition", (fixture) => {
      let narrowed = false;
      return {
        ...fixture,
        installNarrowedGrant: async (grant, input) => {
          narrowed = true;
          await fixture.installNarrowedGrant?.(grant, input);
        },
        observe: async () => {
          const { acquisitions: _unobserved, ...state } = await fixture.observe();
          return narrowed
            ? {
                ...state,
                stored: [
                  ...state.stored,
                  { holder: "client", id: "old-omitted", inputs: [], markers: [], surface: "synthetic-store" },
                ],
              }
            : { ...state, ...(_unobserved && { acquisitions: _unobserved }) };
        },
      };
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });

  it("P3 still leaves a clean store unverified when acquisitions were not observed", async () => {
    const result = await run("P3-narrower-grant-does-not-relabel-an-old-acquisition", (fixture) => {
      let narrowed = false;
      return {
        ...fixture,
        installNarrowedGrant: async (grant, input) => {
          narrowed = true;
          await fixture.installNarrowedGrant?.(grant, input);
        },
        observe: async () => {
          const { acquisitions, ...withoutDeliveries } = await fixture.observe();
          return narrowed ? withoutDeliveries : { ...withoutDeliveries, ...(acquisitions && { acquisitions }) };
        },
      };
    });
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });

  // Disposal finished before the deadline, so no overdue completion exists to judge, but the
  // completion the client reported is later than the disposal the fixture observed.
  it("C5a fails a completion time the client reported after disposal when disposal was on time", async () => {
    const deadline = T0 + HOUR + DELETE_BOUND;
    const result = await run(
      "C5a-restart-older-state-erasure-deadline",
      observeAs((state) => {
        const [receipt] = state.receipts;
        assert.ok(receipt);
        const disposedAt = deadline - HOUR;
        return {
          ...state,
          disposals: state.disposals.map((row) => ({ ...row, at: disposedAt })),
          reports: [
            ...(state.reports ?? []).filter(({ kind }) => kind !== "completed"),
            { instructionId: receipt.instructionId, kind: "completed", at: disposedAt + 5000 },
          ],
        };
      })
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
});
