// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";

const byId = new Map(CORE_RECORDS.map((entry) => [entry.id, entry]));
const record = (id: string) => {
  const found = byId.get(id);
  assert.ok(found, `${id} is not in the inventory`);
  return found;
};

// A Core prohibition that applies whenever its situation occurs must never be
// Not applicable because an implementation does not claim an optional capability.
const NOT_CAPABILITY_GATED: readonly (readonly [string, "unconditional" | "core-condition"])[] = [
  ["6.8-24a", "core-condition"],
  ["6.8-24b", "unconditional"],
  ["6.L1156-1", "core-condition"],
  ["6.R1041-1", "core-condition"],
  ["6.12-2", "core-condition"],
  ["7.5-1b", "core-condition"],
  ["8.L2193a", "core-condition"],
  ["8.2-8", "core-condition"],
  ["6.6-4", "core-condition"],
  ["6.8-19", "core-condition"],
  ["6.8-20", "core-condition"],
  ["6.8-21", "core-condition"],
  ["6.8-22", "core-condition"],
  ["6.8-22-mn", "core-condition"],
  ["6.8-23", "core-condition"],
  ["6.8-25", "core-condition"],
  ["6.9-2", "core-condition"],
  ["6.10-1", "core-condition"],
  ["6.10-2", "core-condition"],
  ["6.10-3", "core-condition"],
  ["6.10-4", "core-condition"],
  ["6.10-5", "core-condition"],
  ["6.10-6", "core-condition"],
  ["6.10-7", "core-condition"],
  ["6.10-8", "core-condition"],
  ["6.10-9", "core-condition"],
  ["6.10-10", "core-condition"],
  ["6.12-23", "core-condition"],
  ["6.12-24", "core-condition"],
  ["6.12-25", "core-condition"],
  ["6.16-14", "core-condition"],
  ["8.3-2b", "unconditional"],
];

test("prohibitions that bind whenever their situation occurs are not gated by an optional capability", () => {
  for (const [id, kind] of NOT_CAPABILITY_GATED) {
    assert.equal(record(id).trigger.kind, kind, id);
  }
});

test("a receipt's presence, not a capability declaration, triggers its disclosure limits", () => {
  const optionalReceipt = record("8.L1983a").trigger;
  assert.equal(optionalReceipt.kind, "optional-capability");
  const disclosure = record("8.2-8").trigger;
  assert.deepEqual(disclosure, {
    kind: "core-condition",
    coreLine: 1983,
    condition: "return a minimal action receipt",
  });
});

test("a split sentence keeps one record per duty", () => {
  assert.equal(record("6.8-24a").text, record("6.8-24b").text);
  assert.equal(record("8.3-2a").text, record("8.3-2b").text);
  assert.equal(record("8.3-2a").level, "may");
  assert.equal(record("8.3-2b").level, "must-not");
  assert.equal(record("8.3-2b").role, "resource-server");
});

test("a binding duty belongs to the profile that defines the binding", () => {
  assert.equal(record("7.8-2").role, "profile-publisher");
});
