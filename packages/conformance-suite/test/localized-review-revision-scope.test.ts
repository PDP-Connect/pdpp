// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { sharedDisplayRevisionCount, unscopedReviewRevisionEvidence } from "../src/tests/authorization-family-review.ts";

test("equal opaque revision labels on distinct locale approvals are not an observed binding failure", () => {
  const independentlyStaged = [
    { revision: "1", expected: { language: "en", text: "Library" } },
    { revision: "1", expected: { language: "fr", text: "Bibliothèque" } },
  ];
  assert.equal(sharedDisplayRevisionCount(independentlyStaged), 1);
  const result = unscopedReviewRevisionEvidence();
  assert.equal(result.outcome, "inconclusive");
  if (result.outcome === "inconclusive") assert.match(result.reason.text, /different requests/u);
});
