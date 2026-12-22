// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PdppResponse } from "../src/harness/http.ts";
import { completedCheckpoint } from "../src/tests/resource-family-invalid-cursor.ts";

const reply = (json: unknown, status = 200) => ({ json, status }) as PdppResponse;

test("an incomplete sync response is not a positive checkpoint control", () => {
  const end = { object: "list", data: [], has_more: false, next_changes_since: "own-synthetic-checkpoint" };
  assert.equal(completedCheckpoint(reply(end)), "own-synthetic-checkpoint");
  assert.equal(completedCheckpoint(reply({ ...end, has_more: true })), undefined);
  assert.equal(completedCheckpoint(reply({ ...end, next_changes_since: undefined })), undefined);
  assert.equal(completedCheckpoint(reply(end, 503)), undefined);
});
