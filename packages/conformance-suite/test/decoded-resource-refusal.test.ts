// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { decodedListReply, decodedRecordReply, resourceDecision } from "../src/tests/resource-family-kit.ts";

test("resource classifier distinguishes decoded acceptance from a bare reply", () => {
  const records = [
    { status: 200, json: { id: "test-record", data: { title: "Fixture" } } },
    { status: 201, json: { data: { id: "test-record" } } },
  ];
  for (const reply of records) {
    const actual = resourceDecision(reply, () => false, "record evidence", decodedRecordReply(reply, "test-record"));
    assert.deepEqual(actual, { decision: "decoded", matches: false });
  }

  const list = { status: 201, json: { data: [{ id: "test-record" }] } };
  assert.deepEqual(
    resourceDecision(list, () => false, "list evidence", decodedListReply(list)),
    {
      decision: "decoded",
      matches: false,
    }
  );
  for (const reply of [
    { status: 404, json: undefined },
    { status: 204, json: undefined },
    { status: 200, json: { id: "test-record", data: null } },
  ]) {
    assert.equal(
      resourceDecision(reply, () => false, "record evidence", decodedRecordReply(reply, "test-record")).decision,
      "missing"
    );
  }
});
