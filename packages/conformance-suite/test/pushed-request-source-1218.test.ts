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
import type { KitRouteName, KitRun } from "../src/harness/kit/kit-config.ts";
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
