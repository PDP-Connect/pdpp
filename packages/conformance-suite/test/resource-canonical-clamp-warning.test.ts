// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { judgeClampedList } from "../src/tests/resource-canonical-clamp-warning.ts";

const normal = { status: 200, json: { object: "list", data: [{ id: "a" }], has_more: false } };
const warning = { code: "limit_clamped", message: "Page size was limited." };
const clamped = { ...normal, json: { ...normal.json, meta: { warnings: [warning] } } };

test("a canonical clamp stays successful with a typed warning and usable continuation", () => {
  assert.equal(judgeClampedList(normal, clamped), "pass");
  assert.equal(judgeClampedList(normal, { ...clamped, status: 400 }), "fail");
  assert.equal(judgeClampedList(normal, normal), "fail");
  const noMessage = { ...normal, json: { ...normal.json, meta: { warnings: [{ code: warning.code }] } } };
  assert.equal(judgeClampedList(normal, noMessage), "fail");
  const missingCursor = { ...clamped, json: { ...clamped.json, has_more: true } };
  assert.equal(judgeClampedList(normal, missingCursor), "fail");
  assert.equal(judgeClampedList(undefined, clamped), "not-run");
});
