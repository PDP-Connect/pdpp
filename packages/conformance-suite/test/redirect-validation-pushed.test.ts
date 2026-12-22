// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The redirect-validation capture a pushed-request kit gives the AS-52 callback case.
// Protected risk: the case ended "No redirect-validation responses were captured" on a product that takes the push; or the
// registered flow's redirect, or the refusal of the unregistered callback, was written by the suite instead of read.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { pushedSelectionMembers } from "../src/harness/families/flip-auth-pushed-selection.ts";
import type { OpenedReview, OwnerCallbackExpectation } from "../src/harness/journey/authorization-journey.ts";
import type { PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const REGISTERED = "http://127.0.0.1:9/callback";

async function product(acceptsAnyCallback = false) {
  const state = { value: "" };
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk) => {
      body += chunk;
    });
    incoming.on("end", () => {
      const json = (status: number, value: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (incoming.url === "/par") {
        const sent = JSON.parse(body) as { redirect_uri: string; state: string };
        if (sent.redirect_uri !== REGISTERED && !acceptsAnyCallback) return json(400, { error: "invalid_request" });
        state.value = sent.state;
        return json(201, { request_uri: "urn:req:1", expires_in: 60 });
      }
      if (incoming.url === "/token") return json(200, { access_token: "t" });
      return json(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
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
  return { run, state, origin, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

function owner(origin: string, state: { value: string }): PushedOwner {
  const outcome = { kind: "awaiting-decision" as const, url: `${origin}/consent?x`, captures: [], finalOrigin: origin, ran: [{ task: "show" }] };
  const returned: OpenedReview["outcome"] = { kind: "returned", captures: [], finalOrigin: new URL(REGISTERED).origin, ran: [] };
  return {
    client: () => ({ id: "c1", redirectUri: REGISTERED }),
    authorizationEndpoint: () => `${origin}/authorize`,
    ownerSession: async () => ({ cookie: "k=v", origin }),
    openReview: async (_location: string, _picks: unknown, callback?: OwnerCallbackExpectation) =>
      ({ outcome, arrivedBefore: 0, ...(callback && { callback }) }),
    decideOpenReview: async (_decision: string, opened: OpenedReview) => {
      assert.deepEqual(opened.callback, { state: state.value, redirectUri: REGISTERED });
      const receipt = new URL(REGISTERED);
      receipt.searchParams.set("code", "code-1");
      receipt.searchParams.set("state", state.value);
      return { outcome: returned, arrival: receipt.searchParams, arrivalUrl: receipt.href };
    },
    lastArrival: () => undefined,
    shownRefusal: async () => undefined,
  } as unknown as PushedOwner;
}

const members = (p: Awaited<ReturnType<typeof product>>) =>
  pushedSelectionMembers({ run: p.run, owner: (() => { const one = owner(p.origin, p.state); return async () => one; })(), sourceId: async () => "src", selectionSource: async () => ({ instanceId: "inst" }) as never });

describe("the redirect validation of a pushed-request product", () => {
  it("captures the registered redirect and the product's refusal of an unregistered callback", async () => {
    const p = await product();
    try {
      const fixture = await members(p)?.selectionFixture();
      const traces = await fixture?.redirectValidation?.();
      assert.equal(traces?.length, 1);
      const [trace] = traces ?? [];
      assert.equal(trace?.registered.redirectUri, REGISTERED);
      const callback = trace?.registered.responses.find(({ location }) => location !== undefined)?.location;
      assert.ok(callback);
      const receipt = new URL(callback);
      assert.equal(`${receipt.origin}${receipt.pathname}`, REGISTERED);
      assert.equal(receipt.searchParams.get("code"), "code-1");
      assert.equal(receipt.searchParams.getAll("state").length, 1);
      assert.notEqual(trace?.unregistered.redirectUri, REGISTERED);
      assert.deepEqual(trace?.unregistered.responses, [{ status: 400, decodedDecision: true }]);
    } finally {
      await p.close();
    }
  });

  it("captures an accepted push for the unregistered callback as an answer with no decoded refusal (broken twin)", async () => {
    const p = await product(true);
    try {
      const fixture = await members(p)?.selectionFixture();
      const traces = await fixture?.redirectValidation?.();
      assert.equal(traces?.[0]?.unregistered.responses[0]?.status, 201);
      assert.equal(traces?.[0]?.unregistered.responses[0]?.decodedDecision, undefined);
    } finally {
      await p.close();
    }
  });
});

describe("a product that refuses an unregistered callback when the owner opens the request", () => {
  for (const [name, notice, finalOrigin, decided] of [
    ["the page's code and status are the refusal", { code: "invalid_request", status: 400 }, undefined, true],
    ["a refusal with no status is not", { code: "invalid_request" }, undefined, false],
    ["an ineligible owner is not", { code: "access_denied", status: 403 }, undefined, false],
    ["a browser that left the product is not", { code: "invalid_request", status: 400 }, "null", false],
  ] as const) {
    it(name, async () => {
      const p = await product(true);
      try {
        const base = owner(p.origin, p.state);
        const stuck = (at: string) => ({ kind: "stuck" as const, reason: "refused", url: `${p.origin}/consent?x`, captures: [], finalOrigin: at, ran: [] });
        let refusing = false;
        const one = {
          ...base,
          openReview: async (location: string, picks: unknown, callback?: OwnerCallbackExpectation) => {
            refusing = callback?.redirectUri !== REGISTERED;
            return refusing ? { outcome: stuck(p.origin), arrivedBefore: 0 } : base.openReview(location, picks as never, callback);
          },
          decideOpenReview: async (decision: string, opened: OpenedReview) =>
            refusing ? { outcome: stuck(finalOrigin ?? p.origin) } : base.decideOpenReview(decision as never, opened),
          shownRefusal: async () => (refusing ? { via: "owner-page", ...notice } : undefined),
        } as unknown as PushedOwner;
        const fixture = await pushedSelectionMembers({ run: p.run, owner: async () => one, sourceId: async () => "src", selectionSource: async () => ({ instanceId: "inst" }) as never })?.selectionFixture();
        const traces = await fixture?.redirectValidation?.();
        assert.equal(traces?.[0]?.unregistered.responses.some(({ decodedDecision }) => decodedDecision === true), decided);
      } finally {
        await p.close();
      }
    });
  }
});
