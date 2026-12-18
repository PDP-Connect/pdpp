// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The names a product retains after a stream's declaration is withdrawn. Core's owner roster lists the streams that hold
// records, so a product that keeps a withdrawn stream's records still lists it there; a kit that maps `returns.streams` gives
// the names the product says its declaration retains, and the case reads the withdrawn stream's effect through Core itself.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { declarationControlsFromRoutes, type SentDeclaration } from "../src/harness/families/resources-from-routes.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";

async function product() {
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      const send = (value: unknown) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (request.url?.startsWith("/v1/streams")) return send({ object: "list", data: [{ name: "notes" }, { name: "other" }] });
      return send({ streams: ["other"] });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const declaration: SentDeclaration<Record<string, unknown> & { readonly name: string }> = {
  source: { id: "s", name: "S", version: "1" },
  streams: [
    { name: "notes", properties: { id: { type: "string" } }, required: ["id"], primaryKey: ["id"] },
    { name: "other", properties: { id: { type: "string" } }, required: ["id"], primaryKey: ["id"] },
  ],
};

function controls(origin: string, mapped: boolean) {
  const route = (url: string, returns?: Record<string, string>) => ({ method: "POST", url, as: "owner" as const, body: "{declaration}", ...(returns && { returns }) });
  const run = {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    parameters: { identities: { owner: { credential: "${OWNER}" } }, routes: { declarationSubmit: route("{as}/declare", mapped ? { streams: "$.streams" } : undefined), declarationWithdraw: route("{as}/withdraw", mapped ? { streams: "$.streams" } : undefined) } },
    secrets: { OWNER: "owner-credential" },
  } as unknown as KitRun;
  return declarationControlsFromRoutes({ declaration, ownerReadScope: {}, ownerToken: () => Promise.resolve("owner-credential"), primary: "notes", queryBase: `${origin}/v1`, run, sourceAlias: "s" });
}

test("a kit that maps the retained names gets the product's own list, not the roster of streams that hold records", async () => {
  const live = await product();
  try {
    assert.deepEqual(await controls(live.origin, true).withdrawStream?.("notes", true), ["other"]);
  } finally {
    await live.close();
  }
});

test("broken twin: a kit that maps nothing keeps the roster Core serves", async () => {
  const live = await product();
  try {
    assert.deepEqual(await controls(live.origin, false).withdrawStream?.("notes", true), ["notes", "other"]);
  } finally {
    await live.close();
  }
});
