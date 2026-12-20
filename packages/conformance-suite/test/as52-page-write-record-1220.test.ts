import assert from "node:assert/strict";
import { test } from "node:test";
import { pageWriteExchange } from "../src/harness/browser/flip-pages-owner-browser.ts";

const callback = "https://app.example/callback?error=access_denied&state=S&iss=https://as.example";

test("a JSON completion answer is kept whole: raw body names the callback it sends the page to", () => {
  const text = JSON.stringify({ redirect_to: callback });
  const { write, exchange } = pageWriteExchange({ method: "POST", url: "https://as.example/complete", body: "{}" }, 200, { "content-type": "application/json" }, text);
  assert.equal(exchange.body, text);
  assert.ok((exchange.body as string).includes(callback));
  assert.deepEqual(write.body, { redirect_to: callback });
});

test("a redirect answer keeps its Location header", () => {
  const { exchange } = pageWriteExchange({ method: "POST", url: "https://as.example/complete" }, 302, { location: callback }, "");
  assert.equal(exchange.status, 302);
  assert.equal(exchange.headers.location, callback);
});

import { createServer } from "node:http";
import { authorizationOriginsOf, withFixtureOrigins } from "../src/harness/authorization-origins.ts";

test("servers union: second-instance origin is listed, unlisted and issuer-mismatched are not", async () => {
  const serve = async (issuerMatches = true) => {
    let origin = "";
    const s = createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(req.url?.startsWith("/.well-known/oauth-protected-resource")
        ? { authorization_servers: [origin] }
        : { issuer: issuerMatches ? origin : "https://other.example", authorization_endpoint: `${origin}/authorize` }));
    });
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    origin = `http://127.0.0.1:${(s.address() as { port: number }).port}`;
    return { origin, close: () => s.close() };
  };
  const first = await serve(); const second = await serve(); const mismatched = await serve(false);
  try {
    const fixtureOrigins = [...await authorizationOriginsOf({ rs: first.origin }), ...await authorizationOriginsOf({ rs: second.origin })];
    const servers = withFixtureOrigins(new Set([first.origin]), fixtureOrigins);
    assert.ok(servers.has(second.origin));
    assert.ok(!servers.has("https://unlisted.example"));
    assert.deepEqual(await authorizationOriginsOf({ rs: mismatched.origin }), []);
  } finally { first.close(); second.close(); mismatched.close(); }
});
