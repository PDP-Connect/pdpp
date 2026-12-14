// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { isValidMediaType } from "../src/harness/media-type.ts";

it("validates media type parameters instead of accepting arbitrary suffixes", () => {
  assert.equal(isValidMediaType("text/plain; charset=utf-8"), true);
  assert.equal(isValidMediaType('text/plain; charset="utf-8"'), true);
  assert.equal(isValidMediaType('multipart/mixed; boundary="a/b"'), true);
  assert.equal(isValidMediaType("text/plain;"), false);
  assert.equal(isValidMediaType("text/plain;garbage!!!"), false);
  assert.equal(isValidMediaType("text/plain; charset="), false);
});
