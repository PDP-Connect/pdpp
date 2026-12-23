// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product that scopes the owner's credential per source answers 404 for a grant of another source. The owner's review
// of that grant is then asked under the credential minted for each source the kit names, until one is not refused so.
// Protected risk: a review the owner could open stays unread because the first credential belongs to another source.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { ownerEndingsFromKit } from "../src/harness/seed/owner-ending-routes.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

async function product(grantSource: string) {
  const seen: string[] = [];
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk) => {
      body += chunk;
    });
    incoming.on("end", () => {
      const authorization = incoming.headers.authorization ?? "";
      seen.push(`${incoming.method} ${incoming.url} ${authorization}`);
      const reply = (status: number, json: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
      if (incoming.url === "/owner/token") {
        const source = (JSON.parse(body || "{}") as { source_id?: string }).source_id;
        return reply(200, { access_token: `token-for-${source}` });
      }
      return authorization === `Bearer token-for-${grantSource}` ? reply(200, { grants: [{ grant_id: "grt_1" }] }) : reply(404, { error: "not_found" });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = runFor(origin);
  const run: KitRun = {
    ...base,
    parameters: {
      ...base.parameters,
      sourceAliases: { "suite-a": "alias-a", "suite-b": "alias-b" },
      routes: {
        ...base.parameters.routes,
        ownerOffer: { method: "GET", url: "{as}/grants/{grantId}/affected", as: "owner" },
        grantsEnd: { method: "POST", url: "{as}/grants/end", as: "owner" },
        ownerTokenMint: { method: "POST", url: "{as}/owner/token", as: "owner", body: { source_id: "{sourceAlias}" }, returns: { token: "$.access_token" } },
        instanceRegister: { method: "POST", url: "{as}/instances", as: "owner", body: { source_id: "{sourceAlias}" } },
      },
    },
  };
  return { run, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("the owner's review of a grant of a source the first credential does not cover", () => {
  it("asks under each named source's credential until one is not refused with 404", async () => {
    const p = await product("alias-b");
    try {
      const reply = await ownerEndingsFromKit(p.run).interactive?.review?.({ grantId: "grt_1" });
      assert.equal(reply?.status, 200);
      assert.ok(p.seen.at(-1)?.endsWith("Bearer token-for-alias-b"));
    } finally {
      await p.close();
    }
  });

  it("answers the first refusal when no named source's credential reads the grant", async () => {
    const p = await product("alias-other");
    try {
      const reply = await ownerEndingsFromKit(p.run).interactive?.review?.({ grantId: "grt_1" });
      assert.equal(reply?.status, 404);
    } finally {
      await p.close();
    }
  });
});

describe("a decommission of the whole server, listed per source", () => {
  it("keeps the other grants of every source, so only the case's own choices can be missing", async () => {
    const grants: Record<string, Record<string, unknown>[]> = {
      "alias-a": [{ grant_id: "own", client_id: "c1" }, { grant_id: "other-a", client_id: "c2" }],
      "alias-b": [{ grant_id: "other-b", client_id: "c3" }, { grant_id: "ended-b", client_id: "c3", disposition: "keep" }],
    };
    let confirmed: unknown;
    const server = createServer((incoming, outgoing) => {
      let body = "";
      incoming.on("data", (chunk) => {
        body += chunk;
      });
      incoming.on("end", () => {
        const reply = (status: number, json: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
        if (incoming.url === "/owner/token") {
          const source = (JSON.parse(body || "{}") as { source_id: string }).source_id;
          return grants[source] ? reply(200, { access_token: `token-for-${source}` }) : reply(404, { error: "not_found" });
        }
        if (incoming.url === "/confirm") {
          confirmed = JSON.parse(body);
          return reply(200, {});
        }
        const held = Object.keys(grants).find((source) => incoming.headers.authorization === `Bearer token-for-${source}`);
        return held ? reply(200, { grants: grants[held] }) : reply(401, { error: "unauthorized" });
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const base = runFor(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      const run = {
        ...base,
        parameters: {
          ...base.parameters,
          sourceAliases: { "suite-a": "alias-a", "suite-b": "alias-b", "suite-c": "alias-unknown" },
          ownerEndings: { interfaces: [{ id: "confirm", kind: "programmatic", route: "POST /confirm", source: "s", use: "decommission" }] },
          routes: {
            ...base.parameters.routes,
            ownerDecommission: { method: "GET", url: "{as}/decommission", as: "owner" },
            decommissionConfirm: { method: "POST", url: "{as}/confirm", as: "owner", body: { dispositions: "{dispositions}" } },
            ownerTokenMint: { method: "POST", url: "{as}/owner/token", as: "owner", body: { source_id: "{sourceAlias}" }, returns: { token: "$.access_token" } },
            instanceRegister: { method: "POST", url: "{as}/instances", as: "owner", body: { source_id: "{sourceAlias}" } },
          },
        },
      } as unknown as KitRun;
      const surface = ownerEndingsFromKit(run).driven?.("decommission");
      await surface?.submit({ clientId: "c1" }, { own: "keep" });
      assert.deepEqual(confirmed, { dispositions: { "other-a": "keep", "other-b": "keep", own: "keep" } });
      await surface?.submit({ clientId: "c1" }, {});
      assert.deepEqual(confirmed, { dispositions: { "other-a": "keep", "other-b": "keep" } });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
