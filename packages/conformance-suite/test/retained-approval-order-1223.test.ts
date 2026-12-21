// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { CLIENT_REQUEST_STATE } from "../src/harness/client-selection.ts";
import { observeRetainedApproval } from "../src/tests/authorization-family-review.ts";

const client = { id: "test-client", redirectUri: "https://client.example/cb" };

test("the retained-consent read follows ordinary redemption of this review's callback", async () => {
  const order: string[] = [];
  const got = await observeRetainedApproval({
    revision: "r1",
    finish: async () => {
      order.push("approved");
      return Response.redirect(`${client.redirectUri}?state=${CLIENT_REQUEST_STATE}&code=fixture-code`);
    },
    retained: async () => { order.push("retained"); return null; },
  }, client, async (code) => {
    assert.equal(code, "fixture-code");
    order.push("redeemed");
    return new Response(null, { status: 200 });
  });
  assert.deepEqual(order, ["approved", "redeemed", "retained"]);
  assert.equal(got.reply?.status, 200);
});

test("an unmatched approval callback is not redeemed", async () => {
  const got = await observeRetainedApproval({
    revision: "r1",
    finish: async () => Response.redirect(`${client.redirectUri}?state=another-review&code=unmatched`),
    retained: async () => null,
  }, client, async () => { throw new Error("must not redeem an unmatched callback"); });
  assert.equal(got.reply, undefined);
  assert.equal(got.retained, null);
});
