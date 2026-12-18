// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The cast declares how it holds each stream it writes, and the seeded streams a case reads carry it. Before, no seeded
// stream named its semantics, so every case that applies only to a `mutable_state` stream (RS-7 owner sync eligibility)
// was deselected as "capability" for a product that holds one.
import assert from "node:assert/strict";
import { test } from "node:test";
import { seededStreamsOf } from "../src/harness/seed/cast-seed.ts";

test("a seeded stream names the semantics its declaration gave", () => {
  const streams = seededStreamsOf({
    fixture: { cast: { streams: { primary: "notes" }, instances: {} }, streams: [{ name: "notes", fields: ["id"], requiredFields: ["id"] }] },
    declaration: { streams: [{ name: "notes", semantics: "mutable_state", properties: {}, required: ["id"], primaryKey: ["id"] }] },
    readback: { present: new Set<string>() },
  } as unknown as Parameters<typeof seededStreamsOf>[0]);
  assert.equal(streams[0]?.semantics, "mutable_state");
});

import { readFileSync } from "node:fs";
test("a kit may use {stream.semantics} as a case value", () => {
  assert.match(readFileSync(new URL("../src/run/intake-3.ts", import.meta.url), "utf8"), /"stream\.semantics"/);
});

import { LEGACY_STREAMS } from "../src/harness/seed/legacy-extras.ts";
test("a disposable stream carries its semantics and the required fields its declaration states", () => {
  const name = LEGACY_STREAMS.disposable;
  const streams = seededStreamsOf({
    fixture: { cast: { streams: { primary: "notes" }, instances: { first: "i1", second: "i2" } }, streams: [] },
    declaration: { streams: [{ name, semantics: "mutable_state", properties: { id: { type: "string" }, label: { type: "string" } }, required: ["id"], primaryKey: ["id"] }] },
    readback: { present: new Set<string>([`first/${name}/d1`]) },
  } as unknown as Parameters<typeof seededStreamsOf>[0]);
  const stream = streams.find((entry) => entry.name === name);
  assert.equal(stream?.semantics, "mutable_state");
  assert.deepEqual(stream?.expectedOwnerMetadata?.schemaRequired, ["id"]);
});

import { selectionDescriptors } from "../src/harness/seed/selection-seed.ts";
import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
test("the selection fixture's date-time stream declares the field the minimum rule approves", () => {
  const document = selectionDescriptors().document as { streams: { name: string; schema: { properties: Record<string, unknown> } }[] };
  const stream = document.streams.find(({ name }) => name === SELECTION_FIXTURE.dateTime);
  assert.ok(stream && SELECTION_FIXTURE.minimum in stream.schema.properties);
});
