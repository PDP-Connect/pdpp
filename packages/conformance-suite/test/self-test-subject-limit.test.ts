// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A subject-level limit reaches the assessment headline even when no family case runs, so a
// self-test report can never be read as a product's.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assessFamilies } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { SELF_TEST_LIMIT } from "../src/targets/self-test-families.ts";

test("the self-test states its limit on the whole subject", () => {
  assert.deepEqual(new SelfTestAdapter().limits, [SELF_TEST_LIMIT]);
});

test("the assessment subject carries a target's own limits with no family supplied", async () => {
  const report = await assessFamilies(
    { targetId: "limit-probe", targetVersion: "1", limits: ["Subject limit."], families: {} },
    ["resource-server"]
  );
  assert.deepEqual(report.subject.limits, ["Subject limit."]);
});
