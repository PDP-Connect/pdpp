// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { openIdentityRequest } from "../src/harness/families/flip-hosted-clients.ts";

const owner = (kind: string, refusal?: Record<string, unknown>) => {
  const decided: string[] = [];
  return {
    decided,
    openReview: () => Promise.resolve({ outcome: { kind }, arrivedBefore: 0 }),
    shownRefusal: () => Promise.resolve(refusal),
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
    refusal: { error: "unauthorized_client" },
    errorCode: "unauthorized_client",
  });
  assert.deepEqual(stand.decided, []);
});
