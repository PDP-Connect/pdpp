// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A report must not print a target's credential echo, and a declaration admission needs a
// decoded decision (or the target's own readback), not just a 2xx status.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeRefusedStep } from "../src/harness/adapter.ts";

const HTTP_400 = /HTTP 400/u;
const REFUSED_STEP = /step was refused: HTTP 401/u;
const SECRET = "ownertok-9f8e7d6c5b4a";

describe("describeRefusedStep never prints credential material the target echoes", () => {
  const bodies = [
    `{"error":"bad","echo":"Authorization: Bearer ${SECRET}"}`,
    `invalid access_token=${SECRET} for request`,
    `{"client_secret":"${SECRET}","error":"x"}`,
    `{"refresh_token": "${SECRET}"}`,
    `password: ${SECRET}`,
  ];
  for (const body of bodies) {
    it(`redacts ${body.slice(0, 32)}`, async () => {
      const text = await describeRefusedStep("step", new Response(body, { status: 400 }));
      assert.ok(!text.includes(SECRET), text);
      assert.match(text, HTTP_400);
    });
  }
  it("keeps only the suite step and HTTP status", async () => {
    const text = await describeRefusedStep("step", new Response('{"error":"revoke-denied"}', { status: 401 }));
    assert.match(text, REFUSED_STEP);
    assert.ok(!text.includes("revoke-denied"));
  });
});
