// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { mentions } from "../src/tests/resource-family-subject.ts";

test("an exact leak is found even where Unicode lowercasing would change the match", () => {
  assert.equal(mentions("prefix-AΣB-suffix", "AΣ"), true);
  assert.equal(mentions("AΣ", "AΣ"), true);
});

test("a hex address matches in any ASCII letter case", () => {
  const checksummed = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
  assert.equal(mentions(`owner ${checksummed.toLowerCase()} here`, checksummed), true);
  assert.equal(mentions(`owner ${checksummed.toUpperCase().replace("0X", "0x")} here`, checksummed), true);
});

test("an unrelated value is not a leak", () => {
  assert.equal(
    mentions("0x1111111111111111111111111111111111111111", "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01"),
    false
  );
  assert.equal(mentions("aσb", "AΣ"), false);
});
