// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { recordedWithinRequest, tokenOutlivesGrant } from "../src/tests/lifecycle-real-expiry.ts";

const GRANT_END = Date.UTC(2026, 11, 10, 2, 15, 28, 612);

it("a token may end one whole second before its grant, because its exp is an integer-second wire value", () => {
  assert.equal(tokenOutlivesGrant(GRANT_END - 1000, GRANT_END), true);
  assert.equal(tokenOutlivesGrant(GRANT_END - 999, GRANT_END), true);
  assert.equal(tokenOutlivesGrant(GRANT_END, GRANT_END), true);
});

it("a token that ends more than one second before its grant does not outlive it", () => {
  assert.equal(tokenOutlivesGrant(GRANT_END - 1001, GRANT_END), false);
  assert.equal(tokenOutlivesGrant(GRANT_END - 60_000, GRANT_END), false);
});

it("the product-recorded instant must lie inside the request window, inclusive at both ends", () => {
  const sent = 1_000;
  const received = 2_000;
  assert.equal(recordedWithinRequest(1_000, sent, received), true);
  assert.equal(recordedWithinRequest(1_500, sent, received), true);
  assert.equal(recordedWithinRequest(2_000, sent, received), true);
});

it("a product clock behind the suite's, or one that writes whole seconds, stays inside the window", () => {
  assert.equal(recordedWithinRequest(10_000, 10_999, 11_200), true);
  assert.equal(recordedWithinRequest(8_000, 10_000, 11_000), true);
  assert.equal(recordedWithinRequest(13_000, 10_000, 11_000), true);
});

it("a product-recorded instant further from the request than the clock difference is refused", () => {
  assert.equal(recordedWithinRequest(7_999, 10_000, 11_000), false);
  assert.equal(recordedWithinRequest(999, 1_000, 2_000, 0), false);
  assert.equal(recordedWithinRequest(Number.NaN, 1_000, 2_000), false);
});

it("a product-recorded instant after the response was received is refused", () => {
  assert.equal(recordedWithinRequest(13_001, 10_000, 11_000), false);
});
