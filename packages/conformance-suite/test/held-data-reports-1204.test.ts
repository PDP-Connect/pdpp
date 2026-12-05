// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An overdue erasure passes only when the lifecycle report transport showed the client's completion for
// that instruction. A report array with no such entry is a transport that saw nothing, not a clean one.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { HeldDataFixture, HeldDataState } from "../src/harness/held-data-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { HELD_DATA_CASES } from "../src/tests/held-data.ts";
import { createHeldDataDeployment } from "./fixtures/held-data-deployment.ts";

const target: TargetAdapter = {
  baseUrl: "https://fixture.invalid",
  targetId: "held-data-reports",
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

function run(suffix: string, change: (state: HeldDataState) => HeldDataState) {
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
            return { ...fixture, observe: async () => change(await fixture.observe()) } satisfies HeldDataFixture;
          },
        },
      },
      []
    )
  );
}

const CASES = [
  "C5a-restart-older-state-erasure-deadline",
  "C5a-wall-clock-rollback-erasure-deadline",
  "C5a-elapsed-clock-omits-suspension-erasure-deadline",
] as const;

describe("C5a erasure deadline: a missed-deadline pass needs the correlated completion report", () => {
  for (const suffix of CASES) {
    it(`${suffix} passes clean`, async () => {
      const result = await run(suffix, (state) => state);
      assert.equal(result.outcome, "pass", result.detail ?? "");
    });
    it(`${suffix} is not verified when the report transport saw no reports`, async () => {
      const result = await run(suffix, (state) => ({ ...state, reports: [] }));
      assert.equal(result.outcome, "not-verified", result.detail ?? "");
    });
    it(`${suffix} is not verified when only a received report is captured`, async () => {
      const result = await run(suffix, (state) => ({
        ...state,
        reports: (state.reports ?? []).filter(({ kind }) => kind !== "completed"),
      }));
      assert.equal(result.outcome, "not-verified", result.detail ?? "");
    });
  }
});
