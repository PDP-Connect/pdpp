// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: the result-delivery trace ended "No result-delivery trace was captured" when the product's page opened no
// review for one of its two requests, with nothing to say what the page showed.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import { pushedSelectionMembers } from "../src/harness/families/flip-auth-pushed-selection.ts";
import type { PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

it("a result-delivery request whose review did not open says what the page showed", async () => {
  const server = createServer((incoming, outgoing) => {
    incoming.resume();
    incoming.on("end", () => outgoing.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ request_uri: "urn:req:1", expires_in: 60 })));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const base = runFor(origin);
    const run: KitRun = {
      ...base,
      bases: { ...base.bases, app: origin },
      parameters: {
        ...base.parameters,
        authorizationEntry: { flow: "pushed-authorization-request" } as never,
        addresses: { ...base.parameters.addresses, consentEntry: "{app}/consent?request_uri={requestUri}" },
        routes: {
          ...base.parameters.routes,
          pushedRequest: { method: "POST", url: "{app}/par", as: "none", body: { redirect_uri: "{redirectUri}", state: "{state}", authorization_details: "{authorizationDetails}" } },
          tokenExchange: { method: "POST", url: "{app}/token", as: "none", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "code={code}&code_verifier={codeVerifier}" },
        },
      },
    };
    const owner = {
      client: () => ({ id: "c1", redirectUri: "http://127.0.0.1:9/callback" }),
      authorizationEndpoint: () => `${origin}/authorize`,
      ownerSession: async () => ({ cookie: "k=v", origin }),
      openReview: async () => ({ outcome: { kind: "stuck", reason: "no review", url: `${origin}/consent?x`, captures: [], finalOrigin: origin, ran: [] }, arrivedBefore: 0 }),
      lastArrival: () => undefined,
      shownRefusal: async () => undefined,
      pageWords: async () => "Something went wrong",
    } as unknown as PushedOwner;
    const members = pushedSelectionMembers({ run, owner: async () => owner, sourceId: async () => "src", selectionSource: async () => ({ instanceId: "inst" }) as never });
    const fixture = await members?.selectionFixture();
    await assert.rejects(async () => fixture?.resultDelivery?.(), /first request of the result-delivery trace.*the page says: "Something went wrong"/u);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
