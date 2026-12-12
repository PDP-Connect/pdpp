// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { as30bFailure } from "../src/tests/authorization-family-grants.ts";

test("the existing field-limit outcome names the failed comparison", () => {
  const seen = {
    baseline: true, baselineFields: ["id", "title"], ceiling: true,
    floor: ["id"], issuedFields: ["title"], reviewedFields: ["id", "title"],
  };
  assert.match(as30bFailure({ ...seen, baseline: false }), /baseline grant.*\[id, title\]/u);
  assert.match(as30bFailure({ ...seen, ceiling: false }), /field-ceiling check/u);
  assert.match(as30bFailure(seen), /schema floor \[id\]/u);
  assert.match(as30bFailure({ ...seen, issuedFields: ["id"] }), /\[id\].*owner-reviewed fields \[id, title\]/u);
});
