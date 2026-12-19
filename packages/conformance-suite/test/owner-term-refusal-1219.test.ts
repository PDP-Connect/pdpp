// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A 409 stale_review that says the owner's proposed term is not covered by the recipient's authority refuses that term; a plain
// stale_review is the review having moved on and decides nothing.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { refusesOwnerTerm } from "../src/tests/selection-resolution.ts";

describe("a stale_review that names the owner's term", () => {
  it("is a refusal of the term when it says the term is not covered by the recipient's applicable authority", () => {
    assert.equal(refusesOwnerTerm({ error: "stale_review", error_description: "the requested retention term is not covered by the recipient's applicable authority" }), true);
  });
  it("is not one when it only says the review is stale, or has no words", () => {
    assert.equal(refusesOwnerTerm({ error: "stale_review", error_description: "the review changed" }), false);
    assert.equal(refusesOwnerTerm({ error: "stale_review" }), false);
    assert.equal(refusesOwnerTerm(undefined), false);
  });
});
