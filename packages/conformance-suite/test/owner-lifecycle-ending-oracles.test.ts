// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { offersDecommissionDispositions } from "../src/tests/owner-lifecycle-ending.ts";

test("P9-1 permits additional owner rows but still requires both unselected choices for each observed held copy", () => {
  const first = { grantId: "first", choices: ["keep", "delete"], stage: "offered" };
  const second = { grantId: "second", choices: ["keep", "delete"], stage: "offered" };
  const extra = { grantId: "earlier", stage: "recorded" };
  assert.equal(offersDecommissionDispositions([extra, first, second], ["first", "second"]), true);
  assert.equal(offersDecommissionDispositions([extra, first], ["first", "second"]), false);
  assert.equal(offersDecommissionDispositions([first, { ...second, selected: "delete" }], ["first", "second"]), false);
  assert.equal(offersDecommissionDispositions([first, { ...second, stage: "recorded" }], ["first", "second"]), false);
});
