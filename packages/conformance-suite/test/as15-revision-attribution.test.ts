// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";

test("AS-15 distinguishes revision refusal, generic refusal and issued token without a grant record", async () => {
  const scenario = AUTHORIZATION_SERVER_CASES.find(({ caseId }) =>
    caseId.endsWith("approval-requires-the-issued-revision")
  );
  assert.ok(scenario);
  for (const [mode, expected] of [
    ["reference", "pass"],
    ["generic", "not-verified"],
    ["token-only", "fail"],
  ] as const) {
    const adapter = new ReferenceTargetAdapter();
    const stage = adapter.stageApproval.bind(adapter);
    adapter.stageApproval = async (wanted) => {
      const approval = await stage(wanted);
      assert.ok(approval);
      if (mode === "reference") {
        return approval;
      }
      return {
        ...approval,
        // A synthetic exchange shape only; no token is valid or used.
        approveWithTokenResponse: () =>
          Promise.resolve(
            mode === "generic"
              ? { grant: null, approvalRefusal: { status: 400, code: "invalid_request" } }
              : { grant: null, tokenResponseBody: { access_token: "inert-fixture-only" } }
          ),
      };
    };
    // biome-ignore lint/performance/noAwaitInLoops: each mode uses its own fixture
    const { streams } = await adapter.setup();
    try {
      assert.equal((await runCase(scenario, makeContext(adapter, streams))).outcome, expected, mode);
    } finally {
      await adapter.teardown();
    }
  }
});
