// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A lifecycle case that names a second client (`fixture.issue({ client })`) gets a grant issued as the kit's `client2`, and
// a revocation names the client that holds the credential. Protected risk: a case that asks for two clients and is given
// two grants of one (it would then judge the product on a pair that is not a pair), or a revocation sent as a client that
// never held the credential (the product's own refusal would read as a fact about the credential).

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import type { GrantRequest, IssuedGrant } from "../src/harness/adapter.ts";
import { clientByName } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { clientRoster, lifecycleMembersFromRoutes } from "../src/harness/families/flip-life-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const hosted = (name: "client" | "client2") => ({ name, type: "public" as const, registration: "metadata-document" as const });

describe("the clients a lifecycle fixture names by label", () => {
  const withClients = (...names: ("client" | "client2")[]): KitRun => {
    const run = runFor("http://127.0.0.1:1");
    return { ...run, parameters: { ...run.parameters, clients: names.map(hosted) } };
  };

  it("gives the first label the kit's client and the second distinct label client2", () => {
    const roster = clientRoster(withClients("client", "client2"));
    assert.equal(roster.clientFor(undefined), "client");
    assert.equal(roster.clientFor("fixture-a"), "client");
    assert.equal(roster.clientFor("fixture-b"), "client2");
    assert.equal(roster.clientFor("fixture-a"), "client");
    assert.equal(roster.clientFor("fixture-c"), undefined);
  });

  it("gives a dedicated label a client of its own when the kit registers its clients by document, one per fixture", () => {
    const first = clientRoster(withClients("client", "client2"), 1);
    const second = clientRoster(withClients("client", "client2"), 2);
    assert.equal(first.clientFor("dedicated-app-ending"), "private:dedicated-app-ending#1");
    assert.equal(first.clientFor("dedicated-app-ending"), "private:dedicated-app-ending#1");
    assert.equal(second.clientFor("dedicated-app-ending"), "private:dedicated-app-ending#2");
    assert.equal(first.clientFor("fixture-a"), "client");
    // An ordinary label can still take client2: the private client shares nothing with it.
    assert.equal(first.clientFor("fixture-b"), "client2");
  });

  const preregistered = (): KitRun => {
    const run = runFor("http://127.0.0.1:1");
    return { ...run, parameters: { ...run.parameters, clients: (["client", "client2"] as const).map((name) => ({ name, type: "public" as const, registration: "preregistered" as const, clientId: `id-${name}` })) } };
  };

  it("gives a dedicated label client2 when the clients are preregistered, even when it is the first label asked for", () => {
    const roster = clientRoster(preregistered());
    assert.equal(roster.clientFor("dedicated-app-ending"), "client2");
    assert.equal(roster.clientFor("dedicated-app-ending"), "client2");
    assert.equal(roster.clientFor("fixture-a"), "client");
  });

  it("gives no dedicated client when an ordinary label already holds client2 and the clients are preregistered (broken twin: it would share that client's grants)", () => {
    const roster = clientRoster(preregistered());
    assert.equal(roster.clientFor("fixture-a"), "client");
    assert.equal(roster.clientFor("fixture-b"), "client2");
    assert.equal(roster.clientFor("dedicated-app-ending"), undefined);
  });

  it("names a case-private client by the owner's document-registered client, and stops when the run has none", () => {
    const made = { id: "https://docs.invalid/c-9.json", redirectUri: "http://localhost:1/callback" };
    const owner = { client: () => ({ id: "c", redirectUri: "r" }), otherClient: () => undefined, privateClient: (key: string) => (key === "private:x#1" ? made : undefined) };
    assert.deepEqual(clientByName(owner, "private:x#1"), made);
    assert.throws(() => clientByName({ client: owner.client, otherClient: owner.otherClient }, "private:x#1"), CaseStop);
  });

  it("has no client for a dedicated label when the kit declares no client2 (broken twin)", () => {
    assert.equal(clientRoster(withClients("client")).clientFor("dedicated-app-ending"), undefined);
  });

  it("never gives the short-lived label the kit's own client: another client, or none", () => {
    assert.equal(clientRoster(withClients("client", "client2"), 1).clientFor("lifecycle_expiry"), "private:lifecycle_expiry#1");
    assert.equal(clientRoster(preregistered()).clientFor("lifecycle_expiry"), "client2");
    assert.equal(clientRoster(withClients("client")).clientFor("lifecycle_expiry"), undefined);
  });

  it("has no second client to give when the kit declares none (broken twin)", () => {
    const roster = clientRoster(withClients("client"));
    assert.equal(roster.clientFor("fixture-a"), "client");
    assert.equal(roster.clientFor("fixture-b"), undefined);
  });

  it("reads a label that is the id of a client the fixture issued to as that client", () => {
    const roster = clientRoster(withClients("client", "client2"));
    roster.bind("client2", "https://docs.example/second.json");
    assert.equal(roster.clientFor("https://docs.example/second.json"), "client2");
    // It took no label slot: the first label is still the kit's client.
    assert.equal(roster.clientFor("fixture-a"), "client");
  });
});

