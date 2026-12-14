// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { hasFrozenRequiredFloor } from "../src/tests/authorization-family-grants.ts";

test("the frozen-floor observation depends only on required_fields", () => {
  const expected = ["schema_floor"];
  assert.equal(hasFrozenRequiredFloor({ required_fields: expected, fields: ["schema_floor"] }, expected), true);
  assert.equal(hasFrozenRequiredFloor({ required_fields: expected, fields: ["schema_floor", "requested_minimum"] }, expected), true);
  assert.equal(hasFrozenRequiredFloor({ required_fields: [], fields: ["schema_floor", "requested_minimum"] }, expected), false);
  assert.equal(hasFrozenRequiredFloor({ fields: ["schema_floor", "requested_minimum"] }, expected), false);
});
