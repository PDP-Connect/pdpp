// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssertionOutcome } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { frozenRevisionOutcome } from "../src/tests/resource-family-declaration-revision.ts";

const passed: AssertionOutcome = { outcome: "pass", evidence: [{ source: "fixture", observation: "observed" }] };

test("the roster cannot decide frozen grant authority without the projection and read witnesses", () => {
  const missing: AssertionOutcome = { outcome: "not-run", reason: reason.fixture("old-projection", "Old projection") };
  assert.equal(frozenRevisionOutcome(passed, passed, missing, passed).outcome, "not-run");
  assert.equal(frozenRevisionOutcome(passed, passed, passed, passed).outcome, "pass");
});

test("the roster does not hide a deciding frozen-term contradiction", () => {
  const wrong: AssertionOutcome = {
    outcome: "fail", detail: "frozen scope changed",
    evidence: [{ source: "fixture", observation: "changed scope" }],
  };
  assert.equal(frozenRevisionOutcome(passed, wrong, passed, passed).outcome, "fail");
});
