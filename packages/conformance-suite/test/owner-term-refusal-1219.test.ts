// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A 409 stale_review is the product's refusal of the owner's term only when the kit declares the words it uses for that; a
// plain stale_review is the review having moved on and decides nothing.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { answerOfRoute } from "../src/harness/families/flip-auth-review-capture.ts";

const WORDS = "not covered by the recipient'?s (?:applicable )?authority";
const stale = (error_description?: string) => ({ status: 409, json: { error: "stale_review", ...(error_description && { error_description }) } });

describe("a stale_review that names the owner's term", () => {
  it("is a refusal of the term when it matches the words the kit declares", () => {
    assert.equal(answerOfRoute(stale("the requested retention term is not covered by the recipient's applicable authority"), WORDS).ownerTermRefused, true);
  });
  it("is not one when it only says the review is stale, has no words, or the kit declares none", () => {
    assert.equal(answerOfRoute(stale("the review changed"), WORDS).ownerTermRefused, undefined);
    assert.equal(answerOfRoute(stale(), WORDS).ownerTermRefused, undefined);
    assert.equal(answerOfRoute(stale("not covered by the recipient's authority")).ownerTermRefused, undefined);
    assert.equal(answerOfRoute({ status: 400, json: { error: "invalid_request", error_description: "not covered by the recipient's authority" } }, WORDS).ownerTermRefused, undefined);
  });
});
