// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a grant read-back that is incomplete or names no grant must
// not be taken as the grant that was issued. A missing grant_id, or a stream
// entry that cannot be read, is unverified evidence, never a smaller grant.

import assert from "node:assert/strict";
import { it } from "node:test";
import { hasFrozenWindow, returnedGrantStreams } from "../src/harness/grant-readback.ts";

const STREAM = { name: "s", fields: ["a"] };

it("reads the streams of a grant that names the grant asked about", () => {
  assert.deepEqual(returnedGrantStreams({ grant_id: "g", streams: [STREAM] }, "g"), [STREAM]);
});

it("treats a read-back that names no grant or another grant as unverified", () => {
  assert.equal(returnedGrantStreams({ streams: [STREAM] }, "g"), undefined);
  assert.equal(returnedGrantStreams({ grant_id: "other", streams: [STREAM] }, "g"), undefined);
  assert.equal(hasFrozenWindow({ streams: [{ ...STREAM, time_constraint: {} }] }, "g"), false);
});

it("treats a read-back with an unreadable stream entry as unverified, not as a smaller grant", () => {
  assert.equal(returnedGrantStreams({ grant_id: "g", streams: [STREAM, null] }, "g"), undefined);
  assert.equal(returnedGrantStreams({ grant_id: "g", streams: [STREAM, { name: "t", fields: [1] }] }, "g"), undefined);
});
