// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { sortWithoutTemporalCursor } from "../src/tests/authorization-family-grants.ts";

const withCursor = ["id", "marker"];
const withoutCursor = ["id"];
const grant = (...streams: object[]) => ({ streams });
const selected = { asked: withCursor, grant: grant({ name: "fixture", fields: withCursor }) };
const excluded = { asked: withoutCursor, grant: grant({ name: "fixture", fields: withoutCursor }) };

test("a declared non-temporal cursor is never frozen into sort_field", () => {
  assert.equal(sortWithoutTemporalCursor([selected, excluded], "fixture", "marker").outcome, "pass");
  assert.equal(sortWithoutTemporalCursor([selected], "fixture", "marker").outcome, "not-run");
  const frozen = { ...selected, grant: grant({ name: "fixture", fields: withCursor, sort_field: "marker" }) };
  assert.equal(sortWithoutTemporalCursor([frozen, excluded], "fixture", "marker").outcome, "fail");
});

test("each issued grant is read against its own request", () => {
  // The right pair of rows, each answering the other request.
  const swapped = [
    { asked: withCursor, grant: excluded.grant },
    { asked: withoutCursor, grant: selected.grant },
  ];
  assert.equal(sortWithoutTemporalCursor(swapped, "fixture", "marker").outcome, "fail");
  // An extra retained stream after the first one.
  const extra = { ...excluded, grant: grant({ name: "fixture", fields: withoutCursor }, { name: "other", fields: ["id"] }) };
  assert.equal(sortWithoutTemporalCursor([selected, extra], "fixture", "marker").outcome, "fail");
});
