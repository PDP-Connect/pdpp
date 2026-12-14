// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { distinguishesKeyOrderFromDateOrder } from "../src/tests/resource-family-client-order.ts";

test("default key order needs multiple rows per authorized instance and a competing date order", () => {
  const keys = [["a", "two"], ["a", "one"], ["b", "two"], ["b", "one"]] as const;
  assert.equal(distinguishesKeyOrderFromDateOrder(keys, keys), false);
  assert.equal(distinguishesKeyOrderFromDateOrder(keys.slice(0, 2), keys), false);
  assert.equal(distinguishesKeyOrderFromDateOrder(keys, [["a", "one"], ["a", "two"], ["b", "two"], ["b", "one"]]), true);
});

test("a server that refuses fan-in is judged on the one instance each read spans", () => {
  const keys = [["a", "two"], ["a", "one"]] as const;
  const dates = [["a", "one"], ["a", "two"]] as const;
  assert.equal(distinguishesKeyOrderFromDateOrder(keys, dates), false);
  assert.equal(distinguishesKeyOrderFromDateOrder(keys, dates, 1), true);
  assert.equal(distinguishesKeyOrderFromDateOrder(keys, keys, 1), false);
  assert.equal(distinguishesKeyOrderFromDateOrder(keys.slice(0, 1), dates, 1), false);
});
