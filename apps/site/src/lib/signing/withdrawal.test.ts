// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { createWithdrawalHandlers } from "./withdrawal.ts";

const URL = "https://pdpp.example.test/api/sign/withdraw";
const TOKEN = "valid-withdraw-token";
const WITHDRAWAL_FORM = /<form action="\/api\/sign\/withdraw" method="post">/u;
const HIDDEN_TOKEN = /name="token" type="hidden" value="valid-withdraw-token"/u;
const DONE_LOCATION = /\/principles\?withdraw=done#sign$/u;
const CONFIRMATION_TITLE = /Withdraw your signature\?/u;

function request(method: "GET" | "HEAD", token = TOKEN): NextRequest {
  return new NextRequest(`${URL}?token=${encodeURIComponent(token)}`, { method });
}

function post(token = TOKEN): NextRequest {
  return new NextRequest(URL, {
    body: new URLSearchParams({ token }),
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    method: "POST",
  });
}

test("GET and HEAD render withdrawal confirmation without changing the register", async () => {
  let withdrawalCalls = 0;
  const handlers = createWithdrawalHandlers({
    isSigningLive: () => true,
    verifyToken: (token) => (token === TOKEN ? "signatory-1" : null),
    withdrawSignatory: () => {
      withdrawalCalls += 1;
      return Promise.resolve(true);
    },
  });

  const get = await handlers.GET(request("GET"));
  const head = await handlers.HEAD(request("HEAD"));
  const html = await get.text();
  assert.match(html, WITHDRAWAL_FORM);
  assert.match(html, HIDDEN_TOKEN);
  assert.equal(head.body, null);
  assert.equal(withdrawalCalls, 0);
});

test("POST performs one withdrawal and reports completion", async () => {
  const withdrawn: string[] = [];
  const handlers = createWithdrawalHandlers({
    isSigningLive: () => true,
    verifyToken: (token) => (token === TOKEN ? "signatory-1" : null),
    withdrawSignatory: (id) => {
      withdrawn.push(id);
      return Promise.resolve(true);
    },
  });

  const response = await handlers.POST(post());
  assert.equal(response.status, 303);
  assert.match(response.headers.get("location") ?? "", DONE_LOCATION);
  assert.deepEqual(withdrawn, ["signatory-1"]);
});

test("a failed withdrawal lookup is unavailable, not done", async () => {
  const handlers = createWithdrawalHandlers({
    isSigningLive: () => true,
    verifyToken: (token) => (token === TOKEN ? "signatory-1" : null),
    withdrawSignatory: () => Promise.reject(new Error("lookup failed")),
  });
  const response = await handlers.POST(post());

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Signing is temporarily unavailable." });
});

test("an older withdrawal link still opens its confirmation", async () => {
  const oldLink = "previously-issued-withdrawal-link";
  let verification: { now: number; purpose: string } | null = null;
  const handlers = createWithdrawalHandlers({
    isSigningLive: () => true,
    verifyToken: (token, purpose, now) => {
      verification = { now, purpose };
      return token === oldLink ? "signatory-1" : null;
    },
    withdrawSignatory: () => Promise.resolve(true),
  });

  const response = await handlers.GET(request("GET", oldLink));
  assert.equal(response.status, 200);
  assert.match(await response.text(), CONFIRMATION_TITLE);
  assert.deepEqual(verification, { now: 0, purpose: "withdraw" });
});
