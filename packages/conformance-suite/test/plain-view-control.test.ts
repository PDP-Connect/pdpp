// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { plainUnknownView } from "../src/tests/view-uri-opacity.ts";

test("a published id inside the default never causes an unbounded plain view search", () => {
  const selected = plainUnknownView(["view", "other"]);
  assert.ok(selected);
  assert.ok(!selected.includes("view"));
});

test("no distinguishable plain view is missing fixture evidence", () => {
  assert.equal(plainUnknownView([..."abcdefghijklmnopqrstuvwxyz"]), null);
});
