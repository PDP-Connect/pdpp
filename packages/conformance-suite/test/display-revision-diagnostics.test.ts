// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { sharedDisplayRevisionCount } from "../src/tests/authorization-family-review.ts";

test("revision conflicts count pairs without returning any chosen text or revision", () => {
  const revision = "synthetic-private-revision";
  const expected = { language: "en", text: "synthetic-private-name" };
  assert.equal(sharedDisplayRevisionCount([{ revision, expected }, { revision, expected }]), 0);
  assert.equal(sharedDisplayRevisionCount([{ revision, expected }, { revision, expected: { ...expected, language: "fr" } }]), 1);
});
