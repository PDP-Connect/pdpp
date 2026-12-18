// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-1: the single-record read case reports an ordinary list read that was refused.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Reply } from "./fixtures/query-surface-loopback.ts";
import { drive } from "./fixtures/query-surface-loopback.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const SERVER_ERROR: Reply = { status: 500, body: { error: { code: "server_error" } } };

describe("RS-1 single record read: an unreadable list is a failure", () => {
  it("fails when the list read is refused", async () => {
    assert.equal(legacyOutcomeName((await drive("RS-1/single-record-read", () => SERVER_ERROR)).outcome), "fail");
  });
  it("is Not verified when the list is an empty page", async () => {
    const result = await drive("RS-1/single-record-read", () => ({
      status: 200,
      body: { object: "list", data: [], has_more: false },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  });
});
