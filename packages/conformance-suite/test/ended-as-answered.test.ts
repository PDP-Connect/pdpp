// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { endedAsAnswered } from "../src/tests/lifecycle-case.ts";

const at = (ms: number) => new Date(ms).toISOString();
const T = Date.UTC(2027, 0, 1);
const revoked = (endedAt: number | undefined, assessedAt: number) => ({
  assessed_at: at(assessedAt),
  read_state: "revoked",
  held_data: "permitted",
  ...(endedAt !== undefined && { ended_at: at(endedAt) }),
});

test("an ending is judged against the product's own answer, not a time the suite chose", () => {
  // Conforming: ended at the assessment, or between the earlier live answer and this one.
  assert.equal(endedAsAnswered(revoked(T, T), "revoked", "permitted"), true);
  assert.equal(endedAsAnswered(revoked(T + 500, T + 900), "revoked", "permitted", T), true);
  // Faults: no ended_at, an ending after the answer that reports it, an ending before the live answer, wrong state.
  assert.equal(endedAsAnswered(revoked(undefined, T), "revoked", "permitted"), false);
  assert.equal(endedAsAnswered(revoked(T + 1000, T), "revoked", "permitted"), false);
  assert.equal(endedAsAnswered(revoked(T - 1000, T), "revoked", "permitted", T), false);
  assert.equal(endedAsAnswered(revoked(T, T), "revoked", "erase"), false);
});
