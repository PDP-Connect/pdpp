// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-6: a page cursor presented as changes_since is judged only after an ordinary first page was read.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Reply } from "./fixtures/query-surface-loopback.ts";
import { drive, R1 } from "./fixtures/query-surface-loopback.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const INVALID_CURSOR = { error: { type: "invalid_request_error", code: "invalid_cursor", message: "bad" } };
const SERVER_ERROR: Reply = { status: 500, body: { error: { code: "server_error" } } };

describe("RS-6 page cursor as changes_since: an unreadable first page is a failure", () => {
  const caseId = "RS-6/cursor-not-accepted-as-changes-since";
  it("fails when the ordinary first page read is refused", async () => {
    assert.equal(legacyOutcomeName((await drive(caseId, () => SERVER_ERROR)).outcome), "fail");
  });
  it("is Not verified when the stream is too short to page", async () => {
    const result = await drive(caseId, () => ({
      status: 200,
      body: { object: "list", data: [R1], has_more: false },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  });
  it("passes when a page cursor is refused as changes_since", async () => {
    const result = await drive(caseId, (url) =>
      url.searchParams.get("changes_since")
        ? { status: 400, body: INVALID_CURSOR }
        : { status: 200, body: { object: "list", data: [R1], has_more: true, next_cursor: "c1" } }
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass");
  });
});
