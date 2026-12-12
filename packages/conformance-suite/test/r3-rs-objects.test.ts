// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { hasOwnerRecordList } from "../src/tests/resource-family-blobs.ts";

test("an owner result needs a list envelope even when it has the expected data", () => {
  const data = [{ id: "synthetic-record" }];
  assert.equal(hasOwnerRecordList(200, { object: "list", data }), true);
  assert.equal(hasOwnerRecordList(200, { object: "record", data }), false);
  assert.equal(hasOwnerRecordList(200, { object: "list" }), false);
  assert.equal(hasOwnerRecordList(404, { object: "list", data }), false);
});
