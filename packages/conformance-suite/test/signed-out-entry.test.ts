// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client's signed-out entry is pushed and read by the suite from the kit's routes and addresses.
// Protected risk: a product whose signed-out entry repeats the client's callback, state or selected data outside the
// sign-in continuation being credited as qualified, or a kit that leaves out a value of the request being trusted.

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { signedOutEntry } from "../src/harness/journey/signed-out-entry.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { clientEntryExpected, judgeRealClientEntry } from "../src/harness/real-client-entry.ts";

type Mode = "honest" | "leaks-state" | "limits-once";

async function product(mode: Mode): Promise<{ origin: string; pushes: string[]; close: () => Promise<void> }> {
  const pushes: string[] = [];
  let limited = false;
  const server: Server = createServer((incoming, outgoing) => {
    const url = new URL(incoming.url ?? "/", "http://x");
    if (incoming.method === "POST" && url.pathname === "/api/par") {
      let body = "";
      incoming.on("data", (chunk) => {
        body += chunk;
      });
      incoming.on("end", () => {
        pushes.push(body);
        if (mode === "limits-once" && !limited) {
          limited = true;
          outgoing.writeHead(429, { "retry-after": "1" }).end("{}");
          return;
        }
        outgoing.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ request_uri: "urn:ref:1", expires_in: 60 }));
      });
      return;
    }
    if (url.pathname === "/authorize") {
      const next = `/authorize?${url.searchParams}`;
      const target = `/login?next=${encodeURIComponent(next)}${mode === "leaks-state" ? "&hint=synthetic-state-value" : ""}`;
      outgoing.writeHead(302, { location: target }).end();
      return;
    }
    outgoing.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, pushes, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

const run = (origin: string, drop?: string): KitRun => ({
  bases: { app: origin, as: origin },
  multiInstance: false,
  secrets: {},
  parameters: {
    authorizationEntry: { flow: "pushed-authorization-request" },
    addresses: { consentEntry: "{app}/authorize?client_id={clientId}&request_uri={requestUri}", ownerSignIn: "{app}/login" },
    routes: {
      pushedRequest: {
        as: "none",
        method: "POST",
        url: "{app}/api/par",
        body: {
          client_id: "{clientId}",
          redirect_uri: "{redirectUri}",
          ...(drop === "state" ? {} : { state: "{state}" }),
          response_type: "{responseType}",
          requests: [{ source_id: "{authorizationDetails.0.source.id}", code_challenge: "{codeChallenge}", code_challenge_method: "{codeChallengeMethod}", authorization_details: "{authorizationDetails}" }],
        },
      },
    },
  },
});

const clientRequest = (origin: string) => {
  const query = new URLSearchParams({
    client_id: "client-one",
    redirect_uri: "https://client.example/callback",
    state: "synthetic-state-value",
    code_challenge: "challenge-value-0123456789",
    code_challenge_method: "S256",
    response_type: "code",
    authorization_details: JSON.stringify([{ type: "https://pdpp.dev/data-access", source: { id: "source-notes-1" }, streams: [{ name: "notes", fields: ["id"] }] }]),
  });
  return new Request(`${origin}/pdpp/v1/authorize?${query}`);
};

async function verdict(mode: Mode) {
  const p = await product(mode);
  try {
    const entry = signedOutEntry(run(p.origin), fetch, async () => undefined);
    const exchange = await entry.clientEntry(clientRequest(p.origin));
    assert.ok(exchange);
    const captured = await entry.realClientEntry(exchange.response);
    return { verdict: judgeRealClientEntry(await clientEntryExpected(exchange.request, exchange.response), captured), pushes: p.pushes };
  } finally {
    await p.close();
  }
}

describe("a signed-out client entry the suite pushes and reads from the kit's routes", () => {
  it("is qualified when the entry only continues to sign-in, and the push carried the client's own values", async () => {
    const { verdict: result, pushes } = await verdict("honest");
    assert.equal(result, "qualified");
    const sent = JSON.parse(pushes[0] as string);
    assert.equal(sent.requests[0].source_id, "source-notes-1");
    assert.equal(sent.state, "synthetic-state-value");
  });
  it("waits out a rate limit and pushes the same request again", async () => {
    const { verdict: result, pushes } = await verdict("limits-once");
    assert.equal(result, "qualified");
    assert.equal(pushes.length, 2);
    assert.equal(pushes[0], pushes[1]);
  });
  it("broken twin: an entry that repeats the client's state outside the continuation is not qualified", async () => {
    const { verdict: result } = await verdict("leaks-state");
    assert.equal(result, "parameters-exposed");
  });
  it("broken twin: a kit whose push template drops {state} is refused before anything is sent", async () => {
    const p = await product("honest");
    try {
      assert.throws(() => signedOutEntry(run(p.origin, "state"), fetch, async () => undefined), /state/u);
      assert.equal(p.pushes.length, 0);
    } finally {
      await p.close();
    }
  });
});
