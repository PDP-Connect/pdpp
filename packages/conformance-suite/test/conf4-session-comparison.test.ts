// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { judgeSessionComparison, type SessionComparisonReceipt } from "../src/harness/session-comparison-receipt.ts";
const scope = "a".repeat(64);
const pair = (visibleRows: number) => {
  const leg = { scopeFingerprint: scope, visibleRows, equalitySignalled: false, orderingSignalled: false };
  return { unchanged: leg, hiddenChange: leg, hiddenChangeOutsideScope: true, sameVisibleProjection: true };
};
const receipt = {
  provenance: "independent-authorized-capture", actor: "owner-session", effectiveScopeFingerprint: scope,
  populated: pair(5), empty: pair(0),
} as const satisfies SessionComparisonReceipt;

test("empty sessions require a literal zero-output comparison at the same effective scope", () => {
  assert.equal(judgeSessionComparison(receipt, "owner-session"), "pass");
  assert.equal(judgeSessionComparison(receipt, "client-grant"), "not-run");
  assert.equal(judgeSessionComparison({ ...receipt, empty: pair(1) }, "owner-session"), "not-run");
  assert.equal(judgeSessionComparison({ ...receipt, empty: {
    ...receipt.empty, hiddenChange: { ...receipt.empty.hiddenChange, scopeFingerprint: "b".repeat(64) },
  } }, "owner-session"), "not-run");
});

test("a matched empty session can falsify equality or ordering even without populated evidence", () => {
  assert.equal(judgeSessionComparison({ ...receipt, populated: pair(0), empty: {
    ...receipt.empty, hiddenChange: { ...receipt.empty.hiddenChange, orderingSignalled: true },
  } }, "owner-session"), "fail");
});
