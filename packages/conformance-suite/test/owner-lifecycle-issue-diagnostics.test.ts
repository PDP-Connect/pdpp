// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { issue } from "../src/tests/owner-lifecycle-kit.ts";

function missingIssueInfo(error: unknown, expected: RegExp): true {
  assert.ok(error instanceof CaseStop);
  assert.equal(error.outcome.outcome, "not-run");
  assert.match(error.message, expected);
  return true;
}

test("ordinary issuance names an observed stage and safe protocol error without deciding a verdict", async () => {
  await assert.rejects(
    () => issue({
      async issue(_options, diagnostic) {
        diagnostic?.({ stage: "redeem", status: 400, error: "invalid_grant" });
        return null;
      },
    }),
    (error: unknown) => missingIssueInfo(error, /ordinary code redemption did not succeed; HTTP 400; OAuth invalid_grant/u)
  );
});

test("ordinary issuance suppresses arbitrary error data and invalid status numbers", async () => {
  await assert.rejects(
    () => issue({
      async issue(_options, diagnostic) {
        diagnostic?.({ stage: "authorization", status: 900, error: "arbitrary fixture data" });
        return null;
      },
    }),
    (error: unknown) => {
      assert.ok(error instanceof CaseStop);
      assert.doesNotMatch(error.message, /arbitrary fixture data|900/u);
      return missingIssueInfo(error, /no HTTP status observed; unrecognized OAuth error/u);
    }
  );
});

test("ordinary issuance without a stage report preserves the fixture stop", async () => {
  await assert.rejects(
    () => issue({ issue: async () => null }),
    (error: unknown) => missingIssueInfo(error, /returned no grant and supplied no stage diagnostic/u)
  );
});
