// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a load-only token fault cannot be compared run against run when the private record hides the code and
// the code verifier. A case can ask for them to be kept, labelled by variant; everything else stays hidden.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { keepingCredentialValues, recordProductExchange, withExchangeLog } from "../src/harness/case-exchanges.ts";

const token = () => ({
  method: "POST",
  url: "http://localhost:1/pdpp/v1/token",
  requestHeaderNames: ["content-type"],
  requestHeaders: { "content-type": "application/x-www-form-urlencoded", cookie: "sid=abc" },
  requestBody: "grant_type=authorization_code&code=CODE123&code_verifier=VERIFIER456&client_id=c",
  status: 400,
  headers: { "content-type": "application/json", location: "https://app.example/cb?code=CODE123&handoff=h" },
  body: '{"error":"invalid_grant","session_id":"as_777","access_token":"tok"}',
});

describe("keepingCredentialValues", () => {
  it("keeps the code, the verifier and the session id, labelled, and nothing else", async () => {
    const { exchanges } = await withExchangeLog(async () => {
      await keepingCredentialValues("AS-3a:without-proof", async () => recordProductExchange(token()));
    });
    const wire = exchanges[0]?.wire;
    assert.equal(wire?.variant, "AS-3a:without-proof");
    assert.match(wire?.request.body ?? "", /code=CODE123/u);
    assert.match(wire?.request.body ?? "", /code_verifier=VERIFIER456/u);
    assert.match(wire?.response.body ?? "", /"session_id":"as_777"/u);
    assert.match(wire?.response.headers.location ?? "", /code=CODE123&handoff=h/u);
    assert.equal(wire?.request.headers.cookie, "<redacted>");
    assert.match(wire?.response.body ?? "", /"access_token":"\[redacted\]"/u);
  });

  it("hides them again outside the scope", async () => {
    const { exchanges } = await withExchangeLog(async () => {
      recordProductExchange(token());
    });
    const wire = exchanges[0]?.wire;
    assert.equal(wire?.variant, undefined);
    assert.doesNotMatch(wire?.request.body ?? "", /CODE123|VERIFIER456/u);
    assert.doesNotMatch(wire?.response.body ?? "", /as_777/u);
  });
});
