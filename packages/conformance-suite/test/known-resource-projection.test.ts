// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { observesExactKnownProjection } from "../src/tests/resource-family-reads.ts";

const expected = { id: "ordinary-item", title: "A reading list", instance: "connection" };
const row = { object: "record", id: expected.id, instance_id: expected.instance, data: {
  id: expected.id, title: expected.title,
} };
const list = (data: unknown[]) => ({ object: "list", has_more: false, data });
test("list and detail must both preserve the exact independently seeded record", () => {
  assert.equal(observesExactKnownProjection(list([row]), expected, "list"), true);
  assert.equal(observesExactKnownProjection(row, expected, "record"), true);
  for (const data of [{}, { id: expected.id }, { id: expected.id, title: "Different title" }]) {
    assert.equal(observesExactKnownProjection(list([{ ...row, data }]), expected, "list"), false);
    assert.equal(observesExactKnownProjection({ ...row, data }, expected, "record"), false);
  }
  const another = { ...row, id: "another-item", data: { id: "another-item", title: "Another reading list" } };
  assert.equal(observesExactKnownProjection(list([another]), expected, "list"), false);
  assert.equal(observesExactKnownProjection(list([row, row]), expected, "list"), false);
});
