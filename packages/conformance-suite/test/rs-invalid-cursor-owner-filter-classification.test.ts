// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { isOptionalOwnerFilterDecline } from "../src/tests/resource-family-invalid-cursor.ts";

test("only a classified refusal can omit the optional owner filter restart", () => {
  for (const code of ["invalid_request", "unknown_field"]) {
    const json = { error: { code, type: "invalid_request_error" } };
    assert.equal(isOptionalOwnerFilterDecline({ status: 400, json }, true), true);
    assert.equal(isOptionalOwnerFilterDecline({ status: 400, json }), false);
    for (const status of [200, 403, 429, 503]) {
      assert.equal(isOptionalOwnerFilterDecline({ status, json }, true), false);
    }
  }
  assert.equal(isOptionalOwnerFilterDecline({ status: 400, json: null }, true), false);
  for (const error of [
    { code: "authentication_error", type: "invalid_request_error" },
    { code: "invalid_request", type: "api_error" },
  ]) {
    assert.equal(isOptionalOwnerFilterDecline({ status: 400, json: { error } }, true), false);
  }
});
