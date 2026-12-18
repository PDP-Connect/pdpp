// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  decodedListReply,
  decodedRecordReply,
  matchesResourceErrorTable,
  resourceDecision,
} from "../src/tests/resource-family-kit.ts";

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

test("resource refusal needs a known Core code compatible with the status before comparison", () => {
  const missingInput = "a decoded refusal for the record read";
  let comparisons = 0;
  const compare = () => {
    comparisons += 1;
    return false;
  };
  for (const error of [
    { code: "", type: "not_found_error" },
    { code: "future_unrecognized_error", type: "not_found_error" },
    { code: "grant_revoked", type: "authentication_error" },
  ]) {
    assert.deepEqual(resourceDecision({ status: 404, json: { error } }, compare, missingInput), {
      decision: "missing",
      undecided: missingInput,
    });
  }
  assert.equal(comparisons, 0);
  // Core 2402 to 2403: a type that is absent, unknown or incompatible is opaque, and the status and code still decide.
  // The duty that is the error-table row compares the type itself (matchesResourceErrorTable).
  for (const type of ["not_found_error", " ", "foreign_type", "permission_error", undefined]) {
    comparisons = 0;
    assert.deepEqual(
      resourceDecision({ status: 404, json: { error: { code: "not_found", type } } }, compare, missingInput),
      { decision: "decoded", matches: false }
    );
    assert.equal(comparisons, 1);
  }
  const tableRow = (type?: string) =>
    resourceDecision(
      { status: 404, json: { error: { code: "not_found", type } } },
      () =>
        matchesResourceErrorTable({ status: 404, json: { error: { code: "not_found", type } } } as never, "not_found"),
      missingInput
    );
  assert.deepEqual(tableRow("not_found_error"), { decision: "decoded", matches: true });
  assert.deepEqual(tableRow("permission_error"), { decision: "decoded", matches: false });
});

test("a generic success payload is not a positive control for a Core read", () => {
  assert.equal(decodedListReply({ status: 200, json: { data: [{ id: "known" }] } }), false);
  assert.equal(decodedRecordReply({ status: 201, json: { data: { id: "known" } } }, "known"), false);
});
