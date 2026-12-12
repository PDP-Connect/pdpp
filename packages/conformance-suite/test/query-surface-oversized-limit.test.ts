// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-10: the clamped page is a decoded list with a data array.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { drive, R1 } from "./fixtures/query-surface-loopback.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

describe("RS-10 oversized limit: the clamped page is a decoded list", () => {
  const caseId = "RS-10/oversized-limit-clamped-with-warning";
  const warning = { warnings: [{ code: "limit_clamped" }] };
  it("fails when a 200 carries the warning but no data array", async () => {
    const result = await drive(caseId, () => ({ status: 200, body: { object: "list", meta: warning } }));
    assert.equal(legacyOutcomeName(result.outcome), "fail");
  });
  it("passes when the page is a list bounded to the maximum with the warning", async () => {
    const result = await drive(caseId, () => ({
      status: 200,
      body: { object: "list", data: [R1], has_more: false, meta: warning },
    }));
    assert.equal(legacyOutcomeName(result.outcome), "pass");
  });
  for (const status of [429, 503]) {
    it(`leaves a request answered ${status} not verified`, async () => {
      const result = await drive(caseId, () => ({ status, body: { error: { code: "rate_limit_exceeded" } } }));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    });
  }
});
