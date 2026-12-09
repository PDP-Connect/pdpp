// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { earlierChoiceLabelBound } from "../src/tests/authorization-family-grants.ts";

test("earlier wording must be retained, including when it is re-shown at final review", () => {
  const label = { member: "display.name", language: "en", text: "Synthetic earlier choice" };
  const other = { ...label, language: "fr" };
  assert.equal(earlierChoiceLabelBound(label, [label], other, other, other), true);
  assert.equal(earlierChoiceLabelBound(label, [], label, label, label), true);
  assert.equal(earlierChoiceLabelBound(label, [], label, label, other), false);
  assert.equal(earlierChoiceLabelBound(label, [], label, label, undefined), false);
});
