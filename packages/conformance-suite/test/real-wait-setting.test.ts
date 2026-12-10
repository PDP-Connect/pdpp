// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { longestCaseWaitMs } from "../src/tests/lifecycle-real-expiry.ts";
import { longestRealWaitSeconds, usableLifetime } from "../src/tests/real-lifetime.ts";

const RAISED = { PDPP_CONFORMANCE_MAX_REAL_WAIT_SECONDS: "3660" };

test("without the setting a lifetime over 600 s is not waited out and 30 minutes stays the case limit", () => {
  assert.equal(longestRealWaitSeconds({}), 600);
  assert.equal(usableLifetime(600, {}), true);
  assert.equal(usableLifetime(3600, {}), false);
  assert.equal(longestCaseWaitMs({}), 30 * 60_000);
});

test("the setting raises the cap to the server's full lifetime", () => {
  assert.equal(longestRealWaitSeconds(RAISED), 3660);
  assert.equal(usableLifetime(3600, RAISED), true);
  assert.equal(usableLifetime(3661, RAISED), false);
  assert.equal(longestCaseWaitMs(RAISED), 3660 * 1000);
});

test("a setting that is not a positive number, or is lower than the default, keeps the defaults", () => {
  for (const value of ["", "abc", "0", "-5", "Infinity", "60"]) {
    const env = { PDPP_CONFORMANCE_MAX_REAL_WAIT_SECONDS: value };
    assert.equal(longestRealWaitSeconds(env), 600, value);
    assert.equal(longestCaseWaitMs(env), 30 * 60_000, value);
  }
});
