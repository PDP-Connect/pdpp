// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A report must not print a target's credential echo, and a declaration admission needs a
// decoded decision (or the target's own readback), not just a 2xx status.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { adapterStep } from "../src/harness/case-stop.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";

const HTTP_400 = /HTTP 400/u;
const REFUSED_STEP = /authorization\.review answered HTTP 401/u;
const SECRET = "ownertok-9f8e7d6c5b4a";

async function refuse(body: string, status: number): Promise<ProductAnswer> {
  const refused = await adapterStep("authorization.review", () =>
    Promise.resolve(new Response(body, { status }))
  ).catch((error: unknown) => error);
  assert.ok(refused instanceof ProductAnswer);
  return refused;
}

describe("a refused adapter step never carries credential material the target echoes", () => {
  const bodies = [
    `{"error":"bad","echo":"Authorization: Bearer ${SECRET}"}`,
    `invalid access_token=${SECRET} for request`,
    `{"client_secret":"${SECRET}","error":"x"}`,
    `{"refresh_token": "${SECRET}"}`,
    `password: ${SECRET}`,
  ];
  for (const body of bodies) {
    it(`redacts ${body.slice(0, 32)}`, async () => {
      const refused = await refuse(body, 400);
      assert.ok(!JSON.stringify([refused.message, refused.exchange]).includes(SECRET), refused.message);
      assert.match(refused.message, HTTP_400);
    });
  }
  it("keeps only the adapter member and HTTP status", async () => {
    const refused = await refuse('{"error":"revoke-denied"}', 401);
    assert.match(refused.message, REFUSED_STEP);
    assert.ok(!refused.message.includes("revoke-denied"));
  });
});
