// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A pushed authorization request the product refuses is the product's answer to the details the case sent.
// Protected risk: the refusal read as a failed arrangement, so the processing-permission probe never sees the refusal it
// measures and the case stops as "accepted pushed authorization request".

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { ordinaryAuthorizationFromFamily } from "../src/harness/families/flip-life-recovery.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";

it("returns the refused pushed request's status and body", async () => {
  let origin = "";
  const server = createServer((incoming, outgoing) => {
    incoming.resume();
    incoming.on("end", () => {
      outgoing.setHeader("content-type", "application/json");
      if (incoming.url === "/meta") {
        outgoing.end(JSON.stringify({ authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, pushed_authorization_request_endpoint: `${origin}/par` }));
      } else {
        outgoing.statusCode = 400;
        outgoing.end(JSON.stringify({ error: "invalid_authorization_details" }));
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const family = {
      kind: "tokens",
      limits: [],
      authorizationEntry: "pushed",
      client: { id: "c", redirectUri: "http://127.0.0.1:1/callback", authentication: "public" },
      metadataUrl: `${origin}/meta`,
      ordinaryDetail: { type: "d" },
    } as unknown as TokenLifecycleFamily;
    const reply = await ordinaryAuthorizationFromFamily(family).authorizeDetails?.([{ type: "d" }]);
    assert.equal(reply?.status, 400);
    assert.deepEqual(reply?.body, { error: "invalid_authorization_details" });
  } finally {
    server.close();
  }
});
