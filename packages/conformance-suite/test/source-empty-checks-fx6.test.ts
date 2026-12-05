// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { outcome } from "../src/source/runner.ts";

test("zero checked streams do not produce a passing source outcome", () => {
  assert.equal(outcome([]), "not-tested");
});
