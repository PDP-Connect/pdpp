// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { waitForSelectionReadback } from "../src/harness/seed/selection-seed.ts";
import { processListeningOnAll } from "../src/run/fence.ts";
import { refusalCallbackParameters } from "../src/tests/authorization-family-support.ts";

describe("bounded positive fixture readback", () => {
  it("waits for a successful observation and then stops", async () => {
    let reads = 0;
    const waits: number[] = [];
    const result = await waitForSelectionReadback(async () => ++reads === 3, async (ms) => { waits.push(ms); });
    assert.equal(result, true);
    assert.equal(reads, 3);
    assert.deepEqual(waits, [100, 100]);
  });

  it("does not claim success for a fixture that never appears", async () => {
    let reads = 0;
    const result = await waitForSelectionReadback(async () => { reads++; return false; }, async () => {});
    assert.equal(result, false);
    assert.equal(reads, 5);
  });
});

describe("synthetic refusal evidence", () => {
  it("recognizes only the correlated, singular error", () => {
    assert.equal(refusalCallbackParameters(new URLSearchParams({ error: "access_denied", state: "fixture" }), "fixture"), true);
    assert.equal(refusalCallbackParameters(new URLSearchParams({ error: "access_denied", state: "different" }), "fixture"), false);
    assert.equal(refusalCallbackParameters(new URLSearchParams([["error", "access_denied"], ["error", "access_denied"]]), undefined), false);
  });
});

describe("unavailable process-table evidence", () => {
  it("returns no determination when process-table enumeration is unavailable", () => {
    assert.equal(processListeningOnAll([12345], () => { throw new Error("unavailable fixture"); }), undefined);
  });
});
