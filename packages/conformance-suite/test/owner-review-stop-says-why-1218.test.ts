// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The stop for an owner decision the page did not carry out says how the page ended, so the product team can see why.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeDecision } from "../src/harness/families/flip-auth-pushed-selection.ts";
import { answerOfRoute, arrivalFromRoute, pageCannotCarryChoice } from "../src/harness/families/flip-auth-review-capture.ts";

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

describe("a choice the owner's page has no control for", () => {
  const stuck = (reason: string) => ({ kind: "stuck", url: "https://app.invalid/a", reason, writes: [] }) as never;
  it("is one the decision route carries, whether the control is not drawn or is kept fixed", () => {
    assert.ok(pageCannotCarryChoice(stuck('The page offers nothing matching [data-testid="pdpp-stream-keep-items"]. The page shows: x')));
    assert.ok(pageCannotCarryChoice(stuck('The page keeps [data-testid="f"] ticked and does not let the owner change it.')));
    assert.ok(pageCannotCarryChoice(stuck("The page keeps the declared control ticked and does not let the owner change it. The page showed page text (12 characters).")));
  });
  it("includes a page whose Approve does nothing once every optional stream is declined, and is not a returned decision", () => {
    assert.ok(pageCannotCarryChoice(stuck("Every task for this page ran and the page did not move on.")));
    assert.ok(!pageCannotCarryChoice({ kind: "returned" } as never));
  });
});

describe("the arrival read from the decision route's reply", () => {
  it("takes the request's state when the reply's address leaves it off, and keeps one the reply carries", () => {
    assert.equal(arrivalFromRoute(new URLSearchParams("code=c"), "s1")?.get("state"), "s1");
    assert.equal(arrivalFromRoute(new URLSearchParams("code=c&state=other"), "s1")?.get("state"), "other");
    assert.equal(arrivalFromRoute(undefined, "s1"), undefined);
  });
});

describe("the product's refusal on its decision route", () => {
  it("is the case's answer: its status, body and error code", () => {
    assert.deepEqual(answerOfRoute({ status: 400, json: { error: "access_denied", error_description: "no streams" } }), {
      status: 400,
      body: { error: "access_denied", error_description: "no streams" },
      errorCode: "access_denied",
    });
    assert.deepEqual(answerOfRoute({ status: 500, json: "oops" }), { status: 500, body: {} });
  });
});
