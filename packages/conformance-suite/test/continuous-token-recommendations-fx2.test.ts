// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { CONTINUOUS_TOKEN_RECOMMENDATION_CASES } from "../src/tests/continuous-token-recommendations.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";

it("does not pass a refresh-family recommendation without observing a renewal", async () => {
  const testCase = CONTINUOUS_TOKEN_RECOMMENDATION_CASES.find(({ caseId }) =>
    caseId.endsWith("continuous-grant-token-is-issued-from-a-refresh-family")
  );
  assert.ok(testCase);
  const deployment = createLifecycleDeployment();
  const adapter = {
    lifecycleDeployment: {
      ...deployment,
      async open(...args: Parameters<typeof deployment.open>) {
        const fixture = await deployment.open(...args);
        assert.ok(fixture);
        const { exchangeRefresh: _unobserved, ...withoutRefreshObservation } = fixture;
        return withoutRefreshObservation;
      },
    },
  } as unknown as TargetAdapter;
  const result = await runCase(testCase, makeContext(adapter, []));
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});
