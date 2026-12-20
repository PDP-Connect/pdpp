// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The address the suite reads a stream's records from is the kit's, with the stream and the bases filled in; the suite carries no route of its own.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { streamRecordsUrl } from "../src/harness/families/authorization-from-kit.ts";

describe("streamRecordsUrl", () => {
  it("fills the stream (escaped) and the base into the kit's declared address", () => {
    const run = { parameters: { addresses: { streamRecords: "{rs}/records/{stream}/all" } }, bases: { rs: "http://rs.test" } } as never;
    assert.equal(streamRecordsUrl(run, "a b"), "http://rs.test/records/a%20b/all");
  });
});
