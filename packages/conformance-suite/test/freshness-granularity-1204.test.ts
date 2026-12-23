// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { advertisedGranularity } from "../src/tests/freshness-time.ts";

const advertise = (value: unknown) => advertisedGranularity({ pdpp_freshness_granularity_seconds: value });

test("a usable advertised granularity is a positive safe integer", () => {
  assert.equal(advertise(3600), 3600);
  assert.equal(advertise(86_400), 86_400);
  assert.equal(advertise(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
});

test("a granularity of zero, a negative one or an unsafe magnitude is not a usable granularity", () => {
  for (const value of [0, -0, -60, -3600, 2 ** 53, 1e300, 3600.5, Number.NaN, "3600", null]) {
    assert.equal(advertise(value), undefined, String(value));
  }
});
