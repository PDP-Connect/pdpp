// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A kit's erase route may name where the product's reply carries the instruction it recorded; the suite keeps both values.

import assert from "node:assert/strict";
import { it } from "node:test";
import { keepReturns, RETURN_NAMES } from "../src/run/origin.ts";

it("lists the instruction names a route may return", () => {
  assert.ok(RETURN_NAMES.includes("instructionId"));
  assert.ok(RETURN_NAMES.includes("instructionAcceptedAt"));
});

it("keeps the instruction the erase reply names", () => {
  const reply = { erasure: { instruction_id: "i-1", requested_at: "2026-12-18T12:00:00.000Z" } };
  const read = (value: unknown, path: string) => path.split(".").slice(1).reduce<unknown>((at, key) => (at as Record<string, unknown>)[key], value);
  const kept = keepReturns(reply, { instructionId: "$.erasure.instruction_id", instructionAcceptedAt: "$.erasure.requested_at" }, read);
  assert.deepEqual(kept, { instructionId: "i-1", instructionAcceptedAt: "2026-12-18T12:00:00.000Z" });
});
