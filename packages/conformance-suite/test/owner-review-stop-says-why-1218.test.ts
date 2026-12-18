// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The stop for an owner decision the page did not carry out says how the page ended, so the product team can see why.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeDecision } from "../src/harness/families/flip-auth-pushed-selection.ts";

describe("an owner decision the page did not carry out", () => {
  it("says how the page ended, where, and why, without the query", () => {
    const said = describeDecision({ kind: "stuck", url: "https://app.invalid/pdpp/authorize?code=secret", reason: "The page showed an error." });
    assert.equal(said, "stuck at https://app.invalid/pdpp/authorize The page showed an error.");
    assert.ok(!said.includes("secret"));
  });
  it("names only the kind when the page gave nothing more", () => {
    assert.equal(describeDecision({ kind: "returned" }), "returned");
  });
});
