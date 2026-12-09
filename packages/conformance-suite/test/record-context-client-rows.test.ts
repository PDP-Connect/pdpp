// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core "Pairwise identifiers": a client read returns the grant's pairwise instance handle, not the stored instance
// id the adapter declared. The client walks must accept such a row when its stream and key are declared, and must
// still treat any other row as foreign. When a key alone cannot name one declared record, nothing is accepted.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { SeededStream } from "../src/harness/adapter.ts";
import { declaredClientRows } from "../src/tests/record-context.ts";

const stream = (records: { id: string; instanceId: string }[]): SeededStream =>
  ({
    name: "events",
    fields: ["id", "label"],
    primaryKey: ["id"],
    recordCount: records.length,
    semantics: "append_only",
    disposableOwnerRecords: records,
  }) satisfies SeededStream;

const single = stream([
  { id: "a", instanceId: "stored-1" },
  { id: "b", instanceId: "stored-1" },
]);

test("a row carrying the grant's pairwise handle is accepted when its stream and key are declared", () => {
  const allowed = declaredClientRows(single);
  assert.equal(allowed({ stream: "events", id: "a", instance_id: "pairwise-handle-9f3" }), true);
  assert.equal(allowed({ stream: "events", id: "b", instance_id: "pairwise-handle-9f3" }), true);
});

test("an undeclared key, another stream, or a missing key is still foreign", () => {
  const allowed = declaredClientRows(single);
  assert.equal(allowed({ stream: "events", id: "zzz", instance_id: "pairwise-handle-9f3" }), false);
  assert.equal(allowed({ stream: "other", id: "a", instance_id: "pairwise-handle-9f3" }), false);
  assert.equal(allowed({ stream: "events", instance_id: "pairwise-handle-9f3" }), false);
  assert.equal(allowed({ stream: "events", id: 7 }), false);
});

test("a key that could name records in more than one instance accepts nothing", () => {
  const twoInstances = declaredClientRows(
    stream([
      { id: "a", instanceId: "stored-1" },
      { id: "b", instanceId: "stored-2" },
    ])
  );
  const repeatedKey = declaredClientRows(
    stream([
      { id: "a", instanceId: "stored-1" },
      { id: "a", instanceId: "stored-1" },
    ])
  );
  assert.equal(twoInstances({ stream: "events", id: "a", instance_id: "h" }), false);
  assert.equal(repeatedKey({ stream: "events", id: "a", instance_id: "h" }), false);
});
