// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { openIdentityRequest } from "../src/harness/families/flip-hosted-clients.ts";

const start = "https://issuer.example/authorize";
const offered = { state: "fresh-state", redirectUri: "http://localhost:16101/callback" };

const owner = (kind: string, refusal?: Record<string, unknown>, arrival?: string, destination = offered.redirectUri) => {
  const decided: string[] = [];
  return {
    decided,
    openReview: () => Promise.resolve({
      outcome: { kind }, arrivedBefore: 0,
      ...(arrival !== undefined && { arrival: new URLSearchParams(arrival), arrivalUrl: `${destination}?${arrival}` }),
    }),
    shownRefusal: () => Promise.resolve(refusal),
    decideOpenReview: (decision: string) => {
      decided.push(decision);
      return Promise.resolve({ outcome: { kind: "returned" } });
    },
  } as never as Parameters<typeof openIdentityRequest>[0] & { decided: string[] };
};

it("takes a review the owner's page opened as the identity admitted, and declines it", async () => {
  const stand = owner("awaiting-decision");
  assert.deepEqual(await openIdentityRequest(stand, start, offered), { admitted: true });
  assert.deepEqual(stand.decided, ["deny"]);
});

it("keeps an owner-page refusal undecided, including a purported upstream status", async () => {
  const stand = owner("stuck", { code: "unregistered_client", status: 403, stage: "review" });
  const opened = await openIdentityRequest(stand, start, offered);
  assert.ok("undecided" in opened);
  assert.match(opened.undecided, /no deciding response/u);
  assert.deepEqual(stand.decided, []);
});

it("uses an error-only return with a matching state at the actual registered alias", async () => {
  const stand = owner("returned", undefined, "state=fresh-state&error=invalid_client");
  assert.deepEqual(await openIdentityRequest(stand, start, offered), {
    admitted: false, refusal: { error: "invalid_client" }, errorCode: "invalid_client",
  });
  assert.deepEqual(stand.decided, []);
});

it("does not decide from an absent, stale, ambiguous or wrong-origin callback", async () => {
  await Promise.all([
    undefined, "error=invalid_client", "state=older&error=invalid_client",
    "state=fresh-state&state=fresh-state&error=invalid_client", "state=fresh-state&error=",
    "state=fresh-state&code=abc", "state=fresh-state&error=invalid_client&code=abc",
    "state=fresh-state&error=invalid_client&error=unauthorized_client",
  ].map(async (arrival) => {
    assert.ok("undecided" in await openIdentityRequest(owner("returned", undefined, arrival), start, offered));
  }));
  const wrong = owner("returned", undefined, "state=fresh-state&error=invalid_client", "http://127.0.0.1:16101/callback");
  assert.ok("undecided" in await openIdentityRequest(wrong, start, offered));
});
