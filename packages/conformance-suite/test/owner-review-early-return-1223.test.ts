// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { withExchangeLog } from "../src/harness/case-exchanges.ts";
import { AuthorizationJourney, type OpenedReview } from "../src/harness/journey/authorization-journey.ts";

const redirectUri = "https://client.fixture.invalid/callback";
const outcome = { kind: "awaiting-decision", url: "https://owner.fixture.invalid/review" } as OpenedReview["outcome"];
const opened = { outcome, arrivedBefore: 1, callback: { redirectUri, state: "this-review" } };
const callback = new URL(`${redirectUri}?state=this-review&error=access_denied`);
const older = new URL(`${redirectUri}?state=other-review&error=access_denied`);
function journey(arrivalLog: URL[], ownerPage: () => Promise<unknown>) {
  return { arrivalLog, ownerPage, queue: Promise.resolve(), stagedReviews: new WeakMap(), decideOpenReview: AuthorizationJourney.prototype.decideOpenReview } as unknown as AuthorizationJourney;
}

test("an opted-in ineligible review returns its exact pre-decision browser callback without a click", async () => {
  const fixture = journey([older, callback], async () => { throw new Error("there must not be another page action"); });
  const observed = await withExchangeLog(() => fixture.decideOpenReview("deny", opened, undefined, { observeProductReturn: true }));
  assert.equal(observed.value.beforeDecision, true);
  assert.equal(observed.value.arrivalUrl, callback.href);
  assert.equal(observed.value.arrival?.get("error"), "access_denied");
  assert.equal(observed.exchanges.length, 1);
});

test("without the opt-in or with two different matching callbacks, a previous return is not an owner decision", async () => {
  const page = async () => { throw new Error("there must not be another page action"); };
  await assert.rejects(journey([older, callback], page).decideOpenReview("approve", opened), /returned before/u);
  const different = new URL(callback.href);
  different.searchParams.set("error_description", "another answer");
  await assert.rejects(journey([older, callback, different], page).decideOpenReview("deny", opened, undefined, { observeProductReturn: true }), /returned before/u);
  const twice = await journey([older, callback, new URL(callback.href)], page).decideOpenReview("deny", opened, undefined, { observeProductReturn: true });
  assert.equal(twice.arrivalUrl, callback.href, "one answer delivered twice is one answer");
});

test("a callback delivered while the page is being read is used before any new action", async () => {
  const arrivals = [older];
  const fixture = journey(arrivals, async () => ({
    url: async () => { arrivals.push(callback); return "https://owner.fixture.invalid/review"; },
  }));
  const observed = await fixture.decideOpenReview("deny", opened, undefined, { observeProductReturn: true });
  assert.equal(observed.beforeDecision, true);
  assert.equal(observed.arrivalUrl, callback.href);
});
