// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a refused owner review was recorded as a dead end for the client. The owner's one offered action after
// the refusal is deny, and it ends the client's request with a callback; that callback is the answer to judge. Where
// the adapter offers no deny path, the refusal stays what it was.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { concludeRefusedReview, reviewFrom } from "../src/tests/authorization-family-support.ts";

const client = { id: "client", redirectUri: "https://client.example/callback" };
const entry = "https://as.example/pdpp/consent/session-1/review";
const pending = () => new Response(null, { status: 302, headers: { location: entry } });
const refusal = () => new ProductAnswer("authorization.review", { status: 400 });
const callbackWithDenial = () =>
  new Response(null, {
    status: 302,
    headers: { location: "https://client.example/callback?error=access_denied&state=synthetic-authorization-state" },
  });

async function refused(observeReviewEntry?: (location: string) => Promise<Response | null>) {
  const error = refusal();
  const family = {
    client,
    playedEntry: undefined,
    review: async () => {
      throw error;
    },
    ...(observeReviewEntry ? { observeReviewEntry } : {}),
  } as unknown as Parameters<typeof reviewFrom>[0];
  await assert.rejects(reviewFrom(family, pending()), error);
  return { family, error };
}

test("a refused owner review is concluded by the adapter's deny at the same location, and the callback comes back", async () => {
  const asked: string[] = [];
  const { family, error } = await refused(async (location) => {
    asked.push(location);
    return callbackWithDenial();
  });
  const concluded = await concludeRefusedReview(family, error);
  assert.deepEqual(asked, [entry]);
  assert.equal(concluded?.headers.get("location")?.includes("error=access_denied"), true);
});

test("without a deny path the refusal is left as it was", async () => {
  const { family, error } = await refused();
  assert.equal(await concludeRefusedReview(family, error), undefined);
});

test("a deny that itself fails concludes nothing", async () => {
  const { family, error } = await refused(async () => {
    throw new Error("deny refused");
  });
  assert.equal(await concludeRefusedReview(family, error), undefined);
});

test("a refusal that did not come through reviewFrom has no location to deny", async () => {
  const family = { client, observeReviewEntry: async () => callbackWithDenial() };
  assert.equal(await concludeRefusedReview(family, refusal()), undefined);
});
