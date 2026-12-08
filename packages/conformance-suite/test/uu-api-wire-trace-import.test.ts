// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";

test("importing the wire matcher does not replace fetch even with capture configured", async () => {
  const original = globalThis.fetch;
  const previous = process.env.UU_WIRE_CAPTURE;
  process.env.UU_WIRE_CAPTURE = "unused-uu-wire-capture.jsonl";
  try {
    await import("../src/targets/uu-api-wire-trace.ts");
    assert.equal(globalThis.fetch, original);
  } finally {
    globalThis.fetch = original;
    if (previous === undefined) {
      delete process.env.UU_WIRE_CAPTURE;
    } else {
      process.env.UU_WIRE_CAPTURE = previous;
    }
  }
});
