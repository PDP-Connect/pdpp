// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFamily, AuthorizationReview } from "../src/harness/families/authorization.ts";
import { family, GRAMMAR_ONLY, OWNER, reason, recordsOf, TYPED } from "./declaration-deferral-kit.ts";

const INVALID_DETAILS = "invalid_authorization_details";
const OWNER_REVIEW = /owner review/iu;
const ACCEPTED_INVALID = /accepted invalid request/iu;
const CORRELATED = /correlat/iu;
const COULD_NOT_FINISH = /could not be finished/iu;
const AUTHORIZATION_CODE = /authorization code/iu;

function authorizationDetails(request: Request): URL | undefined {
  const url = new URL(request.url);
  return request.method === "GET" && url.pathname === "/authorize" && url.searchParams.has("authorization_details")
    ? url
    : undefined;
}

function redirect(location: URL) {
  return new Response(null, { status: 302, headers: { Location: location.href } });
}

/** Inert exchange observations, with no external transport or credentials. */
function withInterstitial(afterSignIn: "refusal" | "review" | "unobserved" | "approval-issues" | "approval-refuses") {
  const base = family();
  const pending = new Map<string, string>();
  const request: AuthorizationFamily["request"] = (sent) => {
    const url = authorizationDetails(sent);
    if (!(url?.searchParams.get("authorization_details") ?? "").includes(GRAMMAR_ONLY)) {
      return base.request(sent);
    }
    const location = new URL("/fixture-sign-in", sent.url);
    const state = url?.searchParams.get("state") ?? "";
    pending.set(location.href, state);
    return Promise.resolve(redirect(location));
  };
  /** A review whose approval the server answers as the fixture says; the default review cannot be finished. */
  const reviewFor = (state: string): AuthorizationReview => ({
    artifact: null,
    finish: () => {
      if (afterSignIn !== "approval-issues" && afterSignIn !== "approval-refuses") {
        return Promise.reject(new Error("Observing a public validation control must not approve it."));
      }
      const callback = new URL(base.client.redirectUri);
      callback.search = new URLSearchParams(
        afterSignIn === "approval-issues" ? { code: "fixture-approved-code", state } : { error: INVALID_DETAILS, state }
      ).toString();
      return Promise.resolve(redirect(callback));
    },
    retained: () => Promise.resolve(null),
    revision: "fixture-review",
    shown: null,
  });
  const observeReviewEntry = async (location: string) => {
    const state = pending.get(location);
    if (state === undefined) {
      return (await base.review?.(location)) ?? null;
    }
    if (afterSignIn === "review" || afterSignIn === "approval-issues" || afterSignIn === "approval-refuses") {
      return reviewFor(state);
    }
    if (afterSignIn === "unobserved") {
      return null;
    }
    const callback = new URL(base.client.redirectUri);
    callback.search = new URLSearchParams({ error: INVALID_DETAILS, state }).toString();
    return redirect(callback);
  };
  return { ...base, request, observeReviewEntry };
}

function withCallbackState(correlated: boolean): AuthorizationFamily {
  const base = family(OWNER);
  return {
    ...base,
    request: (sent) => {
      const url = authorizationDetails(sent);
      const details = url?.searchParams.get("authorization_details") ?? "";
      if (!(details.includes('"fixture_optional"') && details.includes("time_range"))) {
        return base.request(sent);
      }
      const state = url?.searchParams.get("state") ?? "";
      const callback = new URL(base.client.redirectUri);
      callback.search = new URLSearchParams({
        code: "fixture-observation",
        state: correlated ? state : "another-fixture-attempt",
      }).toString();
      return Promise.resolve(redirect(callback));
    },
  };
}

test("an invalid request refused after sign-in is not an accepted invalid request", async () => {
  const result = (await recordsOf(TYPED, withInterstitial("refusal")))["6.11-16"];
  assert.equal(result?.outcome, "pass", reason(result));
});

test("an unobserved interstitial is a target-owned evidence gap", async () => {
  const result = (await recordsOf(TYPED, withInterstitial("unobserved")))["6.11-16"];
  assert.ok(result?.outcome === "not-verified", reason(result));
  assert.equal(result.cause, "target", reason(result));
  assert.match(result.missingInput, OWNER_REVIEW);
});

// Core 1218 lets an AS check a request after the owner signs in, so reaching review is not a violation. A review the
// run cannot finish leaves the answer unobserved.
test("an invalid request that reached review but could not be finished is a target-owned evidence gap", async () => {
  const result = (await recordsOf(TYPED, withInterstitial("review")))["6.11-16"];
  assert.ok(result?.outcome === "not-verified", reason(result));
  assert.equal(result.cause, "target", reason(result));
  assert.match(result.missingInput, COULD_NOT_FINISH);
});

test("an invalid request refused after the owner approved it is not an accepted invalid request", async () => {
  const result = (await recordsOf(TYPED, withInterstitial("approval-refuses")))["6.11-16"];
  assert.equal(result?.outcome, "pass", reason(result));
});

test("an invalid request that the approved review issued a code for still fails", async () => {
  const result = (await recordsOf(TYPED, withInterstitial("approval-issues")))["6.11-16"];
  assert.ok(result?.outcome === "fail", reason(result));
  assert.match(result.detail, ACCEPTED_INVALID);
  assert.match(result.detail, AUTHORIZATION_CODE);
});

test("a code not bound to the sent state does not establish issuance", async () => {
  const result = (await recordsOf(TYPED, withCallbackState(false)))["6.11-14"];
  assert.ok(result?.outcome === "not-verified", reason(result));
  assert.equal(result.cause, "target", reason(result));
  assert.match(result.missingInput, CORRELATED);
});

test("a correlated code for the invalid selection still fails", async () => {
  const result = (await recordsOf(TYPED, withCallbackState(true)))["6.11-14"];
  assert.ok(result?.outcome === "fail", reason(result));
  assert.match(result.detail, AUTHORIZATION_CODE);
});
