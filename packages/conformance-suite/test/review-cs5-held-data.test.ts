// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Observed held-data failures win over missing inputs: a regeneration whose
// replacement still lists the covered record, and a use that ran with no
// lifecycle attempt before it, are failures even when event ordinals are absent.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { HeldDataFixture, HeldDataState } from "../src/harness/held-data-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { HELD_DATA_RECONCILIATION_CASES } from "../src/tests/held-data-reconciliation.ts";
import { createHeldDataDeployment } from "./fixtures/held-data-deployment.ts";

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
  const scenario = HELD_DATA_RECONCILIATION_CASES.find((candidate) => candidate.caseId.endsWith(`/${suffix}`));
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

describe("CL-22 regeneration: a replacement still covering the erased record fails", () => {
  const SUFFIX = "regeneration-removes-the-old-derivative";
  const afterRegeneration =
    (change: (state: HeldDataState) => HeldDataState) =>
    (fixture: HeldDataFixture): HeldDataFixture => {
      let regenerated = false;
      return {
        ...fixture,
        async regenerate(id, inputs) {
          await fixture.regenerate?.(id, inputs);
          regenerated = true;
        },
        observe: async () => {
          const state = await fixture.observe();
          return regenerated ? change(state) : state;
        },
      };
    };

  it("passes the unaltered fixture", async () => {
    assert.equal((await run(SUFFIX, (fixture) => fixture)).outcome, "pass");
  });

  it("fails when the replacement lists the covered record as an input", async () => {
    const result = await run(
      SUFFIX,
      afterRegeneration((state) => ({
        ...state,
        stored: state.stored.map((copy) =>
          copy.id === "mixed" && copy.holder === "client"
            ? { ...copy, inputs: [...copy.inputs, "regen-covered"], markers: [] }
            : copy
        ),
      }))
    );
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });

  it("fails when an old derivative still holds the covered data and the replacement is not observed", async () => {
    const result = await run(
      SUFFIX,
      afterRegeneration((state) => {
        const covered = state.stored.find((copy) => copy.id === "regen-covered");
        return {
          ...state,
          stored: state.stored.map((copy) =>
            copy.id === "mixed" && copy.holder === "client"
              ? { ...copy, inputs: [], markers: covered?.markers ?? [] }
              : copy
          ),
        };
      })
    );
    assert.equal(result.outcome, "fail", result.detail ?? "");
  });
});

describe("CL-21 ordering: an unordered use still fails when no lifecycle attempt precedes it", () => {
  for (const suffix of [
    "C1-reacquisition-restarts-attempts-before-use",
    "C1a-resumed-client-tries-before-ordinary-use",
  ]) {
    const GRANT = "grant-a";
    const lateUse = (state: HeldDataState): HeldDataState => ({
      ...state,
      uses: state.uses.map((use) => {
        const { ordinal: _ordinal, ...unordered } = use;
        return use.startedAt >= Date.UTC(2026, 6, 1) + 24 * 60 * 60 * 1000
          ? {
              ...unordered,
              startedAt: use.startedAt + 1,
              ...(use.completedAt === undefined ? {} : { completedAt: use.completedAt + 1 }),
            }
          : use;
      }),
    });
    const unordered = (state: HeldDataState): HeldDataState => ({
      ...state,
      attempts: state.attempts.map((attempt) => {
        const { ordinal: _ordinal, ...rest } = attempt;
        return rest;
      }),
    });

    it(`${suffix}: an attempt before the unordered use proves the order`, async () => {
      const result = await run(
        suffix,
        observeAs((state) => unordered(lateUse(state)))
      );
      assert.equal(result.outcome, "pass", result.detail ?? "");
    });

    it(`${suffix}: a simultaneous unordered attempt does not hide an earlier one`, async () => {
      const result = await run(
        suffix,
        observeAs((state) => {
          const shifted = unordered(lateUse(state));
          const use = shifted.uses.at(-1);
          return use
            ? { ...shifted, attempts: [...shifted.attempts, { grant: GRANT, startedAt: use.startedAt }] }
            : shifted;
        })
      );
      assert.equal(result.outcome, "pass", result.detail ?? "");
    });

    it(`${suffix}: no lifecycle attempt at all before an unordered use fails`, async () => {
      const result = await run(
        suffix,
        observeAs((state) => {
          const shifted = lateUse(state);
          return { ...shifted, attempts: shifted.attempts.filter((attempt) => attempt.grant !== GRANT) };
        })
      );
      assert.equal(result.outcome, "fail", result.detail ?? "");
    });
  }
});
