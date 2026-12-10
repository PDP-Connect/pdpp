// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { isUndecidedRecoveryResponse } from "../src/tests/grant-delivery.ts";

test("an interrupted recovery result is not a refusal decision", () => {
  for (const status of [0, 302, 408, 429, 500, 502, 503, 504]) {
    assert.equal(isUndecidedRecoveryResponse(status), true, String(status));
  }
  for (const status of [200, 400, 401, 403, 404]) {
    assert.equal(isUndecidedRecoveryResponse(status), false, String(status));
  }
});
