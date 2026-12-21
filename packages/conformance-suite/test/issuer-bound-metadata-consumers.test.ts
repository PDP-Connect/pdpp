// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { clientRefresh } from "../src/harness/families/flip-life-members.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { discoveredEndpoints } from "../src/targets/http-target.ts";
import { oauth } from "../src/tests/authorization-family-support.ts";

test("OAuth uses exact issuer metadata before accepting endpoints", async () => {
  const stand = createAuthorizationStandIn();
  const mismatched = { ...stand, request: async (request: Request) => {
    const response = await stand.request(request);
    if (request.url !== stand.metadataUrl) return response;
    const metadata = await response.json() as Record<string, unknown>;
    return Response.json({ ...metadata, issuer: `${String(metadata.issuer)}/` });
  } };
  await assert.rejects(oauth(mismatched), /exact configured issuer/u);
  assert.ok(await oauth(stand));
});

test("refresh and endpoint lookup do not proceed with an unbound metadata document", async () => {
  let origin = "";
  let bound = false;
  let posts = 0;
  const server = createServer((request, response) => {
    if (request.method === "POST") {
      posts++;
      response.writeHead(200, { "Content-Type": "application/json" }).end("{}");
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
      issuer: bound ? origin : `${origin}/`, token_endpoint: `${origin}/token`,
    }));
  });
  try {
    const { port } = await listenLoopback(server);
    origin = `http://127.0.0.1:${port}`;
    const url = `${origin}/.well-known/oauth-authorization-server`;
    const run = { bases: { as: origin }, parameters: {}, multiInstance: false, secrets: {} };
    await assert.rejects(clientRefresh(run, url, "fixture-token", "fixture-client"), /exact configured issuer/u);
    await assert.rejects(discoveredEndpoints(url, origin), /exact configured issuer/u);
    await assert.rejects(discoveredEndpoints(url), /exact configured issuer/u);
    assert.equal(posts, 0);
    bound = true;
    assert.equal((await discoveredEndpoints(url, origin)).issuance, `${origin}/token`);
    assert.equal((await clientRefresh(run, url, "fixture-token", "fixture-client")).status, 200);
    assert.equal(posts, 1);
  } finally {
    await closeLoopback(server);
  }
});
