// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A pushed request whose request URI the authorization endpoint answers with a 200 page (sign-in or review inline) is
// followed by the owner's session reloading that page, as it is for a direct request. RFC 9126 §4 lets a server treat a
// request URI as one-time use, so a refusal of that reload is no observation, never the product's decision.
//
// Protected risk: a product that shows its review inline on a pushed request reads as never reviewing it; or a product
// that refuses a reload of a used request URI reads as refusing the request itself.

import assert from "node:assert/strict";
import test from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import type { Sent } from "../src/tests/authorization-family-support.ts";
import { observeDeferral } from "../src/tests/authorization-family-support.ts";

const PAGE = "https://as.fixture.invalid/authorize?client_id=c&request_uri=urn%3Aietf%3Aparams%3Aoauth%3Arequest_uri%3Ax";

function sentOn(viaPar: boolean): Sent {
  const page = new Response("<p>Review the request</p>", { status: 200, headers: { "content-type": "text/html" } });
  const push = new Response(JSON.stringify({ request_uri: "urn:ietf:params:oauth:request_uri:x", expires_in: 60 }), {
    status: 201,
    headers: { "content-type": "application/json" },
  });
  return {
    entry: viaPar ? { name: "pushed authorization request", viaPar: true } : { name: "authorization request", viaPar: false },
    open: async () => page,
    response: viaPar ? push : page,
    state: "inert-fixture",
    url: PAGE,
  };
}

function refusingReview(seen: string[]): AuthorizationFamily {
  return {
    client: { id: "c", redirectUri: "https://client.fixture.invalid/callback" },
    observeReviewEntry: (location: string) => {
      seen.push(location);
      return Promise.reject(new ProductAnswer("authorization.review", { status: 400, body: { error: "invalid_request" } }));
    },
  } as unknown as AuthorizationFamily;
}

test("the owner's session reloads a pushed request's inline page, and a refused reload decides nothing", async () => {
  const seen: string[] = [];
  const { deferral } = await observeDeferral(refusingReview(seen), [sentOn(true)], [], "fixture");
  assert.deepEqual(seen, [PAGE], "the owner's browser was taken to the page the request URI opened");
  assert.equal(deferral.outcome, "undecided");
  const lacks = deferral.outcome === "undecided" ? deferral.undecided.map((item) => item.lacks).join() : "";
  assert.ok(lacks.includes("refused the owner's reload"), "a refused reload of a request URI is not the product's answer to the request");
});

test("a refusal at the owner's review of a direct request's inline page stays the product's answer", async () => {
  const seen: string[] = [];
  const { deferral } = await observeDeferral(refusingReview(seen), [sentOn(false)], [], "fixture");
  assert.deepEqual(seen, [PAGE]);
  const lacks = deferral.outcome === "undecided" ? deferral.undecided.map((item) => item.lacks).join() : "";
  assert.ok(!lacks.includes("reload"), "a direct request is not reloaded");
  assert.ok(lacks.includes("the owner review's refusal"), "the refusal is kept as the review's, to be attributed");
});

test("a review that sends the browser back to the client with an OAuth error is a refusal; the server's own trouble is not", async () => {
  const lacksOf = async (error: string) => {
    const family = {
      client: { id: "c", redirectUri: "https://client.fixture.invalid/callback" },
      observeReviewEntry: () => Promise.reject(new ProductAnswer("authorization.review", { status: 302, body: { error } })),
    } as unknown as AuthorizationFamily;
    const { deferral } = await observeDeferral(family, [sentOn(false)], [], "fixture");
    return deferral.outcome === "undecided" ? deferral.undecided.map((item) => item.lacks).join() : "";
  };
  assert.ok((await lacksOf("invalid_authorization_details")).includes("the owner review's refusal"));
  assert.ok((await lacksOf("server_error")).includes("no observed owner review"));
});

test("a review the owner's pages opened counts as reached, though it carries no revision to send back", async () => {
  const family = {
    client: { id: "c", redirectUri: "https://client.fixture.invalid/callback" },
    observeReviewEntry: () =>
      Promise.resolve({ artifact: null, revision: "", shown: null, retained: () => Promise.resolve(null), finish: () => Promise.resolve(new Response(null, { status: 302, headers: { location: "https://client.fixture.invalid/callback?error=access_denied&state=inert-fixture" } })) }),
  } as unknown as AuthorizationFamily;
  const { deferral } = await observeDeferral(family, [sentOn(true)], [], "fixture");
  const lacks = deferral.outcome === "undecided" ? deferral.undecided.map((item) => item.lacks).join() : "";
  assert.ok(!lacks.includes("no observed owner review"), lacks);
});
