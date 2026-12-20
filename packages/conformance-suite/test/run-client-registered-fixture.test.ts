// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "../src/harness/client-oauth.ts";

test("the fixture AS accepts the declared public client and both registered callback paths", async (t) => {
  const fixture = await startClientFixture();
  t.after(() => fixture.close());
  const redirectUris = ["http://127.0.0.1:44901/first", "http://127.0.0.1:44901/second"];
  fixture.registerSessionClient({ clientId: "sample-kit-client", redirectUris });
  const challenge = createHash("sha256").update("plain-fixture-verifier-only-for-this-acceptance-test").digest("base64url");
  for (const redirectUri of redirectUris) {
    const response = await fetch(fixture.url + FIXTURE_AS_PATHS.par, {
      method: "POST",
      body: new URLSearchParams({
        client_id: "sample-kit-client",
        redirect_uri: redirectUri,
        response_type: "code",
        code_challenge: challenge,
        code_challenge_method: "S256",
        authorization_details: JSON.stringify([FIXTURE_SELECTION]),
      }),
    });
    assert.equal(response.status, 201, await response.text());
  }
});

test("one fixture accepts both registered client authentication methods", async (t) => {
  const fixture = await startClientFixture();
  t.after(() => fixture.close());
  const basic = { clientId: "basic-fixture", clientSecret: "synthetic-basic-value", redirectUris: ["http://127.0.0.1:44901/basic"] };
  const open = { clientId: "public-fixture", redirectUris: ["http://127.0.0.1:44901/public"] };
  fixture.registerSessionClients([basic, open]);
  const discovery = await (await fetch(fixture.url + FIXTURE_AS_PATHS.metadata)).json() as { token_endpoint_auth_methods_supported: string[] };
  assert.deepEqual(discovery.token_endpoint_auth_methods_supported, ["client_secret_basic", "none"]);
  const challenge = createHash("sha256").update("plain-fixture-verifier-only-for-this-acceptance-test").digest("base64url");
  for (const client of [basic, open]) {
    const response = await fetch(fixture.url + FIXTURE_AS_PATHS.par, {
      method: "POST",
      headers: "clientSecret" in client ? { authorization: `Basic ${Buffer.from(`${client.clientId}:${client.clientSecret}`).toString("base64")}` } : {},
      body: new URLSearchParams({
        client_id: client.clientId,
        redirect_uri: client.redirectUris[0] ?? "",
        response_type: "code",
        code_challenge: challenge,
        code_challenge_method: "S256",
        authorization_details: JSON.stringify([FIXTURE_SELECTION]),
      }),
    });
    assert.equal(response.status, 201, await response.text());
  }
});

test("owner configuration reaches secondary pool clients, not only the primary", async (t) => {
  const fixture = await startClientFixture();
  t.after(() => fixture.close());
  fixture.registerSessionClients([
    { clientId: "basic-fixture", clientSecret: "synthetic-basic-value", redirectUris: ["http://127.0.0.1:44901/basic"] },
    { clientId: "public-fixture", redirectUris: ["http://127.0.0.1:44901/public"] },
  ]);
  fixture.configureOwner({ deny: true });
  const challenge = createHash("sha256").update("plain-fixture-verifier-only-for-this-acceptance-test").digest("base64url");
  const params = new URLSearchParams({
    client_id: "public-fixture", redirect_uri: "http://127.0.0.1:44901/public", response_type: "code",
    code_challenge: challenge, code_challenge_method: "S256",
    authorization_details: JSON.stringify([FIXTURE_SELECTION]),
  });
  const response = await fetch(`${fixture.url}${FIXTURE_AS_PATHS.authorization}?${params}`, { redirect: "manual" });
  const location = new URL(response.headers.get("location") ?? "");
  assert.equal(location.searchParams.get("error"), "access_denied");
  assert.equal(location.searchParams.has("code"), false);
});
