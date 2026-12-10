// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { immediateClocksWithinWindow, offersDecommissionDispositions } from "../src/tests/owner-lifecycle-ending.ts";

test("AS-42b uses the owner request window without loosening equal times or the exact stop-use bound", () => {
  const startedAt = Date.parse("2026-01-01T12:00:00.000Z");
  const answeredAt = startedAt + 50;
  const iso = (at: number) => new Date(at).toISOString();
  const stamp = (at: number) => ({
    instruction_id: "instruction",
    accepted_at: iso(at),
    effective_at: iso(at),
    stop_use_by: iso(at + 48 * 60 * 60 * 1000),
  });
  const within = stamp(startedAt + 20);
  assert.equal(immediateClocksWithinWindow(within, startedAt, answeredAt), true);
  assert.equal(immediateClocksWithinWindow(stamp(startedAt), startedAt, answeredAt), true);
  assert.equal(immediateClocksWithinWindow(stamp(answeredAt), startedAt, answeredAt), true);
  assert.equal(immediateClocksWithinWindow(stamp(startedAt - 1), startedAt, answeredAt), false);
  assert.equal(immediateClocksWithinWindow(stamp(answeredAt + 1), startedAt, answeredAt), false);
  assert.equal(immediateClocksWithinWindow({ ...within, effective_at: iso(startedAt + 21) }, startedAt, answeredAt), false);
  assert.equal(immediateClocksWithinWindow({ ...within, stop_use_by: iso(Date.parse(within.stop_use_by) + 1) }, startedAt, answeredAt), false);
  assert.equal(immediateClocksWithinWindow(within, answeredAt, startedAt), false);
});

test("P9-1 permits additional owner rows but still requires both unselected choices for each observed held copy", () => {
  const first = { grantId: "first", choices: ["keep", "delete"], stage: "offered" };
  const second = { grantId: "second", choices: ["keep", "delete"], stage: "offered" };
  const extra = { grantId: "earlier", stage: "recorded" };
  assert.equal(offersDecommissionDispositions([extra, first, second], ["first", "second"]), true);
  assert.equal(offersDecommissionDispositions([extra, first], ["first", "second"]), false);
  assert.equal(offersDecommissionDispositions([first, { ...second, selected: "delete" }], ["first", "second"]), false);
  assert.equal(offersDecommissionDispositions([first, { ...second, stage: "recorded" }], ["first", "second"]), false);
});
