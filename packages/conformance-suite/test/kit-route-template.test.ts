// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The route templates a product's kit supplies are filled and sent by the suite. A credential is named by reference
// and sent only for the actor the route names; the owner's browser session goes to its own origin and no other; a route
// that needs an actor the run has no credential for is a stop, never a send without a credential.
//
// Protected risk: a template that leaked a credential into another origin, or sent a request without the credential
// its route names and then judged the product on the refusal.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { callRoute, expandAddress, expandTemplate } from "../src/harness/kit/route-template.ts";

const SECRETS = { OWNER_TOKEN: "owner-secret", OPERATOR_TOKEN: "operator-secret" };

describe("route template filling", () => {
  it("fills a request parameter the case supplies under request, and drops one it does not", () => {
    const body = { client_display: "{request.client_display?}", state: "{state}" };
    assert.deepEqual(expandTemplate(body, { state: "s", request: { client_display: { name: "Inline client" } } }, {}), { client_display: { name: "Inline client" }, state: "s" });
    assert.deepEqual(expandTemplate(body, { state: "s" }, {}), { state: "s" });
  });

  it("keeps the type of a whole-value placeholder and fills secrets inside strings", () => {
    const filled = expandTemplate(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      { list: "{streams}", header: "Bearer ${OWNER_TOKEN}", text: "a {client.name} b" },
      { streams: [{ name: "n" }], client: { name: "app" } },
      SECRETS
    );
    assert.deepEqual(filled, { list: [{ name: "n" }], header: "Bearer owner-secret", text: "a app b" });
  });

  it("drops a member whose optional value the suite does not have", () => {
    const filled = expandTemplate({ keep: "{a?}", gone: "{b?}" }, { a: 1 }, {});
    assert.deepEqual(filled, { keep: 1 });
  });

  it("stops, naming the kit, on a value the suite does not supply and on a credential the run does not hold", () => {
    const names = (error: unknown) => error instanceof CaseStop && /control:kit\.template/u.test(JSON.stringify(error.outcome));
    assert.throws(() => expandTemplate("{missing}", {}, {}), names);
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    assert.throws(() => expandTemplate("${NOPE}", {}, {}), names);
  });

  it("allows an optional value only as a whole value, and says which members it left out", () => {
    const dropped: string[] = [];
    assert.deepEqual(expandTemplate({ a: "{x?}", nested: { b: "{y?}" }, kept: "{z?}" }, { z: 1 }, {}, dropped), { nested: {}, kept: 1 });
    assert.deepEqual(dropped, ["$.a", "$.nested.b"]);
    assert.throws(
      () => expandTemplate({ a: "id-{x?}" }, { x: "1" }, {}),
      (error: unknown) => error instanceof CaseStop && /whole value/u.test(JSON.stringify(error.outcome))
    );
    assert.throws(() => expandAddress("{rs}/a/{x?}", { rs: "http://h", x: "1" }, {}), (error: unknown) => error instanceof CaseStop);
  });

  it("does not let a repeat name shadow a value the suite supplies", () => {
    const refused = (error: unknown) => error instanceof CaseStop && /not a free name/u.test(JSON.stringify(error.outcome));
    const values = { records: [{ id: "a" }], as: "http://h", rows: [{ id: "b" }] };
    assert.throws(() => expandTemplate({ $each: "rows", as: "records", body: "{records.id}" }, values, {}), refused);
    assert.throws(() => expandTemplate({ $each: "rows", as: "as", body: "x" }, values, {}), refused);
    assert.throws(() => expandTemplate({ $each: "rows", as: "a.b", body: "x" }, values, {}), refused);
  });

  it("lets a repeat bind the name of the one item the suite already has in scope, as ingestDelete supplies its record", () => {
    const record = { key: "a" };
    assert.deepEqual(expandTemplate({ $each: "records", as: "record", body: { key: "{record.key}" } }, { record, records: [record] }, {}), [{ key: "a" }]);
    const other = { key: "z" };
    assert.throws(
      () => expandTemplate({ $each: "records", as: "record", body: "x" }, { record: other, records: [record] }, {}),
      (error: unknown) => error instanceof CaseStop && /not a free name/u.test(JSON.stringify(error.outcome))
    );
  });

  it("fills a credential once and never reads the filled text as a placeholder, and encodes it in an address", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    assert.equal(expandTemplate("t=${S}", { as: "http://real" }, { S: "{as}" }), "t={as}");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
    assert.equal(expandAddress("{rs}/x?t=${S}", { rs: "http://h", as: "http://real" }, { S: "a&b={as}" }), "http://h/x?t=a%26b%3D%7Bas%7D");
  });

  it("repeats a body per item, as a list and as newline-delimited JSON", () => {
    const values = { rows: [{ id: "a" }, { id: "b" }] };
    assert.deepEqual(expandTemplate({ $each: "rows", as: "row", body: { key: "{row.id}" } }, values, {}), [
      { key: "a" },
      { key: "b" },
    ]);
    assert.equal(
      expandTemplate({ $lines: "rows", as: "row", body: { key: "{row.id}" } }, values, {}),
      '{"key":"a"}\n{"key":"b"}\n'
    );
  });

  it("percent-encodes case values in an address but not the product's own base addresses", () => {
    const address = expandAddress("{rs}/v1/{stream}?c={source}", { rs: "http://x:1", stream: "a b", source: "https://s/p?q" }, {});
    assert.equal(address, "http://x:1/v1/a%20b?c=https%3A%2F%2Fs%2Fp%3Fq");
  });
});

