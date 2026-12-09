// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { decodedListReply, decodedRecordReply, resourceDecision } from "../src/tests/resource-family-kit.ts";

test("resource classifier distinguishes decoded acceptance from a bare reply", () => {
  const record = { status: 200, json: { object: "record", id: "test-record", data: { title: "Fixture" } } };
  assert.deepEqual(
    resourceDecision(record, () => false, "record evidence", decodedRecordReply(record, "test-record")),
    { decision: "decoded", matches: false }
  );

  const list = { status: 200, json: { object: "list", has_more: false, data: [{ id: "test-record" }] } };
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

test("resource refusal needs a known compatible Core code and type before comparison", () => {
  const missingInput = "a decoded refusal for the record read";
  let comparisons = 0;
  const compare = () => {
    comparisons += 1;
    return false;
  };
  for (const error of [
    { code: "", type: "not_found_error" },
    { code: "not_found", type: " " },
    { code: "future_unrecognized_error", type: "not_found_error" },
    { code: "not_found", type: "foreign_type" },
    { code: "not_found", type: "permission_error" },
    { code: "grant_revoked", type: "authentication_error" },
  ]) {
    assert.deepEqual(resourceDecision({ status: 404, json: { error } }, compare, missingInput), {
      decision: "missing",
      missingInput,
    });
  }
  assert.equal(comparisons, 0);
  assert.deepEqual(
    resourceDecision(
      { status: 404, json: { error: { code: "not_found", type: "not_found_error" } } },
      compare,
      missingInput
    ),
    { decision: "decoded", matches: false }
  );
  assert.equal(comparisons, 1);
});

test("a generic success payload is not a positive control for a Core read", () => {
  assert.equal(decodedListReply({ status: 200, json: { data: [{ id: "known" }] } }), false);
  assert.equal(decodedRecordReply({ status: 201, json: { data: { id: "known" } } }, "known"), false);
});
