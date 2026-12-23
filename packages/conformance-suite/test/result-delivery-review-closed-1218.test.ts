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

const pushed: string[] = [];

async function trace(refused: boolean, decision: "matched" | "wrong-state" | "missing" | "live-review" = "matched"): Promise<string> {
  const posted: string[] = [];
  let denies = 0;
  let notices = 0;
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk: Buffer) => (body += chunk.toString()));
    incoming.on("end", () => {
      if (incoming.url === "/par") {
        posted.push(body);
        pushed.push(body);
      }
      if (incoming.url?.startsWith("/review/")) {
        outgoing.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "access_denied", error_description: "not eligible" }));
        return;
      }
      outgoing.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ request_uri: "urn:req:1", expires_in: 60 }));
    });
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
        addresses: { ...base.parameters.addresses, consentEntry: "{app}/consent?request_uri={requestUri}", reviewEntry: "{app}/consent/{sessionId}" },
        routes: {
          ...base.parameters.routes,
          reviewRead: { method: "GET", url: "{app}/review/{sessionId}", as: "none" },
          pushedRequest: { method: "POST", url: "{app}/par", as: "none", body: { redirect_uri: "{redirectUri}", state: "{state}", authorization_details: "{authorizationDetails}" } },
          tokenExchange: { method: "POST", url: "{app}/token", as: "none", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "code={code}&code_verifier={codeVerifier}" },
        },
      },
    };
    const decideOpenReview: PushedOwner["decideOpenReview"] = async (action, opened) => {
      denies++;
      assert.equal(action, "deny");
      assert.equal(opened.outcome.kind, "stuck");
      const sent = JSON.parse(posted.at(-1) ?? "{}") as { state?: unknown };
      assert.ok(typeof sent.state === "string" && sent.state.length > 0);
      const arrival = new URLSearchParams({
        error: "access_denied",
        state: decision === "wrong-state" ? "different-request" : sent.state,
      });
      return {
        outcome: { kind: "returned", captures: [], finalOrigin: "http://127.0.0.1:9", ran: [] },
        arrival, arrivalUrl: `http://127.0.0.1:9/callback?${arrival}`,
      };
    };
    const owner = {
      ...(decision !== "missing" && { decideOpenReview }),
      client: () => ({ id: "c1", redirectUri: "http://127.0.0.1:9/callback" }),
      authorizationEndpoint: () => `${origin}/authorize`,
      ownerSession: async () => ({ cookie: "k=v", origin }),
      openReview: async () => ({
        outcome: {
          ...(decision === "live-review"
            ? { kind: "awaiting-decision", ran: [{ task: "show" }] }
            : { kind: "stuck", reason: "no review", ran: [] }),
          url: `${origin}/consent/sess-1`, captures: [], finalOrigin: origin,
        }, arrivedBefore: 0,
      }),
      lastArrival: () => undefined,
      shownRefusal: async () => {
        notices++;
        return decision === "live-review" ? { via: "owner-page" } : refused ? { error: "access_denied" } : undefined;
      },
      pageWords: async () => "Something went wrong",
    } as unknown as PushedOwner;
    const members = pushedSelectionMembers({ run, owner: async () => owner, sourceId: async () => "src", selectionSource: async () => ({ instanceId: "inst" }) as never });
    const fixture = await members?.selectionFixture();
    if (decision === "live-review") {
      const submitted = await fixture?.submit([{ type: "https://pdpp.dev/data-access" }]);
      assert.equal(typeof submitted?.choose, "function", "the witnessed review is still available for a decision");
      assert.equal(notices, 0, "do not consult a generic notice over the live review");
      assert.equal(denies, 0);
      return "";
    }
    const detail = (await fixture?.resultDelivery?.().then(() => "", (error: Error) => error.message)) ?? "";
    assert.equal(denies, refused && decision !== "missing" ? 1 : 0);
    return detail;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

it("a result-delivery request whose review did not open says what the page showed", async () => {
  assert.match(await trace(false), /first request of the result-delivery trace.*the review route says nothing; page observation: page text \(20 characters\)/u);
});

it("a refused review names the protected 400 separately from the matched client callback", async () => {
  const detail = await trace(true);
  assert.match(detail, /registered callback.*HTTP 302 access_denied; the review route says HTTP 400 /u);
  assert.match(detail, /page observation: Refusal shown on the owner's page \(code access_denied\)/u);
});

it("a missing deny member keeps the real review diagnostic without inventing a refusal", async () => {
  const detail = await trace(true, "missing");
  assert.match(detail, /push answered HTTP 201.*the review route says HTTP 400 /u);
  assert.doesNotMatch(detail, /registered callback|not a function/u);
});

it("another request's callback cannot replace the protected review diagnostic", async () => {
  const detail = await trace(true, "wrong-state");
  assert.match(detail, /push answered HTTP 201.*the review route says HTTP 400 /u);
  assert.doesNotMatch(detail, /registered callback/u);
});

it("a live show task is not suppressed by a generic code-less notice", async () => {
  await trace(false, "live-review");
});

it("the selection requests name the selection fixture source, not the cast source", async () => {
  pushed.length = 0;
  await trace(false);
  assert.ok(pushed.length > 0);
  assert.ok(pushed.every((body) => body.includes(encodeURIComponent("pdpp-conformance.invalid/source/selection")) || body.includes("pdpp-conformance.invalid/source/selection")));
  assert.ok(pushed.every((body) => !body.includes('"id":"src"') && !body.includes("%22src%22")));
});
