// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { gradeRangeAdvertisement } from "../src/tests/resource-server.ts";

test("a full reply without a partial-read witness never proves range advertisement", () => {
  assert.equal(gradeRangeAdvertisement(200, false, false), "not-run");
  assert.equal(gradeRangeAdvertisement(200, true, false), "inconclusive");
});

test("only coherent partial bytes and range metadata can decide the header rule", () => {
  assert.equal(gradeRangeAdvertisement(206, true, false), "fail");
  assert.equal(gradeRangeAdvertisement(206, false, true), "fail");
  assert.equal(gradeRangeAdvertisement(206, true, true), "pass");
});
