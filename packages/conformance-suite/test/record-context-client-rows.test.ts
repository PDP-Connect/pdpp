// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { IssuedGrant, SeededStream } from "../src/harness/adapter.ts";
import { clientRows } from "../src/tests/record-context.ts";

const stream = {
  name: "disposable",
  recordCount: 2,
  fields: ["id", "label"],
  disposableOwnerRecords: [
    { id: "a", instanceId: "conn_owner" },
    { id: "b", instanceId: "conn_owner" },
  ],
} as unknown as SeededStream;
const second = { ...stream, name: "other" } as SeededStream;
const grant = {
  accessToken: "t",
  grantId: "g",
  streams: [],
  beginningSyncInventory: {
    stream: "disposable",
    records: [
      { id: "a", instanceId: "inst_client" },
      { id: "b", instanceId: "inst_client" },
    ],
  },
} as IssuedGrant;
const row = (fields: Record<string, unknown>) => fields as never;

test("a client row is judged under the client's handle, not the owner's connection id", () => {
  const own = clientRows(stream, grant);
  assert.equal(own(row({ stream: "disposable", id: "a", instance_id: "inst_client" })), true);
  assert.equal(own(row({ stream: "disposable", id: "a", instance_id: "conn_owner" })), false);
  assert.equal(own(row({ stream: "disposable", id: "z", instance_id: "inst_client" })), false);
  assert.equal(own(row({ stream: "other", id: "a", instance_id: "inst_client" })), false);
});

test("another stream under the same grant keeps its declared ids and the grant's one handle", () => {
  const other = clientRows(second, grant);
  assert.equal(other(row({ stream: "other", id: "b", instance_id: "inst_client" })), true);
  assert.equal(other(row({ stream: "other", id: "b", instance_id: "inst_stranger" })), false);
  assert.equal(other(row({ stream: "other", id: "z", instance_id: "inst_client" })), false);
});

test("without an inventory the owner identities stand", () => {
  const bare = clientRows(stream, { accessToken: "t", grantId: "g", streams: [] });
  assert.equal(bare(row({ stream: "disposable", id: "a", instance_id: "conn_owner" })), true);
  assert.equal(bare(row({ stream: "disposable", id: "a", instance_id: "inst_client" })), false);
});
