// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { authorizationFamilyFromKit } from "../src/harness/families/authorization-from-kit.ts";
import type { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";

for (const flow of ["authorization-code", "pushed-authorization-request"] as const) {
  test(`the ${flow} navigation requests HTML without changing other requests`, async () => {
    const wire: { accept: string; cookie: string; method: string; path: string }[] = [];
    const server = createServer((req, res) => {
      const { accept = "", cookie = "" } = req.headers;
      const path = new URL(req.url ?? "/", "http://localhost").pathname;
      const method = req.method ?? "";
      wire.push({ accept, cookie, method, path });
      if (method === "GET" && path === "/oauth/authorize") {
        if (accept.includes("text/html")) {
          res.writeHead(302, { Location: "/signin" }).end();
        } else {
          res.writeHead(401, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "sign_in_required" }));
        }
        return;
      }
      res.writeHead(204).end();
    });
    try {
      const { port } = await listenLoopback(server);
      const origin = `http://127.0.0.1:${port}`;
      const authorize = `${origin}/oauth/authorize`;
      const token = `${origin}/oauth/token`;
      let ownerSessionReads = 0;
      const journey: Pick<AuthorizationJourney, "authorizationEndpoint" | "client" | "discoveredTokenAddress" | "signedInOwner"> = {
        authorizationEndpoint: () => authorize,
        client: () => ({ id: "navigation-fixture", redirectUri: `${origin}/callback` }),
        discoveredTokenAddress: () => token,
        signedInOwner: async () => { ownerSessionReads++; return { origin, cookie: "fixture_owner=owner" }; },
      };
      const family = authorizationFamilyFromKit({
        journey: journey as AuthorizationJourney,
        metadataUrl: `${origin}/.well-known/oauth-authorization-server`,
        run: { bases: { as: origin }, multiInstance: false, parameters: { authorizationEntry: { flow }, pages: [] }, secrets: {} },
      });
      const entry = new URL(authorize);
      if (flow === "pushed-authorization-request") entry.searchParams.set("request_uri", "urn:example:par:fixture");
      const page = await family.request(new Request(entry));
      assert.equal(page.status, 302);
      assert.equal(page.headers.get("location"), "/signin");
      const explicit = await family.request(new Request(entry, { headers: { ACCEPT: "application/json" } }));
      assert.equal(explicit.status, 401);
      assert.deepEqual(await explicit.json(), { error: "sign_in_required" });
      assert.equal((await family.request(new Request(`${origin}/oauth/par`, { method: "POST", body: new URLSearchParams({ client_id: "navigation-fixture" }) }))).status, 204);
      assert.equal((await family.request(new Request(token))).status, 204);
      assert.equal((await family.request(new Request(authorize, { method: "POST" }))).status, 204);
      assert.deepEqual(wire.map(({ method, path }) => [method, path]), [
        ["GET", "/oauth/authorize"], ["GET", "/oauth/authorize"], ["POST", "/oauth/par"],
        ["GET", "/oauth/token"], ["POST", "/oauth/authorize"],
      ]);
      assert.match(wire[0]?.accept ?? "", /(?:^|,)text\/html(?:,|$)/u);
      assert.equal(wire[1]?.accept, "application/json");
      for (const row of wire.slice(2)) assert.doesNotMatch(row.accept, /text\/html/u);
      assert.ok(wire.every(({ cookie }) => cookie === ""));
      assert.equal(ownerSessionReads, 0);
      const full = new URL(authorize);
      full.searchParams.set("prompt", "none");
      await family.request(new Request(full), "signed-out");
      await family.request(new Request(authorize), "owner");
      await family.request(new Request(token), "owner");
      assert.deepEqual(wire.slice(-3).map(({ cookie }) => cookie), ["", "fixture_owner=owner", ""]);
      assert.equal(ownerSessionReads, 1);
    } finally {
      await closeLoopback(server);
    }
  });
}
