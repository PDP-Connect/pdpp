// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that declares `syncRetention: "unbounded"` gets a sync-history fixture built from the seed, so RS-7a and RS-20b
// run on it; a kit with no such declaration gets none and the cases stay Not run naming `resources.openSyncHistory`.
//
// Protected risk: RS-7a and RS-20b ending "control:resources.openSyncHistory" on a kit that declared its history unbounded.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { syncHistoryOfKit } from "../src/harness/seed/sync-history.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const key = (instance: string, stream: string, id: string) => [instance, stream, id].join("\u0000");
const seeded = {
  instances: { first: "i1" },
  storedInstances: ["i1", "i2"],
  originals: new Map<string, Record<string, unknown>>([
    [key("i1", "notes", "a"), { id: "a", title: "A" }],
    [key("i2", "notes", "b"), { id: "b", title: "B" }],
    [key("i1", "files", "f"), { id: "f", blob_ref: "x" }],
    [key("i1", "files", "g"), { id: "g", name: "G" }],
    [key("gone", "notes", "z"), { id: "z", title: "Z" }],
    [key("i1", "legacy_blobs", "l"), { id: "l", blob_ref: "y" }],
    [key("i1", "legacy_compound_key", JSON.stringify(["o", "i"])), { owner_id: "o", item_id: "i" }],
  ]),
};
const unbounded = (declared: boolean): KitRun => {
  const run = runFor("http://127.0.0.1:9");
  return { ...run, parameters: { ...run.parameters, ...(declared && { syncRetention: "unbounded" }) } } as unknown as KitRun;
};

test("the inventory is each stream's stored rows, with a disposable row copied from a row with no blob members", async () => {
  const open = syncHistoryOfKit(unbounded(true), seeded);
  assert.ok(open);
  const history = await open();
  assert.equal(history.retentionSeconds, Number.POSITIVE_INFINITY);
  const notes = history.inventory.find(({ stream }) => stream === "notes");
  assert.deepEqual(notes?.records, [{ id: "a", instanceId: "i1" }, { id: "b", instanceId: "i2" }]);
  assert.deepEqual(notes?.disposable, { id: "rs7a-notes", instanceId: "i1", data: { id: "rs7a-notes", title: "A" } });
  assert.deepEqual(history.inventory.find(({ stream }) => stream === "files")?.disposable.data, { id: "rs7a-files", name: "G" });
  assert.deepEqual(history.inventory.map(({ stream }) => stream), ["notes", "files", "legacy_blobs", "legacy_compound_key"]);
  // A stream whose every record refers to a blob still gets a disposable row, with the blob member left out.
  assert.deepEqual(history.inventory.find(({ stream }) => stream === "legacy_blobs")?.disposable.data, { id: "rs7a-legacy_blobs" });
  // A compound-key stream's disposable record is named by components of its own.
  assert.deepEqual(history.inventory.find(({ stream }) => stream === "legacy_compound_key")?.disposable, {
    id: JSON.stringify(["rs7a-owner_id", "rs7a-item_id"]),
    instanceId: "i1",
    data: { owner_id: "rs7a-owner_id", item_id: "rs7a-item_id" },
  });
  assert.throws(() => history.advance(1));
});

test("broken twin: a kit that does not declare an unbounded history gets no fixture", () => {
  assert.equal(syncHistoryOfKit(unbounded(false), seeded), undefined);
});
