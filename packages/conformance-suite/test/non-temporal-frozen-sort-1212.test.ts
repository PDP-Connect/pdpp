// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { sortWithoutTemporalCursor } from "../src/tests/authorization-family-grants.ts";

const selected = { name: "fixture", fields: ["id", "marker"] };
const excluded = { name: "fixture", fields: ["id"] };
test("a declared non-temporal cursor is never frozen into sort_field", () => {
  assert.equal(sortWithoutTemporalCursor([selected, excluded], "fixture", "marker").outcome, "pass");
  assert.equal(sortWithoutTemporalCursor([selected], "fixture", "marker").outcome, "not-run");
  assert.equal(sortWithoutTemporalCursor([{ ...selected, sort_field: "marker" }, excluded], "fixture", "marker").outcome, "fail");
});
