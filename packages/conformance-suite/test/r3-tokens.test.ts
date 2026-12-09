// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { finiteWireDeadline } from "../src/tests/token-family.ts";

test("advertised expiration must denote a finite future deadline", () => {
  assert.equal(finiteWireDeadline(60, 1000, 1000), true);
  assert.equal(finiteWireDeadline(3, 0, 1000), true);
  assert.equal(finiteWireDeadline(1, 0, 1000), false);
  assert.equal(finiteWireDeadline(Number.MAX_VALUE, 1000, 1000), false);
  assert.equal(finiteWireDeadline(Number.MAX_VALUE, 0, 1000), false);
});
