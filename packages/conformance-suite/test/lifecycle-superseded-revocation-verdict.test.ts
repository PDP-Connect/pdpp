// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { supersededRevocationUndecided } from "../src/tests/lifecycle-revocation.ts";

test("superseded revocation leaves interruption unresolved without discounting a decided reply", () => {
  assert.equal(supersededRevocationUndecided(null), true);
  assert.equal(supersededRevocationUndecided(429), true);
  assert.equal(supersededRevocationUndecided(503), true);
  assert.equal(supersededRevocationUndecided(200), false);
  assert.equal(supersededRevocationUndecided(403), false);
});
