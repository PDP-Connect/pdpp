// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a product that shows its exact terms only on the page after the first one was judged on the first page when
// the owner changed nothing, so terms the owner did see counted as never read.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FINAL_APPROVAL_KEPT } from "../src/harness/browser/owner-pages.ts";
import { withoutFinalReviewMarker } from "../src/harness/browser/final-review-marker.ts";
import { authorizationFamilyFromKit } from "../src/harness/families/authorization-from-kit.ts";
import type { AuthorizationJourney, OpenedReview } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { OwnerPageRefusal } from "../src/harness/owner-page-notice.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const origin = "http://127.0.0.1:1";
const entry = `${origin}/review/session-fixture`;
const final = `${origin}/final`;
const callback = { state: "fixture-state", redirectUri: "http://127.0.0.1:9/callback" };
const actor = { origin, cookie: "fixture-session=one" };
const opened = (url: string, terms: string): OpenedReview => ({
  arrivedBefore: 0, callback,
  outcome: {
    kind: "awaiting-decision", url, finalOrigin: origin,
    ran: [{ address: url, task: "show", commands: [], captured: { requesterLabel: { found: true, text: terms } } }],
    captures: [{ url, task: "show", phase: "before", html: "" }, { url, task: "show", phase: "after", html: terms }],
  },
});

type Mode = "marked" | "unmarked" | "tab moved" | "tab taken first" | "approval refused" | "approval kept" | "first page refuses" | "no final page" | "refused on the way";

async function review(mode: Mode, decision: "approve" | "decline", mock: { method: typeof test.mock.method }, asked?: Record<string, never>) {
  const calls: string[] = [];
  const first = opened(entry, "First page");
  const last = opened(final, "Final page");
  const stuck = { ...last, outcome: { kind: "stuck", url: final, captures: [], finalOrigin: origin, ran: [], reason: "not reached" } } as OpenedReview;
  let stagedOnce = false;
  let pressed = false;
  const journey = {
    authorizationEndpoint: () => `${origin}/authorize`,
    client: () => ({ id: "fixture-client", redirectUri: callback.redirectUri }),
    signedInOwner: async () => actor, ownerSession: async () => actor,
    openReview: async () => first,
    stageFinalReview: async (opening: unknown, task: string, choice: unknown) => {
      assert.equal(opening, first);
      assert.deepEqual(choice, { lists: {}, values: {} });
      calls.push(`stage ${task}`);
      stagedOnce = true;
      return mode === "no final page" || mode === "refused on the way" ? stuck : last;
    },
    reviewStillOpen: async () => mode !== "tab taken first" && !(mode === "tab moved" && stagedOnce),
    shownRefusal: async () => mode === "first page refuses" || (mode === "refused on the way" && stagedOnce) || (mode === "approval refused" && pressed) ? { status: 400 } : undefined,
    decideOpenReview: async (taken: string, on: unknown) => {
      calls.push(`${taken} on ${on === last ? "final" : on === first ? "first" : "other"}`);
      pressed = true;
      if (mode === "approval kept" || mode === "approval refused") return { outcome: { ...stuck.outcome, reason: `The "approve" task did not complete: ${FINAL_APPROVAL_KEPT}` } };
      const arrival = new URLSearchParams(taken === "deny" ? { error: "access_denied", state: callback.state } : { code: "c", state: callback.state });
      return { outcome: { kind: "returned" }, arrival, arrivalUrl: `${callback.redirectUri}?${arrival}` };
    },
  } as unknown as AuthorizationJourney;
  const base = runFor(origin);
  const run: KitRun = { ...base, parameters: {
    ...base.parameters,
    pages: [
      ...(base.parameters.pages ?? []).filter(({ task }) => task !== "approve"),
      { task: "approve", match: "{as}/review/*", commands: [["click", "id", "continue"], ...(mode === "unmarked" ? [] : [["final-review"] as const]), ["click", "id", "allow"]] },
    ],
    addresses: { ...base.parameters.addresses, reviewEntry: "{as}/review/{sessionId}" },
    routes: { ...base.parameters.routes, reviewDecision: { method: "POST", url: "{as}/decide/{sessionId}", as: "owner" }, reviewRead: { method: "POST", url: "{as}/read/{sessionId}", as: "owner", returns: { reviewDigest: "$.reviewDigest" } } },
  } };
  mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const { url } = new Request(input);
    if (mode === "approval kept" && url === `${origin}/decide/session-fixture`) calls.push("route");
    if ((mode === "approval kept" || mode === "approval refused") && url === `${origin}/decide/session-fixture`) return Response.json({ error: "stale_review" }, { status: 409 });
    assert.equal(url, `${origin}/read/session-fixture`, "the final page is read on the session of the first");
    return Response.json({ reviewDigest: "digest" });
  });
  const read = await authorizationFamilyFromKit({ journey, metadataUrl: `${origin}/m`, run }).review?.(entry, asked, callback);
  const answer = await read?.finish(decision, read.revision);
  return { calls, page: read?.renderedHtml, earlier: read?.earlierSteps?.length ?? 0, location: answer?.headers.get("location") ?? "", status: answer?.status };
}

test("an owner who changes nothing is read and answered on the final page", async (t) => {
  const approved = await review("marked", "approve", t.mock);
  assert.equal(approved.page, "Final page");
  assert.deepEqual(approved.calls, ["stage approve", "approve on final"]);
  assert.match(approved.location, /code=c/u);
  // A choice that names nothing is the same owner.
  assert.equal((await review("marked", "approve", t.mock, {})).page, "Final page");
});

test("a decline is taken on the final page", async (t) => {
  assert.deepEqual((await review("marked", "decline", t.mock)).calls, ["stage approve", "deny on final"]);
});

test("a kit that marks no final page is read on the page the request opened, as before", async (t) => {
  const { calls, page } = await review("unmarked", "approve", t.mock);
  assert.equal(page, "First page");
  assert.deepEqual(calls, ["approve on first"]);
});

test("a review whose tab another request took is decided from its first page", async (t) => {
  assert.deepEqual((await review("tab moved", "approve", t.mock)).calls, ["stage approve", "approve on first"]);
});

test("a review whose tab another request took before the final page is read and decided from its first page", async (t) => {
  assert.deepEqual((await review("tab taken first", "approve", t.mock)).calls, ["approve on first"]);
});

test("a final approval that the product's page refuses is refused as its decision route says", async (t) => {
  const { location, status } = await review("approval refused", "approve", t.mock);
  assert.deepEqual({ location, status }, { location: "", status: 409 });
});

test("a final approval that never brings the client an answer, with no refusal shown, is not taken again on the route", async (t) => {
  await assert.rejects(review("approval kept", "approve", t.mock), /did not return to the registered client/u);
});

test("a first page that refuses the request is not pressed on", async (t) => {
  assert.deepEqual((await review("first page refuses", "decline", t.mock)).calls, ["deny on first"]);
});

test("a request that leads to no final page is read on its first page", async (t) => {
  const { calls, page } = await review("no final page", "approve", t.mock);
  assert.equal(page, "First page");
  assert.deepEqual(calls, ["stage approve", "approve on first"]);
});

test("a refusal in place of the final page is the product's answer", async (t) => {
  await assert.rejects(review("refused on the way", "approve", t.mock), (error: unknown) => error instanceof OwnerPageRefusal);
});

test("a plain approval may be played without the pause", () => {
  assert.deepEqual(withoutFinalReviewMarker([["click", "id", "a"], ["final-review"], ["click", "id", "b"]]), [["click", "id", "a"], ["click", "id", "b"]]);
});
