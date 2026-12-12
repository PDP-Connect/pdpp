// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { Observation } from "../src/tests/resource-family-kit.ts";
import { markOwnerSubjectAxisUnobserved } from "../src/tests/resource-family-owner-query.ts";

test("8.L2236a successful source and connection controls do not prove subject isolation", () => {
  const sampled = new Observation("Sampled owner scope", true);
  sampled.expect(true, "Source and connection were observed.", "");
  markOwnerSubjectAxisUnobserved(sampled);
  assert.equal(sampled.outcome().outcome, "not-run");
});

test("8.L2236a missing subject evidence does not hide an observed boundary failure", () => {
  const sampled = new Observation("Sampled owner scope", true);
  sampled.expect(false, "", "A connection boundary failed.");
  markOwnerSubjectAxisUnobserved(sampled);
  assert.equal(sampled.outcome().outcome, "fail");
});
