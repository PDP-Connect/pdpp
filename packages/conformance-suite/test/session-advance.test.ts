// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2247 binds a page cursor to the query context of the first page, including the `changes_since` token. A session
// page asked for with that cursor and token that comes back as the same cursor is a product that restarts the session
// instead of continuing it; the case must say so and not report "no terminal checkpoint to start the next session".
//
// Protected risk: a product that loops on page one reads as Not run, so its broken paging is never a verdict.

import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionDidNotAdvance } from "../src/tests/resource-family-sync.ts";

const page = (body: object) => ({ json: body });

test("a page that returns the cursor it was asked with, while more remains, did not advance", () => {
  assert.equal(sessionDidNotAdvance("c1", page({ has_more: true, next_cursor: "c1" })), true);
});

test("the first page, a later cursor, or the last page is not a stall", () => {
  assert.equal(sessionDidNotAdvance(undefined, page({ has_more: true, next_cursor: "c1" })), false);
  assert.equal(sessionDidNotAdvance("c1", page({ has_more: true, next_cursor: "c2" })), false);
  assert.equal(sessionDidNotAdvance("c1", page({ has_more: false, next_changes_since: "t" })), false);
  assert.equal(sessionDidNotAdvance("c1", { json: undefined }), false);
});
