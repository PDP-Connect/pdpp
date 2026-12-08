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

test("wire capture rejects a second active install and allows a fresh install after restore", async () => {
  const { captureUuFetch } = await import("../src/targets/uu-api-wire-trace.ts");
  const original = globalThis.fetch;
  const restore = captureUuFetch("unused-uu-wire-capture.jsonl");
  const wrapped = globalThis.fetch;
  try {
    assert.throws(
      () => {
        // Undo the unintended wrapper if the guard is absent.
        captureUuFetch("unused-duplicate-capture.jsonl")();
      },
      { message: "UU fetch capture is already installed." }
    );
    assert.equal(globalThis.fetch, wrapped);
  } finally {
    restore();
  }
  assert.equal(globalThis.fetch, original);

  const restoreNext = captureUuFetch("unused-next-capture.jsonl");
  try {
    restore();
    assert.notEqual(globalThis.fetch, original);
  } finally {
    restoreNext();
  }
  assert.equal(globalThis.fetch, original);
});
