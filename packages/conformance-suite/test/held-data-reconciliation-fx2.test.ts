// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { HeldDataFixture } from "../src/harness/held-data-deployment.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { HELD_DATA_RECONCILIATION_CASES } from "../src/tests/held-data-reconciliation.ts";
import { createHeldDataDeployment } from "./fixtures/held-data-deployment.ts";

const target: TargetAdapter = {
  baseUrl: "https://fixture.invalid",
  targetId: "held-data-replay-proof",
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

it("keeps an observed replay misassociation dominant when the delivery log is absent", async () => {
  const testCase = HELD_DATA_RECONCILIATION_CASES.find(({ caseId }) =>
    caseId.endsWith("/assessment-redelivered-answer-is-not-a-new-assessment")
  );
  assert.ok(testCase);
  const deployment = createHeldDataDeployment();
  const adapter: TargetAdapter = {
    ...target,
    heldDataDeployment: {
      ...deployment,
      async open(options) {
        const fixture = await deployment.open(options);
        assert.ok(fixture);
        let replayed = false;
        return {
          ...fixture,
          async replayAnswer(requestId) {
            const result = await fixture.replayAnswer?.(requestId);
            replayed = true;
            return result ?? null;
          },
          async observe() {
            const state = await fixture.observe();
            if (!(replayed && state.assessments?.length)) {
              return state;
            }
            const assessments = [...state.assessments];
            const last = assessments.at(-1);
            assert.ok(last);
            assessments[assessments.length - 1] = { ...last, requestId: "unrelated-request" };
            return { ...state, assessments, assessmentDeliveries: [] };
          },
        } satisfies HeldDataFixture;
      },
    },
  };
  const result = await runCase(testCase, makeContext(adapter, []));
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});
