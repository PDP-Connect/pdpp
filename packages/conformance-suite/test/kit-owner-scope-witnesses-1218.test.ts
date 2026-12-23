// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// 8.L2259c: each outside witness names its independently scoped related record, or none.
import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionWitness, sourceWitness } from "../src/harness/seed/owner-scope-witnesses.ts";

const identity = { subject: "owner", source: "src", connection: "second" };
test("connection witness carries the probed related row", () => {
  assert.equal(connectionWitness({ id: "b-only", token: "t", identity, relatedId: "f7" }).expansionId, "f7");
  assert.equal(connectionWitness({ id: "b-only", token: "t", identity }).expansionId, undefined);
});
test("source witness is an expansion row only in the related stream", () => {
  assert.equal(sourceWitness({ id: "x1", stream: "folders", relatedStream: "folders", token: "t", identity }).expansionId, "x1");
  assert.equal(sourceWitness({ id: "x1", stream: "notes", relatedStream: "folders", token: "t", identity }).expansionId, undefined);
});
