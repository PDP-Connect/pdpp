// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a family case whose approval did not reach the client's callback with a code said only "an accepted approval is needed",
// with nothing to tell where the owner was sent.

import assert from "node:assert/strict";
import { it } from "node:test";
import { CLIENT_REQUEST_STATE } from "../src/harness/client-selection.ts";
import { callbackNote } from "../src/tests/authorization-family-support.ts";

const client = { redirectUri: "https://app.example/callback" } as never;

it("names where an approval sent the owner and what the redirect carried", () => {
  const note = callbackNote(new Response(null, { status: 302, headers: { location: `https://app.example/callback?error=access_denied&state=${CLIENT_REQUEST_STATE}` } }), client);
  assert.equal(note, "answered HTTP 302, redirecting to the registered callback with error, state (error access_denied) and the client's state");
});

it("says so when there is no redirect or the state differs", () => {
  assert.equal(callbackNote(new Response("x", { status: 200 }), client), "answered HTTP 200 with no redirect");
  assert.match(callbackNote(new Response(null, { status: 302, headers: { location: "https://app.example/callback?code=c&state=other" } }), client), /code, state and another state$/u);
});
