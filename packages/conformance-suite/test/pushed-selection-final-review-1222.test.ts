// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a product that shows its final review after the owner's choice was judged on the page before the choice,
// or the choice was sent to the page twice.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import type { PushedOwner } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { pushedSelectionMembers } from "../src/harness/families/flip-auth-pushed-selection.ts";
import type { OpenedReview } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const REDIRECT = "http://127.0.0.1:9/callback";
const details = [{ type: "https://pdpp.dev/data-access", source: { id: "src" }, streams: [{ name: "items" }, { name: "other" }] }];
const onlyItems = { streams: [{ name: "items" }] };

async function chooseItems(mode: "marked" | "unmarked" | "no-control") {
  const calls: string[] = [];
  let state = "";
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk: Buffer) => (body += chunk.toString()));
    incoming.on("end", () => {
      const answer = (status: number, value: unknown) => outgoing.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
      if (incoming.url === "/par") {
        state = (JSON.parse(body) as { state: string }).state;
        return answer(201, { request_uri: "urn:req:1", expires_in: 60 });
      }
      if (incoming.url?.startsWith("/review/")) {
        calls.push(`read ${incoming.url.slice("/review/".length)}`);
        return answer(200, { reviewDigest: "digest" });
      }
      if (incoming.url === "/decide") {
        calls.push(`route ${body}`);
        return answer(400, { error: "invalid_request" });
      }
      return answer(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const page = (path: string, words: string): OpenedReview => {
    const url = `${origin}/${path}/sess-1`;
    return {
      arrivedBefore: 0,
      outcome: {
        kind: "awaiting-decision", url, finalOrigin: origin,
        ran: [{ address: url, task: "show", commands: [], captured: { requesterLabel: { found: true, text: words } } }],
        captures: [{ url, task: "show", phase: "before", html: "" }, { url, task: "show", phase: "after", html: words }],
      },
    };
  };
  const first = page("consent", "First page");
  const final = page("consent", "Final page");
  const stuck: OpenedReview = {
    arrivedBefore: 0,
    outcome: { kind: "stuck", url: first.outcome.kind === "awaiting-decision" ? first.outcome.url : "", captures: [], finalOrigin: origin, ran: [],
      reason: 'The "narrow" task did not complete its final-review command: The page offers nothing matching css "input".' },
  };
  try {
    const base = runFor(origin);
    const click = (id: string) => ["click", "id", id] as const;
    const run: KitRun = {
      ...base,
      bases: { ...base.bases, app: origin },
      parameters: {
        ...base.parameters,
        pages: [{ task: "narrow", match: "{app}/consent/*", commands: [
          ["each", "decision.dropStreams", "s", [["uncheck", "id", "{s.stream}"]]], click("continue"), ...(mode === "unmarked" ? [] : [["final-review"] as const]), click("allow"),
        ] }] as never,
        authorizationEntry: { flow: "pushed-authorization-request" } as never,
        addresses: { ...base.parameters.addresses, consentEntry: "{app}/consent?request_uri={requestUri}", reviewEntry: "{app}/consent/{sessionId}" },
        routes: {
          ...base.parameters.routes,
          reviewRead: { method: "GET", url: "{app}/review/{sessionId}", as: "none", returns: { reviewDigest: "$.reviewDigest" } },
          reviewDecision: { method: "POST", url: "{app}/decide", as: "none", body: { choices: "{ownerChoices?}" } },
          pushedRequest: { method: "POST", url: "{app}/par", as: "none", body: { state: "{state}" } },
          tokenExchange: { method: "POST", url: "{app}/token", as: "none", body: { code: "{code}" } },
        },
      },
    };
    const owner = {
      client: () => ({ id: "c1", redirectUri: REDIRECT }),
      authorizationEndpoint: () => `${origin}/authorize`,
      ownerSession: async () => ({ cookie: "k=v", origin }),
      openReview: async () => first,
      stageFinalReview: async (opened: OpenedReview, task: string) => {
        assert.equal(opened, first);
        calls.push(`stage ${task}`);
        return mode === "no-control" ? stuck : final;
      },
      decideOpenReview: async (decision: string, opened: OpenedReview, choice?: unknown) => {
        calls.push(`decide ${decision} on ${opened === final ? "final" : "first"}${choice === undefined ? "" : " with choice"}`);
        const arrival = new URLSearchParams({ error: "access_denied", state });
        return { outcome: { kind: "returned", captures: [], finalOrigin: "", ran: [] }, arrival, arrivalUrl: `${REDIRECT}?${arrival}` };
      },
      lastArrival: () => undefined,
      shownRefusal: async () => undefined,
    } as unknown as PushedOwner;
    const members = pushedSelectionMembers({ run, owner: async () => owner, sourceId: async () => "src", selectionSource: async () => ({ instanceId: "inst", declaredFields: () => ["id"] }) as never });
    const submitted = await (await members?.selectionFixture())?.submit(details);
    const chosen = await submitted?.choose?.(onlyItems as never);
    assert.ok(chosen && "review" in chosen);
    const approved = await chosen.review.approve?.();
    return { calls, status: approved?.outcome.status };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

it("reads the final review the choice led to, then approves that page once", async () => {
  const { calls } = await chooseItems("marked");
  assert.deepEqual(calls, ["stage narrow", "read sess-1", "decide approve on final"]);
});

it("plays an unmarked choice with the approval, as before", async () => {
  const { calls } = await chooseItems("unmarked");
  assert.deepEqual(calls, ["read sess-1", "decide narrow on first with choice"]);
});

it("sends a choice the page has no control for to the decision route, and decides nothing on the page", async () => {
  const { calls, status } = await chooseItems("no-control");
  assert.equal(calls.some((call) => call.startsWith("decide ")), false);
  assert.match(calls.at(-1) ?? "", /^route .*"other":null/u);
  assert.equal(status, 400);
});
