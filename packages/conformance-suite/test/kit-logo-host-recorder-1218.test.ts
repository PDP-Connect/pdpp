// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The logo-host recorder is the evidence that no request reached a client's logo host: a listener that hears
// nothing proves nothing unless its positive control is heard. These tests pin both halves (AS-7).

import assert from "node:assert/strict";
import { test } from "node:test";

import { startLogoHostRecorder } from "../src/harness/seed/logo-host-recorder.ts";

test("a fresh recorder has heard nothing and names an https loopback origin", async () => {
  const recorder = startLogoHostRecorder();
  try {
    assert.equal(recorder.hits(), 0);
    assert.equal(recorder.startedAt(), undefined);
    const origin = await recorder.origin();
    assert.match(origin, /^https:\/\/127\.0\.0\.1:\d+$/);
    assert.ok(recorder.startedAt());
    assert.equal(recorder.hits(), 0);
    assert.deepEqual(recorder.connections(), []);
  } finally {
    await recorder.close();
  }
});

test("the positive control is heard exactly once, outside any page window", async () => {
  const recorder = startLogoHostRecorder();
  try {
    await recorder.origin();
    const control = await recorder.control();
    assert.equal(control.hits, 1);
    assert.equal(recorder.hits(), 1);
    assert.equal(recorder.connections().length, 1);
    assert.equal(recorder.connections()[0]?.at, control.at);
  } finally {
    await recorder.close();
  }
});

test("writeArtifact without a directory writes nothing and returns undefined", async () => {
  const recorder = startLogoHostRecorder();
  try {
    assert.equal(recorder.writeArtifact(undefined, { hits: 0 }), undefined);
  } finally {
    await recorder.close();
  }
});
