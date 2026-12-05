// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { request } from "../src/harness/http.ts";

async function serve(t: { after: (fn: () => Promise<void>) => void }, handler: Parameters<typeof createServer>[1]) {
  const requested: string[] = [];
  const server = createServer((req, res) => {
    requested.push(req.url ?? "");
    handler?.(req, res);
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  t.after(async () => {
    server.closeAllConnections();
    const closed = once(server, "close");
    server.close();
    await closed;
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return { base: `http://127.0.0.1:${address.port}`, requested };
}

test("a raw evidence request reports a redirect instead of crediting the followed document to the original URL", async (t) => {
  const { base, requested } = await serve(t, (req, res) => {
    if (req.url === "/start") {
      res.writeHead(302, { Location: "/final" }).end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" }).end('{"issuer":"https://elsewhere.invalid"}');
  });
  const response = await request(base, "/start");
  assert.equal(response.status, 302);
  assert.equal(response.evidence.response.status, 302);
  assert.equal(response.headers.get("location"), "/final");
  assert.deepEqual(requested, ["/start"]);
});
