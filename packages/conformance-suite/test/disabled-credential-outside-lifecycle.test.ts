// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";

const CLIENT = "fixture-client";
const VERIFIER = "a".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const BASIC = {
  type: "https://pdpp.dev/data-access",
  source: { id: "https://fixture.invalid/source" },
  purpose_code: "https://pdpp.dev/purpose/export",
  access_mode: "continuous",
  streams: [{ name: "fixture_stream", fields: ["id", "title"] }],
};

interface Metadata {
  readonly authorization_endpoint: string;
  readonly issuer: string;
  readonly pushed_authorization_request_endpoint: string;
  readonly token_endpoint: string;
}

const form = (url: string, body: Record<string, string>) =>
  fetch(url, { method: "POST", body: new URLSearchParams(body) });

async function issue(t: TestContext) {
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => Date.now() });
  t.after(() => peer.close());
  const as = (await (await fetch(`${peer.url}/.well-known/oauth-authorization-server`)).json()) as Metadata;
  const pushed = await form(as.pushed_authorization_request_endpoint, {
    client_id: CLIENT,
    redirect_uri: `${as.issuer}/callback`,
    response_type: "code",
    state: "s",
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    authorization_details: JSON.stringify([BASIC]),
  });
  const { request_uri: requestUri } = (await pushed.json()) as { request_uri: string };
  const query = new URLSearchParams({ client_id: CLIENT, request_uri: requestUri });
  const approved = await fetch(`${as.authorization_endpoint}?${query}`, { redirect: "manual" });
  const code = new URL(approved.headers.get("location") ?? "").searchParams.get("code") ?? "";
  const redeemed = await form(as.token_endpoint, {
    grant_type: "authorization_code",
    client_id: CLIENT,
    redirect_uri: `${as.issuer}/callback`,
    code,
    code_verifier: VERIFIER,
  });
  const tokens = (await redeemed.json()) as { access_token: string; refresh_token: string };
  return { peer, as, tokens };
}

const read = (url: string, token: string) =>
  fetch(new URL("/v1/streams", url), { headers: { Authorization: `Bearer ${token}`, "PDPP-Version": "0.1" } });

test("a disabled refresh token cannot mint new tokens", async (t) => {
  const { peer, as, tokens } = await issue(t);
  peer.disableLifecycleToken(tokens.refresh_token);
  const response = await form(as.token_endpoint, {
    client_id: CLIENT,
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
  });
  assert.equal(response.status, 400);
});

test("a disabled access token is no longer accepted for reads", async (t) => {
  const { peer, tokens } = await issue(t);
  assert.equal((await read(peer.url, tokens.access_token)).status, 200);
  peer.disableLifecycleToken(tokens.access_token);
  assert.equal((await read(peer.url, tokens.access_token)).status, 401);
});
