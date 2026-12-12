// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

import { judgeReceiptDate } from "../src/tests/owner-deletion-date-receipt.ts";

const at = Date.parse("2026-01-01T00:00:00Z");
const date = "2026-01-31T00:00:00Z";

test("only a reported receipt supports the optional deletion date", () => {
  assert.equal(judgeReceiptDate(at, date, undefined, true), "pass");
  assert.equal(judgeReceiptDate(at, undefined, undefined, true), "not-applicable");
  assert.equal(judgeReceiptDate(at, date, date, true), "fail");
  assert.equal(judgeReceiptDate(at, "2026-02-01T00:00:00Z", undefined, true), "fail");
  assert.equal(judgeReceiptDate(at, date, undefined, false), "not-run");
});