describe("a second client's grant", () => {
  const issued = (clientId: string): IssuedGrant => ({
    accessToken: `at-${clientId}`,
    grantId: `grt-${clientId}`,
    streams: [],
    tokenResponseBody: { access_token: `at-${clientId}`, refresh_token: `rt-${clientId}`, expires_in: 3600, authorization_details: [{ grant: { grant_id: `grt-${clientId}`, client: { client_id: clientId } } }] },
  });

  async function fixture(clients: readonly ("client" | "client2")[], more: KitRun["parameters"]["routes"] = {}) {
    const asked: GrantRequest[] = [];
    const revoked: string[] = [];
    const server = createServer((incoming, outgoing) => {
      let body = "";
      incoming.on("data", (chunk) => {
        body += chunk;
      });
      incoming.on("end", () => {
        if (incoming.url === "/.well-known/oauth-authorization-server") {
          outgoing.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ issuer: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, revocation_endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}/revoke` }));
          return;
        }
        revoked.push(new URLSearchParams(body).get("client_id") ?? "");
        outgoing.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const base = runFor(origin);
    const run: KitRun = {
      ...base,
      parameters: { ...base.parameters, clients: clients.map(hosted), routes: { ...base.parameters.routes, ...more, grantEnd: { method: "POST", url: "{as}/grants/{grantId}/end", as: "owner" } } },
    };
    const members = lifecycleMembersFromRoutes({
      run,
      issueGrant: async (wanted) => {
        asked.push(wanted);
        return issued(wanted.client === "client2" ? "doc-second" : "doc-first");
      },
      protocol: { metadataUrl: `${origin}/.well-known/oauth-authorization-server`, queryBase: origin },
    });
    return { asked, members, revoked, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
  }

  it("is asked as client2 when a case names a second client, and the first as the kit's client", async () => {
    const p = await fixture(["client", "client2"]);
    try {
      const a = await p.members.issue?.({ client: "fixture-a" });
      const b = await p.members.issue?.({ client: "fixture-b" });
      assert.deepEqual(p.asked.map(({ client }) => client), [undefined, "client2"]);
      assert.deepEqual([a?.clientId, b?.clientId], ["doc-first", "doc-second"]);
    } finally {
      await p.close();
    }
  });

  it("carries the ending a case asks for only when a route takes the owner's ending", async () => {
    const expiresAt = Date.parse("2030-01-02T03:04:05.000Z");
    const review = { method: "POST", url: "{as}/review", as: "owner", body: { expires_at: "{ownerExpiresAt?}" } } as const;
    for (const [routes, sent] of [[{ reviewRead: review }, "2030-01-02T03:04:05.000Z"], [{}, undefined]] as const) {
      const p = await fixture(["client"], routes);
      try {
        // The stand-in's grant names no ending, so the case stops after the request.
        await assert.rejects(Promise.resolve(p.members.issue?.({ expiresAt })), CaseStop);
        assert.equal(p.asked[0]?.ownerExpiresAt, sent);
      } finally {
        await p.close();
      }
    }
  });

  it("stops naming the client when the kit declares no second client (broken twin)", async () => {
    const p = await fixture(["client"]);
    try {
      await p.members.issue?.({ client: "fixture-a" });
      await assert.rejects(Promise.resolve(p.members.issue?.({ client: "fixture-b" })), (error: unknown) => error instanceof CaseStop && error.outcome.outcome === "not-run" && /issue\.identity/u.test(JSON.stringify(error.outcome)));
      assert.equal(p.asked.length, 1);
    } finally {
      await p.close();
    }
  });

  it("is revoked by the client that holds it, not by the kit's first client", async () => {
    const p = await fixture(["client", "client2"]);
    try {
      const b = await p.members.issue?.({ client: "fixture-a" }).then(() => p.members.issue?.({ client: "fixture-b" }));
      assert.ok(b?.refreshToken);
      await p.members.revokeToken?.(b.refreshToken, "refresh_token");
      assert.deepEqual(p.revoked, ["doc-second"]);
    } finally {
      await p.close();
    }
  });
});

describe("the client a pushed request is made as", () => {
  const first = { id: "https://docs.example/first.json", redirectUri: "http://127.0.0.1:1/callback" };
  const second = { id: "https://docs.example/second.json", redirectUri: "http://localhost:1/callback" };

  it("is the journey's own client by default and the second client by name", () => {
    const owner = { client: () => first, otherClient: () => second };
    assert.equal(clientByName(owner, undefined), first);
    assert.equal(clientByName(owner, "client"), first);
    assert.equal(clientByName(owner, "client2"), second);
  });

  it("stops naming client2 when the run registered none the browser can return to (broken twin)", () => {
    assert.throws(() => clientByName({ client: () => first, otherClient: () => undefined }, "client2"), (error: unknown) => error instanceof CaseStop && /clients\.client2/u.test(JSON.stringify(error.outcome)));
    assert.throws(() => clientByName({ client: () => first }, "client2"), CaseStop);
  });
});
