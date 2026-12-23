// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case that waits for a grant to end asks for the kit's short-lived client (`lifecycle_expiry`) and for an ending a few
// seconds ahead. That client's lifetime is fixed when the product starts, so the ending the product answers is the deadline
// and the ending asked for is not compared. A single-use case that names no token ending reads the product's own lifetimes.
// Protected risk: the suite refusing the short-lived client's grant because its ending differs from the request (the case
// then never runs), or accepting a grant on an ordinary client whose ending differs from the request.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import type { GrantRequest, IssuedGrant } from "../src/harness/adapter.ts";
import { clientByName } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { lifecycleMembersFromRoutes } from "../src/harness/families/flip-life-members.ts";
import type { KitClient, KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const clients: KitClient[] = [
  { name: "client", type: "public" as const, registration: "preregistered" as const, clientId: "music_recommendations" },
  { name: "expiry", type: "public" as const, registration: "preregistered" as const, clientId: "lifecycle_expiry" },
];

function members(grantEndsInMs: number) {
  const asked: GrantRequest[] = [];
  const base = runFor("http://127.0.0.1:1");
  const run: KitRun = { ...base, parameters: { ...base.parameters, clients, routes: { ...base.parameters.routes, grantEnd: { method: "POST", url: "{as}/grants/{grantId}/end", as: "owner" } } } };
  const built = lifecycleMembersFromRoutes({
    run,
    issueGrant: async (wanted): Promise<IssuedGrant> => {
      asked.push(wanted);
      const id = wanted.client === "expiry" ? "lifecycle_expiry" : "music_recommendations";
      return {
        accessToken: "at",
        grantId: "grt",
        streams: [],
        tokenResponseBody: { access_token: "at", expires_in: 3600, authorization_details: [{ grant: { grant_id: "grt", client: { client_id: id }, expires_at: new Date(Date.now() + grantEndsInMs).toISOString() } }] },
      };
    },
    protocol: { metadataUrl: "http://127.0.0.1:1/.well-known/oauth-authorization-server", queryBase: "http://127.0.0.1:1" },
  });
  return { asked, built };
}

describe("the short-lived client's grant", () => {
  it("is issued as the registered expiry client, and its answered ending is the deadline", async () => {
    const { asked, built } = members(21_000);
    const grant = await built.issue?.({ client: "lifecycle_expiry", expiresAt: Date.now() + 20_000 + 9_000 });
    assert.deepEqual(asked.map(({ client }) => client), ["expiry"]);
    assert.ok(grant && grant.expiresAt > Date.now());
  });

  it("stops when the expiry client's grant is not ahead of its issuance", async () => {
    const { built } = members(-1_000);
    await assert.rejects(Promise.resolve(built.issue?.({ client: "lifecycle_expiry", expiresAt: Date.now() + 20_000 })), (error: unknown) => error instanceof CaseStop && /issue\.lifetimes/u.test(JSON.stringify(error.outcome)));
  });

  it("still stops an ordinary client whose ending differs from the request (broken twin)", async () => {
    const { built } = members(365 * 86_400_000);
    await assert.rejects(Promise.resolve(built.issue?.({ expiresAt: Date.now() + 20_000 })), (error: unknown) => error instanceof CaseStop && /issue\.lifetimes/u.test(JSON.stringify(error.outcome)));
  });

  it("lets a single-use case that names no token ending read the product's own ending", async () => {
    const { built } = members(365 * 86_400_000);
    const grant = await built.issue?.({ accessMode: "single_use", expiresAt: Date.UTC(2026, 6, 2) });
    assert.ok(grant && Number.isFinite(grant.expiresAt));
  });
});

describe("a pushed request as a kit client registered before the run", () => {
  const first = { id: "music_recommendations", redirectUri: "http://127.0.0.1:1/callback" };
  it("returns to the suite's listener as the named preregistered client", () => {
    const base = runFor("http://127.0.0.1:1");
    const run: KitRun = { ...base, parameters: { ...base.parameters, clients } };
    assert.deepEqual(clientByName({ client: () => first }, "expiry", run), { id: "lifecycle_expiry", redirectUri: first.redirectUri });
  });
  it("stops naming a client the kit does not declare (broken twin)", () => {
    const base = runFor("http://127.0.0.1:1");
    const run: KitRun = { ...base, parameters: { ...base.parameters, clients } };
    assert.throws(() => clientByName({ client: () => first }, "nobody", run), CaseStop);
  });
});

describe("the owner's narrowing, from the routes the kit declares for ending a grant", () => {
  it("declares the wider and the narrower fields, and ends the wider grant before the narrower one is issued", async () => {
    const ends: string[] = [];
    const server = createServer((request, response) => {
      ends.push(`${request.method} ${request.url}`);
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const asked: GrantRequest[] = [];
      const kit = runFor(base);
      const run: KitRun = { ...kit, parameters: { ...kit.parameters, clients, routes: { ...kit.parameters.routes, grantEnd: { method: "POST", url: "{as}/grants/{grantId}/end", as: "owner" } } } };
      const built = lifecycleMembersFromRoutes({
        run,
        issueGrant: async (wanted): Promise<IssuedGrant> => {
          asked.push(wanted);
          return { accessToken: "at", grantId: "narrow", streams: [], tokenResponseBody: { access_token: "at", expires_in: 3600, authorization_details: [{ grant: { grant_id: "narrow", client: { client_id: "music_recommendations" }, expires_at: new Date(Date.now() + 86_400_000).toISOString() } }] } };
        },
        protocol: { metadataUrl: `${base}/.well-known/oauth-authorization-server`, queryBase: base },
      });
      const fixture = built.narrowingFixture;
      assert.ok(fixture && fixture.narrower.length > 0 && fixture.narrower.length < fixture.wider.length && fixture.narrower.every((field) => fixture.wider.includes(field)));
      const grant = await built.ownerNarrow?.("old-grant", fixture.narrower, "keep");
      assert.equal(grant?.grantId, "narrow");
      assert.ok(ends.some((line) => line.includes("/grants/old-grant/end")));
      assert.deepEqual(asked.at(-1)?.streams?.[0]?.fields, fixture.narrower);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it("ends the wider grant by the kit's erasure route when the owner's narrowing deletes, naming no deferred erasure", async () => {
    const bodies: string[] = [];
    const server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", () => {
        bodies.push(body);
        response.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const kit = runFor(base);
      const erase = { method: "POST" as const, url: "{as}/owner/grants/erasure", as: "owner" as const, body: { grant_id: "{grantId}", advance: "{advance}" } };
      const run: KitRun = { ...kit, parameters: { ...kit.parameters, clients, routes: { ...kit.parameters.routes, grantErase: erase } } };
      const built = lifecycleMembersFromRoutes({
        run,
        issueGrant: async (): Promise<IssuedGrant> => ({ accessToken: "at", grantId: "n", streams: [], tokenResponseBody: { access_token: "at", expires_in: 3600, authorization_details: [{ grant: { grant_id: "n", client: { client_id: "music_recommendations" }, expires_at: new Date(Date.now() + 86_400_000).toISOString() } }] } }),
        protocol: { metadataUrl: `${base}/.well-known/oauth-authorization-server`, queryBase: base },
      });
      const grant = await built.ownerNarrow?.("old", ["id"], "delete");
      assert.equal(grant?.grantId, "n");
      assert.deepEqual(JSON.parse(bodies[0] ?? "{}"), { grant_id: "old", advance: false });
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });

  it("broken twin: a kit that declares no route to end a grant gives no narrowing", () => {
    const kit = runFor("http://127.0.0.1:1");
    const run: KitRun = { ...kit, parameters: { ...kit.parameters, clients, routes: {} } };
    const built = lifecycleMembersFromRoutes({ run, issueGrant: async () => { throw new Error("none"); }, protocol: { metadataUrl: "http://127.0.0.1:1/x", queryBase: "http://127.0.0.1:1" } });
    assert.equal(built.ownerNarrow, undefined);
    assert.equal(built.narrowingFixture, undefined);
  });
});
