// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product whose records live under a path prefix (`/v1`) must be read there by the owner lifecycle members: a read that
// dropped the prefix reached the product's not-found page, and every case that used that read stopped on the version duty
// (8.17-12: "Core HTTP 0.1 was not confirmed on HTTP 404").
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { ownerHistoryFromKit } from "../src/harness/families/flip-owner-lifecycle.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

it("the ordinary records read goes under the query base, not to the origin's root", async () => {
  const paths: string[] = [];
  const server = createServer((incoming, outgoing) => {
    paths.push(incoming.url ?? "");
    const served = incoming.url?.startsWith("/v1/streams/") === true;
    outgoing.writeHead(served ? 200 : 404, { "content-type": "application/json", ...(served && { "pdpp-version": "0.1" }) }).end("{}");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const history = ownerHistoryFromKit({ run: runFor(origin), metadataUrl: `${origin}/.well-known/oauth-authorization-server`, queryBase: `${origin}/v1` }, {});
    const reply = await history.read({ accessToken: "t", refreshToken: "r", clientId: "c", expiresAt: 0, grantId: "g", tokenExpiresAt: 0 });
    assert.equal(reply.status, 200);
    assert.match(paths[0] ?? "", /^\/v1\/streams\/[^/]+\/records\?limit=1$/u);
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
});
