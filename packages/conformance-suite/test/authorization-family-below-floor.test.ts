// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { belowFloorCheck } from "../src/tests/authorization-family-grants.ts";

test("AS-30b accepts refusal or issued fields matching the reviewed floor", () => {
  const floor = ["id"];
  assert.equal(belowFloorCheck({ floor, issued: false, refused: true }), true);
  assert.equal(belowFloorCheck({ floor, issued: true, issuedFields: ["id", "title"], reviewedFields: ["title", "id"] }), true);
  assert.equal(belowFloorCheck({ floor, issued: true, issuedFields: ["title"], reviewedFields: ["title"] }), false);
  assert.equal(belowFloorCheck({ floor, issued: true, issuedFields: ["id", "title"], reviewedFields: ["id"] }), false);
  assert.equal(belowFloorCheck({ floor, issued: false, notCarried: true }), "narrowing");
  assert.equal(belowFloorCheck({ floor, issued: true, issuedFields: ["id", "title"] }), undefined);
});
