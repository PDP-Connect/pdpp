// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner credential the review route needs is for the source the request named. The suite reads the source back
// from the request it pushed, by the reference the product gave.
//
// Protected risk: reading a review with the credential of the default source, so a product that scopes the owner's
// credential answers "not scoped to the requested source" and every case that reads the review ends in an error.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { heldConfidentialClient, holdSignedClient, type KitRouteName, type KitRun } from "../src/harness/kit/kit-config.ts";
import { createSignedClient } from "../src/harness/kit/signed-client.ts";
import { nextRequestOrder, pushedStartUrl, sourceOfPushedRequest } from "../src/harness/journey/pushed-request.ts";
import { parametersFor, runFor, standIn } from "./fixtures/kit-stand-in.ts";

describe("the source a pushed request named", () => {
  it("is known from the reference the product answered, and from the last push when the address carries none", async () => {
    const product = await standIn();
    try {
      const base = runFor(product.origin);
      const parameters = parametersFor();
      const routes = { ...parameters.routes } as Record<string, NonNullable<NonNullable<typeof parameters.routes>[KitRouteName]>>;
      routes.pushedRequest = {
        method: "POST",
        url: "{as}/par",
        as: "none",
        body: { client_id: "{clientId}", redirect_uri: "{redirectUri}", state: "{state}", authorization_details: "{authorizationDetails}" },
        returns: { requestUri: "$.request_uri" },
      };
      const run: KitRun = { ...base, parameters: { ...parameters, authorizationEntry: { flow: "pushed-authorization-request", pkce: true }, routes } };
      const start = await pushedStartUrl({
        run,
        authorizeUrl: `${product.origin}/authorize`,
        authorizationDetails: [{ type: "pdpp", source: { id: "fixture-source" }, streams: [{ name: "notes" }] }],
        clientId: "client",
        codeChallenge: "c",
        redirectUri: "https://client.example.invalid/cb",
        state: "s",
      });
      assert.equal(sourceOfPushedRequest(start), "fixture-source");
      // A redirect to a session page carries no reference: the review is of the request pushed last.
      assert.equal(sourceOfPushedRequest(`${product.origin}/consent/session-1`), "fixture-source");
      assert.equal(sourceOfPushedRequest(`${product.origin}/consent?request_uri=urn:never-pushed`), "fixture-source");
      // A request the client sent directly after that push, naming another source, is the one the next review is of; one sent before it is not.
      const later = { source: "selection-source", order: nextRequestOrder() };
      assert.equal(sourceOfPushedRequest(`${product.origin}/consent/session-2`, later), "selection-source");
      assert.equal(sourceOfPushedRequest(`${product.origin}/consent/session-2`, { source: "selection-source", order: 0 }), "fixture-source");
      // The reference the product gave still decides before either.
      assert.equal(sourceOfPushedRequest(start, later), "fixture-source");
    } finally {
      await product.close();
    }
  });
});

it("a confidential client signs its pushed request, each try anew, and another client's request stays unsigned (RFC 9126)", async () => {
  const bodies: Record<string, unknown>[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (part) => { body += part; });
    request.on("end", () => {
      bodies.push(JSON.parse(body) as Record<string, unknown>);
      const first = bodies.length === 1;
      response.writeHead(first ? 429 : 201, { "content-type": "application/json", ...(first && { "retry-after": "1" }) }).end(JSON.stringify(first ? {} : { request_uri: "urn:r", expires_in: 60 }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const parameters = parametersFor();
    const run: KitRun = {
      ...runFor(origin),
      parameters: { ...parameters, routes: { ...parameters.routes, pushedRequest: { method: "POST", url: "{as}/par", as: "none", body: { client_id: "{clientId}", authorization_details: "{authorizationDetails}" } } } },
    };
    const signed = createSignedClient("https://client.example.invalid/app");
    holdSignedClient(run, { clientId: "https://client.example.invalid/app", authenticate: () => signed.authenticate(origin), misauthenticate: () => signed.misauthenticate(origin) });
    const push = (clientId: string) =>
      pushedStartUrl({ run, authorizeUrl: `${origin}/authorize`, authorizationDetails: [], clientId, codeChallenge: "c", redirectUri: "https://client.example.invalid/cb", state: "s", wait: () => Promise.resolve() });
    await push("https://client.example.invalid/app");
    await push("public-client");
    const proofs = bodies.map((body) => body.client_assertion);
    assert.equal(typeof proofs[0], "string");
    assert.equal(typeof proofs[1], "string");
    assert.notEqual(proofs[0], proofs[1]);
    assert.equal(proofs[2], undefined);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("a second server of the same kit keeps its own signing client", () => {
  // The second server has its own client address, and a proof made for one server is refused by the other.
  const parameters = parametersFor();
  const first: KitRun = { ...runFor("http://127.0.0.1:1"), parameters };
  const second: KitRun = { ...runFor("http://127.0.0.1:2"), parameters };
  const client = (clientId: string) => ({ clientId, authenticate: () => ({ headers: {} }), misauthenticate: () => ({ headers: {} }) });
  holdSignedClient(first, client("https://client.example.invalid/first"));
  holdSignedClient(second, client("https://client.example.invalid/second"));
  assert.equal(heldConfidentialClient(first)?.clientId, "https://client.example.invalid/first");
  assert.equal(heldConfidentialClient(second)?.clientId, "https://client.example.invalid/second");
});
