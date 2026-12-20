// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two small reads the lifecycle members rest on: the ending the product answered for a grant (an expired-grant token is made
// by waiting past it) and the authorization server's own token endpoint (the address a captured exchange must match).
// Protected risk: waiting on a guessed deadline, or matching a capture against an address the product never named.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { IssuedGrant } from "../src/harness/adapter.ts";
import { discoveredEndpoints, discoveredTokenEndpoint, grantEndOf } from "../src/targets/http-target.ts";

const grant = (body: unknown): IssuedGrant => ({ accessToken: "at", grantId: "g", streams: [], tokenResponseBody: body }) as IssuedGrant;

describe("grantEndOf", () => {
  it("reads the ending the token response names", () => {
    const at = "2030-01-01T00:00:00.000Z";
    assert.equal(grantEndOf(grant({ authorization_details: [{ grant: { expires_at: at } }] })), Date.parse(at));
  });
  it("refuses a response that names no ending (broken twin)", () => {
    assert.throws(() => grantEndOf(grant({ authorization_details: [{ grant: {} }] })));
  });
});

describe("discoveredTokenEndpoint", () => {
  it("returns the discovery document's token endpoint without its query", async () => {
    const server = createServer((_q, r) => r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ token_endpoint: "https://as.example/token?x=1" })));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      assert.equal(await discoveredTokenEndpoint(`http://127.0.0.1:${(server.address() as AddressInfo).port}/.well-known/x`), "https://as.example/token");
    } finally {
      server.close();
    }
  });
  it("names both the token and revocation endpoints, each without its query", async () => {
    const server = createServer((_q, r) => r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ token_endpoint: "https://as.example/token?x=1", revocation_endpoint: "https://as.example/revoke?y=2" })));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      assert.deepEqual(await discoveredEndpoints(`http://127.0.0.1:${(server.address() as AddressInfo).port}/.well-known/x`), { issuance: "https://as.example/token", unrequestedEnd: "https://as.example/revoke" });
    } finally {
      server.close();
    }
  });
  it("leaves an endpoint discovery does not name undefined (broken twin)", async () => {
    const server = createServer((_q, r) => r.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ token_endpoint: "https://as.example/token" })));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      assert.deepEqual(await discoveredEndpoints(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`), { issuance: "https://as.example/token" });
    } finally {
      server.close();
    }
  });
  it("is undefined when discovery names none (broken twin)", async () => {
    const server = createServer((_q, r) => r.writeHead(200, { "content-type": "application/json" }).end("{}"));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      assert.equal(await discoveredTokenEndpoint(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`), undefined);
    } finally {
      server.close();
    }
  });
});
