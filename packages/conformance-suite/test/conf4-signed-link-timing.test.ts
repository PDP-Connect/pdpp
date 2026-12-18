// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { judgeSignedLinkTiming, type SignedLinkTimingReceipt } from "../src/harness/resource-review-receipts.ts";

const valid = {
  provenance: "independent-authorized-capture",
  delivery: "redirect",
  sentAt: 3000,
  cacheExpiresAt: 3030,
  linkExpiresAt: 3020,
  tokenExpiresAt: 3040,
  grantExpiresAt: 3050,
} as const satisfies SignedLinkTimingReceipt;

test("each selected signed expiry bound uses an independently observed scalar", () => {
  assert.equal(judgeSignedLinkTiming("cache", valid).outcome, "pass");
  assert.equal(judgeSignedLinkTiming("cache", { ...valid, linkExpiresAt: 3031 }).outcome, "fail");
  assert.equal(judgeSignedLinkTiming("token", { ...valid, tokenExpiresAt: 3019 }).outcome, "fail");
  assert.equal(judgeSignedLinkTiming("grant", { ...valid, grantExpiresAt: 3019 }).outcome, "fail");
});

test("missing controls and direct delivery are not redirect timing passes", () => {
  assert.equal(judgeSignedLinkTiming("grant", undefined).outcome, "not-run");
  assert.equal(judgeSignedLinkTiming("grant", { ...valid, grantExpiresAt: null }).outcome, "not-run");
  assert.equal(judgeSignedLinkTiming("cache", { ...valid, delivery: "direct" }).outcome, "not-run");
  assert.equal(judgeSignedLinkTiming("introspection", { ...valid, cacheExpiresAt: null }).outcome, "not-run");
  assert.equal(judgeSignedLinkTiming("introspection", {
    ...valid, cacheExpiresAt: null, delayedControlVerified: true, linkExpiresAt: 3061,
  }).outcome, "fail");
  assert.equal(judgeSignedLinkTiming("introspection", {
    ...valid, cacheExpiresAt: null, delayedControlVerified: true, linkExpiresAt: 3060,
  }).outcome, "pass");
});
