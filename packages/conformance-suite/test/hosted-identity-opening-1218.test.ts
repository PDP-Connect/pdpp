// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { openIdentityRequest } from "../src/harness/families/flip-hosted-clients.ts";

const owner = (kind: string, refusal?: Record<string, unknown>, arrival?: string) => {
  const decided: string[] = [];
  return {
    decided,
    openReview: () => Promise.resolve({ outcome: { kind }, arrivedBefore: 0 }),
    shownRefusal: () => Promise.resolve(refusal),
    lastArrival: () => (arrival === undefined ? undefined : new URLSearchParams(arrival)),
    decideOpenReview: (decision: string) => {
      decided.push(decision);
      return Promise.resolve({ outcome: { kind: "returned" } });
    },
  } as never as Parameters<typeof openIdentityRequest>[0] & { decided: string[] };
};

it("takes a review the owner's page opened as the identity admitted, and declines it", async () => {
  const stand = owner("awaiting-decision");
  assert.deepEqual(await openIdentityRequest(stand, "http://p/authorize"), { admitted: true });
  assert.deepEqual(stand.decided, ["deny"]);
});

it("takes the refusal the owner's page shows as the product's refusal, with its code", async () => {
  const stand = owner("stuck", { error: "unauthorized_client" });
  assert.deepEqual(await openIdentityRequest(stand, "http://p/authorize"), {
    admitted: false,
    refusal: { error: "unauthorized_client", ownerPage: { via: "owner-page", code: "unauthorized_client" } },
    errorCode: "unauthorized_client",
  });
  assert.deepEqual(stand.decided, []);
});

it("takes a redirect back to the client that carries an error as the product's refusal", async () => {
  assert.deepEqual(await openIdentityRequest(owner("returned", undefined, "error=invalid_client"), "http://p/authorize"), {
    admitted: false,
    refusal: { error: "invalid_client" },
    errorCode: "invalid_client",
  });
});

it("does not take a page the browser could not read, or a redirect with no error, as a refusal", async () => {
  assert.deepEqual(await openIdentityRequest(owner("stuck"), "http://p/authorize"), { undecided: "the owner's page ended as \"stuck\" with no review and no refusal shown" });
  assert.match(String((await openIdentityRequest(owner("returned", undefined, "code=abc"), "http://p/authorize") as { undecided: string }).undecided), /returned/u);
});
