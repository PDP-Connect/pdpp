// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { request } from "../src/harness/http.ts";
import { IncompleteExchange } from "../src/harness/incomplete-exchange.ts";

const ACCESS_TOKEN_QUERY = /access_token=%3Credacted%3E/u;
const PAGE_QUERY = /page=%3Credacted%3E/u;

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

test("an exchange cut off after its headers keeps the status and headers it observed", async (t) => {
  const { base } = await serve(t, (_req, res) => {
    res.writeHead(200, { "Content-Length": "100", "X-Observed": "yes" });
    res.write("partial");
    setTimeout(() => res.destroy(), 20);
  });
  await assert.rejects(request(base, "/cut"), (error: unknown) => {
    assert.ok(error instanceof IncompleteExchange);
    assert.equal(error.evidence.response.status, 200);
    assert.equal(error.evidence.response.headers["x-observed"], "<redacted>");
    return true;
  });
});

test("published HTTP evidence redacts credential query values, headers, and body members", async (t) => {
  const { base } = await serve(t, (_req, res) => {
    res.writeHead(403, {
      "Content-Type": "application/json",
      "X-API-Key": "response-key",
      "X-Private-Header": "ordinary-header",
      DPoP: "response-proof",
    });
    res.end(
      JSON.stringify({
        error: { code: "field_not_granted", type: "permission_error" },
        code: "oauth-code",
        private: "ordinary-field",
        access_token: "body-access-token",
        nested: { client_secret: "body-secret", kept: "visible" },
      })
    );
  });
  const response = await request(base, "/check?access_token=query-token&page=2", {
    headers: { "X-API-Key": "request-key", DPoP: "request-proof" },
  });
  const { evidence } = response;
  assert.match(evidence.request.url, ACCESS_TOKEN_QUERY);
  assert.match(evidence.request.url, PAGE_QUERY);
  assert.equal(evidence.request.headers["x-api-key"], "<redacted>");
  assert.equal(evidence.request.headers.dpop, "<redacted>");
  assert.equal(evidence.response.headers["x-api-key"], "<redacted>");
  assert.equal(evidence.response.headers["x-private-header"], "<redacted>");
  assert.equal(evidence.response.headers.dpop, "<redacted>");
  assert.deepEqual(JSON.parse(evidence.response.body as string), {
    error: { code: "field_not_granted", type: "permission_error" },
    code: "<string>",
    access_token: "<string>",
    "<fields>": ["<string>", { client_secret: "<string>", "<fields>": ["<string>"] }],
  });
});

test("single-quoted credential values are absent from every captured report string", async (t) => {
  const secret = "synthetic-secret-7731";
  const { base } = await serve(t, (_req, res) => {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end(`client_secret: '${secret}' and password: '${secret}'`);
  });
  const response = await request(base, "/diagnostic");
  assert.equal(JSON.stringify(response.evidence).includes(secret), false, JSON.stringify(response.evidence));
});

test("arbitrarily named headers cannot publish recognizable credentials or unsafe URLs", async (t) => {
  const { base } = await serve(t, (_req, res) => {
    res.writeHead(200, {
      "X-Response-Hint": "Bearer synthetic-opaque-response",
      "X-Download-Reference":
        "https://name:synthetic-password@example.invalid/path?signature=synthetic-signature#synthetic-fragment",
      "X-Other-Reference": "data:text/plain,synthetic-data",
    });
    res.end("plain");
  });
  const response = await request(base, "/diagnostic", {
    headers: { "X-Request-Hint": "Basic c3ludGhldGljOnBhc3N3b3Jk" },
  });
  const serialized = JSON.stringify(response.evidence);
  assert.ok(!serialized.includes("synthetic-"));
  assert.ok(!serialized.includes("c3ludGhldGljOnBhc3N3b3Jk"));
  assert.equal(response.evidence.response.headers["x-download-reference"], "<redacted>");
  assert.ok(!serialized.includes("example.invalid"));
});

for (const scenario of ["relative body link", "relative Link header", "short body code"] as const) {
  test(`shape-only capture drops ${scenario} but keeps the wire observation`, async (t) => {
    const sentinel = "a7b";
    const fixtures = {
      "relative body link": { data: { blob_ref: { fetch_url: `assets/a7b?sig=${sentinel}` } } },
      "short body code": { error: { code: sentinel }, active: false, expires_in: 13_579 },
      "relative Link header": { active: true },
    };
    const fixture = fixtures[scenario];
    const headers =
      scenario === "relative Link header" ? { link: `</reset/${sentinel}?code=${sentinel}>; rel="next"` } : {};
    t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json(fixture, { headers })));
    const response = await request("https://example.invalid", "/check");
    assert.deepEqual(response.json, fixture);
    const published = JSON.stringify(response.evidence);
    assert.ok(!published.includes(sentinel));
    assert.ok(!published.includes("assets/"));
    assert.ok(!published.includes("13579"));
    if (scenario === "relative Link header") {
      assert.equal(response.headers.get("link"), headers.link);
      assert.equal(response.evidence.response.headers.link, "<redacted>");
    }
  });
}

test("content type is a public media type; parameters and dynamic JSON keys never enter evidence", async (t) => {
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(
      new Response('{"id":"value","fixture-only-key":true}', {
        headers: { "content-type": "application/json; charset=fixture-private" },
      })
    )
  );
  const response = await request("https://example.invalid", "/records");
  assert.equal(response.evidence.response.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(response.evidence.response.body), { id: "<string>", "<fields>": [true] });
});
