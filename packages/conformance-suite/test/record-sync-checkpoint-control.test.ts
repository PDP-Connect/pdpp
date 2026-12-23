// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PdppResponse } from "../src/harness/http.ts";
import { completedCheckpoint, readCompletedCheckpoint } from "../src/tests/resource-family-invalid-cursor.ts";

const reply = (json: unknown, status = 200) => ({ json, status }) as PdppResponse;
test("a normal paginated sync reaches a terminal checkpoint", async () => {
  const observed: (string | undefined)[] = [];
  const value = await readCompletedCheckpoint(async (cursor) => {
    observed.push(cursor);
    if (!cursor) return reply({ object: "list", data: [], has_more: true, next_cursor: "page-2" });
    return reply({ object: "list", data: [], has_more: false, next_changes_since: "terminal" });
  });
  assert.equal(value, "terminal");
  assert.deepEqual(observed, [undefined, "page-2"]);
});

test("a looping continuation cannot qualify as a complete checkpoint", async () => {
  let count = 0;
  const value = await readCompletedCheckpoint(async () => {
    count++;
    return reply({ object: "list", data: [], has_more: true, next_cursor: "same-page" });
  });
  assert.equal(value, undefined);
  assert.equal(count, 2);
});


test("an incomplete sync response is not a positive checkpoint control", () => {
  const end = { object: "list", data: [], has_more: false, next_changes_since: "own-synthetic-checkpoint" };
  assert.equal(completedCheckpoint(reply(end)), "own-synthetic-checkpoint");
  assert.equal(completedCheckpoint(reply({ ...end, has_more: true })), undefined);
  assert.equal(completedCheckpoint(reply({ ...end, next_changes_since: undefined })), undefined);
  assert.equal(completedCheckpoint(reply(end, 503)), undefined);
});
