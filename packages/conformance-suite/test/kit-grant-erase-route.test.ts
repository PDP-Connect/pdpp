// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";

import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { kitEndGrant } from "../src/harness/seed/grant-end.ts";
import { parametersFor } from "./fixtures/kit-stand-in.ts";

const grantEnd = { method: "POST", url: "{as}/end", as: "owner", body: { grant_id: "{grantId}" } } as const;
const grantErase = {
  method: "POST", url: "{as}/erase", as: "owner",
  body: { grant_id: "{grantId}", timing: "{timing}", advance: "{advance}" },
} as const;

function kit(origin: string, routes: NonNullable<KitRun["parameters"]["routes"]>): KitRun {
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the kit names a secret with this literal placeholder; it is not a template.
    parameters: { ...parametersFor(), identities: { owner: { credential: "${FIXTURE_OWNER}" } }, routes },
    secrets: { FIXTURE_OWNER: "synthetic-owner" },
  };
}

test("keep and immediate deletion select different owner routes", async (t) => {
  const seen: unknown[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      seen.push({ path: request.url, authority: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      response.writeHead(204).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise<void>((resolve) => server.close(() => resolve())); });
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const end = kitEndGrant(kit(origin, { grantEnd, grantErase }));
  assert.ok(end);
  await end("fixture-grant", "keep");
  await end("fixture-grant", "delete");
  assert.deepEqual(seen, [
    { path: "/end", authority: "Bearer synthetic-owner", body: { grant_id: "fixture-grant" } },
    { path: "/erase", authority: "Bearer synthetic-owner", body: { grant_id: "fixture-grant", timing: "now", advance: false } },
  ]);
});

test("a kit without erasure has the named control gap without calling grantEnd", async () => {
  const end = kitEndGrant(kit("http://127.0.0.1:1", { grantEnd }));
  assert.ok(end);
  await assert.rejects(() => end("fixture-grant", "delete"), /parameters\.routes\.grantErase/);
});

test("an owner credential the ending route refuses is replaced once by one the product mints for the seeded source", async (t) => {
  const seen: unknown[] = [];
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      seen.push({ path: request.url, authority: request.headers.authorization, body });
      if (request.url === "/mint") {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ access_token: "minted-owner" }));
        return;
      }
      response.writeHead(request.headers.authorization === "Bearer minted-owner" ? 204 : 401).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise<void>((resolve) => server.close(() => resolve())); });
  const origin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const ownerTokenMint = {
    method: "POST", url: "{as}/mint", as: "owner",
    body: { source_id: "{sourceAlias}", instance_id: "{instance}" }, returns: { token: "$.access_token" },
  } as const;
  const end = kitEndGrant(kit(origin, { grantEnd, ownerTokenMint }), async () => ({ sourceAlias: "product-source", instance: "conn_first" }));
  assert.ok(end);
  await end("fixture-grant", "keep");
  assert.deepEqual(seen, [
    { path: "/end", authority: "Bearer synthetic-owner", body: { grant_id: "fixture-grant" } },
    { path: "/mint", authority: "Bearer synthetic-owner", body: { source_id: "product-source", instance_id: "conn_first" } },
    { path: "/end", authority: "Bearer minted-owner", body: { grant_id: "fixture-grant" } },
  ]);
  const unminted = kitEndGrant(kit(origin, { grantEnd }));
  await assert.rejects(() => (unminted as NonNullable<typeof unminted>)("fixture-grant", "keep"), /401/);
});
