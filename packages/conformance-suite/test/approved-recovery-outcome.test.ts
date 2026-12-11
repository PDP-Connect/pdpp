// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { isUndecidedApprovedRecovery } from "../src/tests/grant-delivery.ts";

test("transport or service interruption is not a recovery refusal", () => {
  for (const status of [0, 302, 408, 429, 500, 502, 503, 504]) {
    assert.equal(isUndecidedApprovedRecovery(status), true, String(status));
  }
  for (const status of [200, 400, 401, 403, 404]) {
    assert.equal(isUndecidedApprovedRecovery(status), false, String(status));
  }
});
