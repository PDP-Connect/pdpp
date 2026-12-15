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
