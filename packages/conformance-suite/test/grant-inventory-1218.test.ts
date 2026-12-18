// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The rows a fresh grant sees in a seeded stream, under the handle the grant itself names.
//
// Protected risk: the cursor and checkpoint cases compare a later read with the client's own rows; without that list a
// product-correct read looks like a row from outside the grant, and the case stops.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { GrantRequest, IssuedGrant, SeededStream } from "../src/harness/adapter.ts";
import { withBeginningSyncInventory } from "../src/harness/grant-inventory.ts";

const seeded = [
  { name: "notes", fields: ["id", "title"], recordCount: 2, disposableOwnerRecords: [{ id: "n1", instanceId: "owner-conn" }, { id: "n2", instanceId: "owner-conn" }] },
  { name: "split", fields: ["id"], recordCount: 2, disposableOwnerRecords: [{ id: "s1", instanceId: "a" }, { id: "s2", instanceId: "b" }] },
] as unknown as readonly SeededStream[];
const issued = (handles: readonly string[]) =>
  ({ grantId: "g1", accessToken: "t", streams: [], rawGrant: { grant_id: "g1", streams: [{ name: "notes", fields: ["id"], instance_ids: handles }, { name: "split", fields: ["id"], instance_ids: handles }] } }) as unknown as IssuedGrant;
const wants = (name: string, extra: object = {}) => ({ streams: [{ name, fields: ["id"] }], ...extra }) as unknown as GrantRequest;

test("a grant over a whole seeded stream lists the seeded rows under the grant's own handle", () => {
  const out = withBeginningSyncInventory(issued(["client-h"]), wants("notes"), seeded);
  assert.deepEqual(out.beginningSyncInventory, { stream: "notes", records: [{ id: "n1", instanceId: "client-h" }, { id: "n2", instanceId: "client-h" }] });
});

test("no list when the request narrowed the stream, windowed it, or the handles are not one", () => {
  assert.equal(withBeginningSyncInventory(issued(["h"]), { streams: [{ name: "notes", fields: ["id"], resources: ["n1"] }] } as unknown as GrantRequest, seeded).beginningSyncInventory, undefined);
  assert.equal(withBeginningSyncInventory(issued(["h"]), wants("notes", { timeConstraint: { from: "2020-01-01" } }), seeded).beginningSyncInventory, undefined);
  assert.equal(withBeginningSyncInventory(issued(["h1", "h2"]), wants("notes"), seeded).beginningSyncInventory, undefined);
  assert.equal(withBeginningSyncInventory(issued(["h"]), wants("split"), seeded).beginningSyncInventory, undefined);
});
