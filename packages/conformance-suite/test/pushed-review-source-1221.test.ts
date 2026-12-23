// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A pushed request names its source by the source's URI (Core: request source.id is the absolute-URI authorization
// identity, not a connector key), while the kit's alias for that source may be the product's own key. The review the
// owner is shown may name the source either way; it must name this source.
// Protected risk: a correct product whose review shows the request's URI judged a review mismatch (after the wire fix), or a
// review of another source accepted as the review of this one.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { type PushedOwner, stageByPush } from "../src/harness/families/flip-auth-pushed-approval.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { parametersFor, runFor, SOURCE } from "./fixtures/kit-stand-in.ts";

const KEY = "conformance-notes";

async function product(shown: string) {
  const pushes: string[] = [];
  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      const url = new URL(incoming.url ?? "/", "http://x");
      const json = (status: number, value: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (url.pathname === "/par") {
        pushes.push(Buffer.concat(chunks).toString("utf8"));
        return json(201, { request_uri: "urn:req:1", expires_in: 60 });
      }
      if (url.pathname === "/api/review") return json(200, { source: shown, streams: [{ name: "notes", fields: ["id"] }] });
      return json(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = runFor(origin);
  const parameters = parametersFor();
  const run = {
    ...base,
    bases: { ...base.bases, app: origin, as: origin, rs: origin },
    parameters: {
      ...parameters,
      authorizationEntry: { flow: "pushed-authorization-request", pkce: true },
      addresses: { ...parameters.addresses, consentEntry: "{app}/consent?request_uri={requestUri}", reviewEntry: "{app}/review/{sessionId}" },
      sourceAliases: { [SOURCE]: KEY },
      routes: {
        ...parameters.routes,
        pushedRequest: { method: "POST", url: "{app}/par", as: "none", body: { client_id: "{clientId}", authorization_details: "{authorizationDetails}" } },
        reviewRead: { method: "GET", url: "{as}/api/review?session={sessionId}", as: "owner", returns: { streams: "$.streams", source: "$.source" } },
        tokenExchange: { method: "POST", url: "{as}/api/token", as: "none", body: { code: "{code}" } },
      },
    },
  } as unknown as KitRun;
  const owner = {
    client: () => ({ id: "c1", redirectUri: "http://127.0.0.1:9/cb" }),
    authorizationEndpoint: () => `${origin}/authorize`,
    ownerSession: async () => ({ cookie: "session=ok", origin }),
    openReview: async () => ({ outcome: { kind: "awaiting-decision", url: `${origin}/review/s1` }, arrivedBefore: 0 }),
  } as unknown as PushedOwner;
  const close = () => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return { run, owner, pushes, close };
}

const SELECTION = [{ name: "notes", fields: ["id"], instanceIds: [] as string[] }];

describe("the source a pushed request's review shows", () => {
  for (const [name, shown] of [
    ["the source's URI the request named", SOURCE],
    ["the product's own key the kit binds to that URI", KEY],
  ] as const) {
    it(`accepts a review that shows ${name}, and pushes the URI`, async () => {
      const p = await product(shown);
      try {
        await stageByPush(SELECTION, { run: p.run, owner: p.owner, sourceId: SOURCE });
        const pushed = JSON.parse(p.pushes[0] ?? "{}") as { authorization_details: { source: { id: string } }[] };
        assert.equal(pushed.authorization_details[0]?.source.id, SOURCE);
      } finally {
        await p.close();
      }
    });
  }

  it("judges a review that shows another source a mismatch", async () => {
    const p = await product("https://other.invalid/source");
    try {
      await assert.rejects(
        stageByPush(SELECTION, { run: p.run, owner: p.owner, sourceId: SOURCE }),
        (error: unknown) => error instanceof ProductAnswer && error.member === "reviewMismatch"
      );
    } finally {
      await p.close();
    }
  });
});
