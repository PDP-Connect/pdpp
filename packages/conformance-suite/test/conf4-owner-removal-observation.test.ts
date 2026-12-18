// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { observeOwnerRemoval } from "../src/harness/owner-removal-observation.ts";

const identity = { id: "synthetic-row", instanceId: "local-source", stream: "notes" };
const base = { object: "record", id: identity.id, instance_id: identity.instanceId, stream: identity.stream, deleted: true };
const clock = "2026-01-02T15:00:00Z";
const deleted = { ...base, removal: "deleted", deleted_at: clock, emitted_at: clock };
const left = { ...base, removal: "left_query" };

test("the fixture cause and the owner tombstone reason must match", () => {
  assert.equal(observeOwnerRemoval(identity, [deleted], "deleted").matches, true);
  assert.equal(observeOwnerRemoval(identity, [left], "left_query").matches, true);
  assert.equal(observeOwnerRemoval(identity, [deleted], "left_query").matches, false);
  assert.equal(observeOwnerRemoval(identity, [left], "deleted").matches, false);
});

test("wrong identity, duplicates, unavailable times, and extra times do not satisfy owner removal evidence", () => {
  const checks = [
    observeOwnerRemoval(identity, [deleted, deleted], "deleted"),
    observeOwnerRemoval(identity, [{ ...deleted, instance_id: "other" }], "deleted"),
    observeOwnerRemoval(identity, [{ ...deleted, emitted_at: null }], "deleted"),
    observeOwnerRemoval(identity, [{ ...left, deleted_at: null }], "left_query"),
  ];
  assert.ok(checks.every(({ matches }) => !matches));
  assert.equal(checks[3]?.hasDeletedAt, true);
});