interface Seen {
  readonly cookie: string | undefined;
  readonly authorization: string | undefined;
  readonly body: string;
}

async function listening() {
  const seen: Seen[] = [];
  const server = createServer((request: IncomingMessage, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      seen.push({
        cookie: request.headers.cookie,
        authorization: request.headers.authorization,
        body: Buffer.concat(chunks).toString("utf8"),
      });
      response.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ client_id: "c-1" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

describe("sending a templated route", () => {
  it("sends the named actor's credential, the session to its own origin, and reads what the route returns", async () => {
    const product = await listening();
    const other = await listening();
    try {
      const route = {
        method: "POST",
        url: `${product.origin}/register`,
        as: "owner" as const,
        body: { name: "{client.name}" },
        returns: { clientId: "$.client_id" },
      };
      const context = {
        credentials: { owner: "owner-secret" },
        origins: new Set([product.origin]),
        secrets: SECRETS,
        session: { cookie: "s=1", origin: product.origin },
      };
      const sent = await callRoute(route, { client: { name: "app" } }, context);
      assert.equal(sent.reply.status, 201);
      assert.deepEqual(sent.returned, { clientId: "c-1" });
      assert.deepEqual(product.seen[0], { cookie: "s=1", authorization: "Bearer owner-secret", body: '{"name":"app"}' });

      // An address on an origin the product did not declare gets nothing: no credential, no session, no request.
      await assert.rejects(
        callRoute({ ...route, url: `${other.origin}/register` }, { client: { name: "app" } }, context),
        (error: unknown) => error instanceof CaseStop && /kit\.origin/u.test(JSON.stringify(error.outcome))
      );
      assert.equal(other.seen.length, 0, "the credential and the session never leave the declared origins");
    } finally {
      await product.close();
      await other.close();
    }
  });

  it("stops, and sends nothing, when the run holds no credential for the route's actor", async () => {
    const product = await listening();
    try {
      await assert.rejects(
        callRoute(
          { method: "POST", url: `${product.origin}/x`, as: "operator" },
          {},
          { credentials: { owner: "owner-secret" }, origins: new Set([product.origin]), secrets: SECRETS }
        ),
        (error: unknown) => error instanceof CaseStop
      );
      assert.equal(product.seen.length, 0);
    } finally {
      await product.close();
    }
  });
});

describe("what a kit may put in a route's headers", () => {
  it("sets a content type, and refuses a credential, a cookie, a framing header or a line break", async () => {
    const product = await listening();
    try {
      const context = { credentials: { owner: "owner-secret" }, origins: new Set([product.origin]), secrets: SECRETS };
      const route = (headers: Record<string, string>) => ({ method: "POST", url: `${product.origin}/x`, as: "owner" as const, headers, body: "{}" });
      await callRoute(route({ "content-type": "application/x-ndjson" }), {}, context);
      assert.equal(product.seen.length, 1);
      for (const headers of [
        { authorization: "Bearer other" },
        { Cookie: "a=b" },
        { host: "elsewhere" },
        { "content-length": "1" },
        { "x-note": "a\r\nx-injected: 1" },
        { "bad name": "x" },
      ]) {
        await assert.rejects(
          callRoute(route(headers), {}, context),
          (error: unknown) => error instanceof CaseStop && /kit\.headers/u.test(JSON.stringify(error.outcome)),
          JSON.stringify(headers)
        );
      }
      assert.equal(product.seen.length, 1, "none of the refused routes was sent");
    } finally {
      await product.close();
    }
  });

  it("says in the reply which members were left out of what it sent", async () => {
    const product = await listening();
    try {
      const context = { credentials: {}, origins: new Set([product.origin]), secrets: SECRETS };
      const sent = await callRoute({ method: "POST", url: `${product.origin}/x`, as: "none", body: { a: "{x?}", b: 1 } }, {}, context);
      assert.deepEqual(sent.dropped, ["$.a"]);
    } finally {
      await product.close();
    }
  });
});
