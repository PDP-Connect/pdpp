// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { OwnerOutcome } from "../src/harness/browser/owner-pages.ts";
import type { PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { readOpenReview } from "../src/harness/families/flip-auth-review-capture.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { parametersFor } from "./fixtures/kit-stand-in.ts";

const origin = "https://owner.example.invalid";
const address = `${origin}/review`;
const prior = `${address}?step=earlier`;
const current = `${address}?step=final`;
const unexpected = (): never => {
  throw new Error("The capture-only reader must not interact with the stand-in owner.");
};
const owner: PushedOwner = {
  client: unexpected,
  authorizationEndpoint: unexpected,
  ownerSession: unexpected,
  openReview: unexpected,
  decideOpenReview: unexpected,
  lastArrival: unexpected,
  shownRefusal: unexpected,
};
const run: KitRun = { bases: { as: origin, rs: origin }, parameters: parametersFor(), multiInstance: false, secrets: {} };

function capture(before: string, after: string): Extract<OwnerOutcome, { kind: "awaiting-decision" }> {
  return {
    kind: "awaiting-decision",
    url: current,
    finalOrigin: origin,
    ran: [{ address, task: "show", commands: [], captured: { requesterLabel: { found: true, text: "Observed app" } } }],
    captures: [
      { task: "show", phase: "before", url: before, html: "" },
      { task: "show", phase: "after", url: after, html: "" },
    ],
  };
}

test("a review only reads named terms captured on the final unchanged page", async () => {
  const result = await readOpenReview(run, owner, capture(current, current));
  assert.equal(result.terms.requesterLabel, "Observed app");
  assert.equal(result.terms.streams, undefined);
  assert.equal(result.artifact, null);
});

test("a display that navigated or belonged to a prior review does not witness the final terms", async () => {
  for (const [before, after] of [[prior, current], [prior, prior]] as const) {
    const result = await readOpenReview(run, owner, capture(before, after));
    assert.equal(result.terms.requesterLabel, undefined);
    assert.equal(result.shown, null);
  }
});
