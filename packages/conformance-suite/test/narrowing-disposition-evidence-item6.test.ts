// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { independentDispositionJudgement } from "../src/tests/authorization-family-grants.ts";

test("nonempty disposition copy cannot substitute for independent semantic review", () => {
  assert.equal(independentDispositionJudgement("Copy is kept. Copy is deleted.", undefined), undefined);
  assert.equal(independentDispositionJudgement("A captured sentence", false), false);
  assert.equal(independentDispositionJudgement("A captured sentence", true), true);
  assert.equal(independentDispositionJudgement(" ", true), false);
});
