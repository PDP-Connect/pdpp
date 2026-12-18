// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that publishes no introspection endpoint the suite can authenticate to still answers what it says of a token
// through the kit's `introspect` route; the target offers that answer as Core Section 8's local equivalent.
// Protected risk: AS-3 and AS-8 stop "not run" on a product whose kit declares the route, or the answer comes back with no
// exchange to cite.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

async function server() {
  const http = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk) => (body += chunk));
    incoming.on("end", () => {
      const json = (status: number, value: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (incoming.url === "/introspect") return json(200, { active: true, token: new URLSearchParams(body).get("token") });
      return json(404, {});
    });
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${(http.address() as AddressInfo).port}`, close: () => new Promise<void>((resolve) => http.close(() => resolve())) };
}

function adapterFor(origin: string, introspect: boolean) {
  const base = runFor(origin);
  const { introspect: _drop, ...others } = base.parameters.routes ?? {};
  const kit = {
    ...base,
    parameters: {
      ...base.parameters,
      routes: {
        ...others,
        ...(introspect && { introspect: { method: "POST", url: "{as}/introspect", as: "owner", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "token={token}" } }),
      },
    },
  };
  const adapter = new HttpTargetAdapter({
    targetId: "stand-in",
    targetVersion: "0",
    baseUrl: origin,
    queryBase: "/v1",
    roles: ["authorization-server"],
    capabilities: { separatedDeployment: false, ownerTokens: true, selfExport: false, incrementalSync: true, views: false, singleUseGrants: false, refreshTokens: false, blobs: false },
    streams: [],
    kit: kit as never,
  });
  (adapter as unknown as { seedOnce: () => Promise<unknown> }).seedOnce = async () => ({
    fixture: { sourceId: "https://fixture.invalid/source", cast: { instances: { first: "inst" } } },
  });
  return adapter;
}

describe("the co-located introspection the kit's route gives", () => {
  it("answers what the product says of a token, with the exchange to cite", async () => {
    const product = await server();
    try {
      const answer = await adapterFor(product.origin, true).coLocatedIntrospect("some-token");
      assert.equal(answer?.status, 200);
      assert.deepEqual(answer?.json, { active: true, token: "some-token" });
      assert.ok(answer?.evidence, "the exchange is cited");
    } finally {
      await product.close();
    }
  });

  it("broken twin: a kit with no introspect route offers none, so the case keeps its reason", async () => {
    const product = await server();
    try {
      assert.equal(await adapterFor(product.origin, false).coLocatedIntrospect("some-token"), null);
    } finally {
      await product.close();
    }
  });
});
