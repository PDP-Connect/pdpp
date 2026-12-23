// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client's entry before any owner signs in, in the owner's two connection states, made and read by the suite from
// the kit's routes (adapter contract round 5, section 2: a verdict comes from the suite's own wire).
// Protected risk: a product whose public answer depends on the owner's private eligibility credited as qualified, a
// removed connection left removed, or an entry judged from a kit's report instead of the product's own answers.

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { publicEntryFromKit } from "../src/harness/journey/public-entry.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";
import { OWNER_TOKEN } from "./fixtures/kit-stand-in.ts";

const scenario = SELECTION_RESOLUTION_CASES.find(({ caseId }) => caseId === "AS-52/public-capability-decision-before-owner-entry");
assert.ok(scenario);

type Mode = "honest" | "tells-eligibility";

async function product(mode: Mode) {
  const state = { connected: true, restored: 0, ownerCredentials: [] as (string | undefined)[], pushes: 0 };
  let counter = 0;
  const server: Server = createServer((incoming, outgoing) => {
    const url = new URL(incoming.url ?? "/", "http://x");
    const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
      outgoing.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
    if (url.pathname.startsWith("/instances/")) {
      state.ownerCredentials.push(incoming.headers.authorization);
      if (incoming.method === "DELETE") {
        state.connected = false;
        return reply(204, {});
      }
      if (incoming.method === "PUT") {
        state.connected = true;
        state.restored += 1;
        return reply(201, {});
      }
      return reply(405, {});
    }
    if (incoming.method === "POST" && url.pathname === "/api/par") {
      incoming.resume();
      incoming.on("end", () => {
        state.pushes += 1;
        counter += 1;
        reply(201, { request_uri: `urn:ref:${counter}`, expires_in: 90 });
      });
      return;
    }
    if (url.pathname === "/authorize") {
      // The honest product answers a signed-out client the same way whatever the owner holds; the request reference is
      // new each time, which the same-state control shows.
      if (mode === "tells-eligibility" && !state.connected) {
        return reply(403, { error: "no_connection" });
      }
      return outgoing.writeHead(302, { location: `/login?next=${encodeURIComponent(`/authorize?request_uri=${url.searchParams.get("request_uri")}`)}` }).end();
    }
    outgoing.writeHead(404).end();
    return undefined;
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, state, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const kit = (origin: string, drop?: "instanceDisconnect"): KitRun => ({
  bases: { app: origin, as: origin, rs: origin },
  multiInstance: false,
  secrets: { OWNER_TOKEN },
  parameters: {
    authorizationEntry: { flow: "pushed-authorization-request" },
    addresses: { consentEntry: "{app}/authorize?client_id={clientId}&request_uri={requestUri}", signIn: "{app}/login" },
    // biome-ignore lint/suspicious/noTemplateCurlyInString: a credential reference, filled from the run's secrets
    identities: { owner: { credential: "${OWNER_TOKEN}", presentation: { kind: "bearer" } } },
    routes: {
      pushedRequest: {
        as: "none",
        method: "POST",
        url: "{app}/api/par",
        body: {
          client_id: "{clientId}",
          redirect_uri: "{redirectUri}",
          state: "{state}",
          response_type: "{responseType}",
          requests: [{ source_id: "{authorizationDetails.0.source.id}", code_challenge: "{codeChallenge}", code_challenge_method: "{codeChallengeMethod}", authorization_details: "{authorizationDetails}" }],
        },
      },
      ...(drop === "instanceDisconnect" ? {} : { instanceDisconnect: { as: "owner" as const, method: "DELETE", url: "{app}/instances/{instanceId}" } }),
      instanceRegister: { as: "owner", method: "PUT", url: "{app}/instances/{instanceId}" },
    },
  },
});

async function verdictFor(mode: Mode) {
  const p = await product(mode);
  try {
    const publicEntry = publicEntryFromKit({
      eligibleInstances: () => Promise.resolve(p.state.connected ? ["inst-1"] : []),
      instanceId: "inst-1",
      request: {
        authorizationDetails: [{ type: "https://pdpp.dev/data-access", source: { id: "source-notes-1" }, streams: [{ name: "notes", fields: ["id"] }] }],
        authorizeUrl: `${p.origin}/authorize`,
        clientId: "client-one",
        redirectUri: "https://client.example/callback",
      },
      run: kit(p.origin),
      wait: () => Promise.resolve(),
    });
    assert.ok(publicEntry);
    const fixture = { clientId: "client-one", instanceId: "inst-1", publicEntry } as unknown as SelectionFixture;
    const verdict = await scenario?.run({ adapter: { selectionFixture: () => Promise.resolve(fixture) } } as CaseContext);
    return { verdict, state: p.state };
  } finally {
    await p.close();
  }
}

describe("the public entry the suite makes and reads from the kit's routes", () => {
  it("passes when the signed-out answer is the same with the connection present and removed, and leaves the connection restored", async () => {
    const { verdict, state } = await verdictFor("honest");
    assert.equal(verdict?.outcome, "pass");
    assert.equal(state.connected, true);
    assert.equal(state.restored, 1);
    assert.equal(state.pushes, 3);
    assert.ok(state.ownerCredentials.every((value) => value === `Bearer ${OWNER_TOKEN}`));
  });

  it("broken twin: a product whose public answer tells whether the owner holds a connection fails", async () => {
    const { verdict, state } = await verdictFor("tells-eligibility");
    assert.equal(verdict?.outcome, "fail");
    assert.equal(state.connected, true, "the removed state is left again even when the case fails");
  });

  it("uses the product team's own way of removing the connection when it gives one, with no owner routes in the kit", async () => {
    const p = await product("honest");
    try {
      const states: boolean[] = [];
      const base = kit(p.origin);
      const { instanceDisconnect: _removed, instanceRegister: _registered, ...routes } = base.parameters.routes ?? {};
      const publicEntry = publicEntryFromKit({
        eligibleInstances: () => Promise.resolve(states.at(-1) === false ? [] : ["inst-1"]),
        instanceId: "inst-1",
        request: { authorizationDetails: [{ type: "https://pdpp.dev/data-access", source: { id: "source-notes-1" }, streams: [{ name: "notes", fields: ["id"] }] }], authorizeUrl: `${p.origin}/authorize`, clientId: "client-one", redirectUri: "https://client.example/callback" },
        run: { ...base, parameters: { ...base.parameters, routes } },
        setEligible: (eligible) => {
          states.push(eligible);
          return Promise.resolve();
        },
        wait: () => Promise.resolve(),
      });
      const result = await publicEntry?.(false);
      assert.deepEqual(result?.eligibleInstances, []);
      assert.deepEqual(states, [false, true], "the removed state is left again");
    } finally {
      await p.close();
    }
  });

  it("gives no publicEntry for a kit without a route to remove the owner's connection, so the case keeps its not-run reason", () => {
    const run = kit("http://127.0.0.1:1", "instanceDisconnect");
    const publicEntry = publicEntryFromKit({
      eligibleInstances: () => Promise.resolve([]),
      instanceId: "inst-1",
      request: { authorizationDetails: [], authorizeUrl: "http://127.0.0.1:1/authorize", clientId: "c", redirectUri: "https://client.example/callback" },
      run,
    });
    assert.equal(publicEntry, undefined);
  });
});
