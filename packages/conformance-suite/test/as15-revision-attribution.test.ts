// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

test("AS-15 distinguishes attributable refusal, missing decisions and issued authority", async () => {
  const scenario = AUTHORIZATION_SERVER_CASES.find(({ caseId }) =>
    caseId.endsWith("approval-requires-the-issued-revision")
  );
  assert.ok(scenario);
  for (const [mode, expected] of [
    ["reference", "pass"],
    ["generic", "not-verified"],
    ["attributed-422", "pass"],
    ["attributed-429", "not-verified"],
    ["token-only", "fail"],
  ] as const) {
    const adapter = new SelfTestAdapter();
    const stage = adapter.stageApproval.bind(adapter);
    adapter.stageApproval = async (wanted) => {
      const approval = await stage(wanted);
      assert.ok(approval);
      if (mode === "reference") {
        return approval;
      }
      return {
        ...approval,
        // Synthetic response and capture shapes only; no request or token is used.
        approveWithTokenResponse: () => {
          if (mode === "token-only") {
            return Promise.resolve({ grant: null, tokenResponseBody: { access_token: "inert-fixture-only" } });
          }
          const request = mode === "generic"
            ? undefined
            : { method: "POST", url: "https://fixture.invalid/approval", headerNames: [] };
          return Promise.resolve({
            grant: null,
            approvalRefusal: {
              status: mode === "attributed-422" ? 422 : mode === "attributed-429" ? 429 : 400,
              code: "invalid_request",
              ...(request ? { request } : {}),
            },
          });
        },
      };
    };
    // biome-ignore lint/performance/noAwaitInLoops: each mode uses its own fixture
    const { streams } = await adapter.setup();
    try {
      assert.equal(legacyOutcomeName((await runCase(scenario, makeContext(adapter, streams))).outcome), expected, mode);
    } finally {
      await adapter.teardown();
    }
  }
});
