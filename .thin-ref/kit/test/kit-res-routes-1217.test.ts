// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two facts about the resources part of the kit that a run otherwise finds only on a live server.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const res = JSON.parse(readFileSync(new URL("../v3/parts/res.json", import.meta.url), "utf8")) as {
  routes: Record<string, { body?: { body?: Record<string, unknown> } }>;
};

test("the kit offers no connection removal, because Vana cannot put a removed connection back", () => {
  // Vana's delete erases the connection for good; registering the same id again answers 409 connection_deleted
  // (packages/server/src/storage/pdpp-records-sqlite-store.ts registerConnection). A suite that removes it to test the
  // owner's disconnect could not restore the seeded cast for the next case, so the route is left out and the case is
  // not offered.
  assert.equal(res.routes.instanceDisconnect, undefined);
});

test("the kit's ingest passes a record's op through, so a delete the suite sends is not stored as an upsert", () => {
  // The suite's record writes carry `op` only when a record has one; `{record.op?}` drops the member otherwise.
  assert.equal(res.routes.ingest?.body?.body?.op, "{record.op?}");
});
