// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import test from "node:test";
import { provenForm } from "../src/harness/kit/client-proof.ts";
import { createSignedClient } from "../src/harness/kit/signed-client.ts";
import { wireBodyText } from "../src/harness/wire-redaction.ts";

test("signed client authenticates separate attempts and redacts assertions in evidence", () => {
  const id = "https://client.example.test/document";
  const issuer = "https://issuer.example.test/as";
  const identity = createSignedClient(id);
  const [jwk] = identity.metadata.jwks.keys;
  assert.ok(jwk);
  assert.equal(jwk.kty, "RSA");
  assert.equal(Object.hasOwn(jwk, "d"), false);
  const publicKey = createPublicKey({ key: jwk, format: "jwk" });
  const form = new URLSearchParams({ grant_type: "authorization_code" });
  const signed = () => {
    const proof = identity.authenticate(issuer);
    return { form: provenForm(form, proof), headers: proof.headers };
  };
  const ids = new Set<string>();

  for (const request of [signed(), signed()]) {
    assert.equal(request.headers, undefined);
    assert.equal(request.form.get("client_id"), id);
    assert.equal(request.form.get("client_assertion_type"), "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
    const assertion = request.form.get("client_assertion");
    assert.ok(assertion);
    const [header, payload, signature] = assertion.split(".");
    assert.ok(header && payload && signature);
    assert.equal(verify("RSA-SHA256", Buffer.from(header + "." + payload), publicKey, Buffer.from(signature, "base64url")), true);
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    assert.equal(claims.iss, id);
    assert.equal(claims.sub, id);
    assert.equal(claims.aud, issuer);
    assert.equal(claims.exp - claims.iat, 60);
    assert.equal(ids.has(claims.jti), false);
    ids.add(claims.jti);
    const evidence = wireBodyText(request.form.toString(), "application/x-www-form-urlencoded");
    assert.ok(evidence);
    assert.equal(evidence.includes(assertion), false);
  }
  assert.equal(form.has("client_assertion"), false);

  const [header, payload, signature] = (identity.misauthenticate(issuer).fields?.client_assertion ?? "").split(".");
  assert.ok(header && payload && signature);
  assert.equal(verify("RSA-SHA256", Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature, "base64url")), false);
});
