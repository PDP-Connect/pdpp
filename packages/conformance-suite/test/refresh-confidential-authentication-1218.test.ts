// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A refresh of a grant the confidential client holds carries that client's own authentication; a public client's refresh
// carries none.
// Protected risk: the suite refreshing a confidential grant unauthenticated, so the product's invalid_client answer reads
// as "no rotated credential" and the superseded-refresh case never runs.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { clientRefresh } from "../src/harness/families/flip-life-members.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

describe("clientRefresh", () => {
  it("sends the given Authorization header, and none when none is given", async () => {
    const seen: (string | undefined)[] = [];
    const server = createServer((incoming, outgoing) => {
      incoming.resume();
      incoming.on("end", () => {
        outgoing.setHeader("content-type", "application/json");
        if (incoming.url === "/.well-known/oauth-authorization-server") {
          const issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
          outgoing.end(JSON.stringify({ issuer, token_endpoint: `${issuer}/token` }));
          return;
        }
        seen.push(incoming.headers.authorization);
        outgoing.end("{}");
      });
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const run = runFor(base);
      const metadataUrl = `${base}/.well-known/oauth-authorization-server`;
      await clientRefresh(run, metadataUrl, "r1", "confidential_probe", () => ({ headers: { authorization: "Basic abc" } }));
      await clientRefresh(run, metadataUrl, "r2", "public_client");
      assert.deepEqual(seen, ["Basic abc", undefined]);
    } finally {
      server.close();
    }
  });
});
