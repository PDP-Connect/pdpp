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
