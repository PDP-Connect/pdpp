// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A lifecycle case that needs a confidential client (`fixture.issue({ clientAuthentication: "confidential" })`) gets a grant
// issued as the kit's `confidential` client, after the product started with it, and every request the client then makes
// (code exchange, refresh, revocation, lifecycle calls) carries its RFC 6749 section 2.3.1 Authorization header.
// Protected risk: a confidential grant issued as the public client (the case would judge client authentication on a client
// that has none), a public client's request sent with a secret header, or a case that runs when the product never
// registered the client.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import type { GrantRequest, IssuedGrant } from "../src/harness/adapter.ts";
import { clientByName } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { lifecycleMembersFromRoutes } from "../src/harness/families/flip-life-members.ts";
import { callRoute } from "../src/harness/kit/route-template.ts";
import { heldConfidentialClient, holdSignedClient, type KitRun, routeContext } from "../src/harness/kit/kit-config.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

const BASIC = `Basic ${Buffer.from("confidential_probe:s3cret%2Bvalue").toString("base64")}`;

const withConfidential = (run: KitRun, secrets: Readonly<Record<string, string>>): KitRun => ({
  ...run,
  secrets: { ...run.secrets, ...secrets },
  parameters: {
    ...run.parameters,
    clients: [
      { name: "client", type: "public", registration: "metadata-document" },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      { name: "confidential", type: "confidential", registration: "preregistered", clientId: "confidential_probe", secret: "${CONFIDENTIAL_CLIENT_SECRET}" },
    ],
  },
});

describe("the kit's confidential client", () => {
  it("presents client_secret_basic with both parts form-urlencoded, and is absent until the run holds its secret", () => {
    const base = runFor("http://127.0.0.1:1");
    assert.equal(heldConfidentialClient(withConfidential(base, {})), undefined);
    const held = heldConfidentialClient(withConfidential(base, { CONFIDENTIAL_CLIENT_SECRET: "s3cret+value" }));
    assert.equal(held?.clientId, "confidential_probe");
    assert.deepEqual(held?.authenticate(), { headers: { authorization: BASIC } });
    assert.notDeepEqual(held?.misauthenticate(), { headers: { authorization: BASIC } });
  });

  it("is the client a pushed request names as `confidential`, with the suite's own return address", () => {
    const run = withConfidential(runFor("http://127.0.0.1:1"), { CONFIDENTIAL_CLIENT_SECRET: "s3cret+value" });
    const first = { id: "https://docs.example/first.json", redirectUri: "http://127.0.0.1:1/callback" };
    const { authenticate, ...named } = clientByName({ client: () => first }, "confidential", run);
    assert.deepEqual(named, { id: "confidential_probe", redirectUri: first.redirectUri });
    assert.deepEqual(authenticate?.(), { headers: { authorization: BASIC } });
  });

  it("stops naming it while the run holds no secret for it (broken twin)", () => {
    const run = withConfidential(runFor("http://127.0.0.1:1"), {});
    assert.throws(() => clientByName({ client: () => ({ id: "a", redirectUri: "b" }) }, "confidential", run), (error: unknown) => error instanceof CaseStop && /clients\.confidential/u.test(JSON.stringify(error.outcome)));
  });

  it("sends the confidential client's Authorization on a client-side route and nothing for a public client", async () => {
    const seen: (string | undefined)[] = [];
    const server = createServer((incoming, outgoing) => {
      incoming.resume();
      incoming.on("end", () => {
        seen.push(incoming.headers.authorization);
        outgoing.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const run = withConfidential(runFor(origin), { CONFIDENTIAL_CLIENT_SECRET: "s3cret+value" });
      const exchange = { as: "none" as const, method: "POST" as const, url: `${origin}/token`, headers: { "content-type": "application/x-www-form-urlencoded" }, body: "client_id={clientId}" };
      await callRoute(exchange, { clientId: "public" }, routeContext(run));
      await callRoute(exchange, { clientId: "confidential_probe", clientAuthentication: () => ({ headers: { authorization: BASIC } }) }, routeContext(run));
      assert.deepEqual(seen, [undefined, BASIC]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("a client that signs its requests", () => {
  it("puts a new proof in every form and JSON request, and no Authorization header", async () => {
    const seen: { readonly type: string | undefined; readonly body: string; readonly authorization: string | undefined }[] = [];
    const server = createServer((incoming, outgoing) => {
      let body = "";
      incoming.on("data", (chunk) => (body += chunk));
      incoming.on("end", () => {
        seen.push({ type: incoming.headers["content-type"], body, authorization: incoming.headers.authorization });
        outgoing.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const base = runFor(origin);
      const run = { ...base, parameters: { ...base.parameters } };
      let serial = 0;
      const proof = () => ({ fields: { client_id: "https://client.example/doc", client_assertion: `proof-${++serial}` } });
      holdSignedClient(run, { clientId: "https://client.example/doc", authenticate: proof, misauthenticate: proof });
      const clientAuthentication = heldConfidentialClient(run)?.authenticate;
      const form = { as: "none" as const, method: "POST" as const, url: `${origin}/token`, headers: { "content-type": "application/x-www-form-urlencoded" }, body: "client_id={clientId}&code=a%2Bb" };
      const json = { as: "none" as const, method: "POST" as const, url: `${origin}/par`, body: { client_id: "{clientId}", state: "s" } };
      for (const route of [form, form, json]) await callRoute(route, { clientId: "x", clientAuthentication }, routeContext(run));
      assert.deepEqual(seen.map(({ authorization }) => authorization), [undefined, undefined, undefined]);
      assert.deepEqual(seen.slice(0, 2).map(({ body }) => new URLSearchParams(body).get("client_assertion")), ["proof-1", "proof-2"]);
      assert.equal(new URLSearchParams(seen[0]?.body).get("code"), "a+b");
      assert.deepEqual(JSON.parse(seen[2]?.body ?? ""), { client_id: "https://client.example/doc", state: "s", client_assertion: "proof-3" });
      assert.equal(heldConfidentialClient(base), undefined);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("a confidential lifecycle grant", () => {
  const issued = (): IssuedGrant => ({
    accessToken: "at-c",
    grantId: "grt-c",
    streams: [],
    tokenResponseBody: { access_token: "at-c", refresh_token: "rt-c", expires_in: 3600, authorization_details: [{ grant: { grant_id: "grt-c", client: { client_id: "confidential_probe" } } }] },
  });

  async function fixture(options: { readonly startable: boolean }) {
    const asked: GrantRequest[] = [];
    const revoked: { readonly authorization: string | undefined; readonly clientId: string }[] = [];
    const order: string[] = [];
    const secrets: Record<string, string> = {};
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
        revoked.push({ authorization: incoming.headers.authorization, clientId: new URLSearchParams(body).get("client_id") ?? "" });
        outgoing.writeHead(200, { "content-type": "application/json" }).end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const base = withConfidential(runFor(origin), {});
    // The run's secrets are read again after the product starts with the client: the run's own object holds the new ones.
    const run: KitRun = { ...base, secrets, routes: undefined } as unknown as KitRun;
    Object.assign(run, { parameters: { ...base.parameters, routes: { ...base.parameters.routes, grantEnd: { method: "POST", url: "{as}/grants/{grantId}/end", as: "owner" } } } });
    const members = lifecycleMembersFromRoutes({
      run,
      issueGrant: async (wanted) => {
        order.push("issue");
        asked.push(wanted);
        return issued();
      },
      ...(options.startable && {
        confidentialClient: async () => {
          order.push("start");
          secrets.CONFIDENTIAL_CLIENT_SECRET = "s3cret+value";
        },
      }),
      protocol: { metadataUrl: `${origin}/.well-known/oauth-authorization-server`, queryBase: origin },
    });
    return { asked, members, order, revoked, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
  }

  it("is issued as the confidential client after the product started with it, and authenticates its lifecycle calls and revocation", async () => {
    const p = await fixture({ startable: true });
    try {
      const grant = await p.members.issue?.({ clientAuthentication: "confidential", refresh: true });
      assert.deepEqual(p.order, ["start", "issue"]);
      assert.deepEqual(p.asked.map(({ client }) => client), ["confidential"]);
      assert.equal(grant?.clientId, "confidential_probe");
      assert.deepEqual(await grant?.lifecycleAuthentication?.("https://as.example/revoke", "at-c"), { headers: { authorization: BASIC } });
      await p.members.revokeToken?.("rt-c", "refresh_token", { clientAuthentication: "confidential" });
      assert.deepEqual(p.revoked, [{ authorization: BASIC, clientId: "confidential_probe" }]);
    } finally {
      await p.close();
    }
  });

  it("stops naming the client when the product cannot start with it (broken twin)", async () => {
    const p = await fixture({ startable: false });
    try {
      await assert.rejects(Promise.resolve(p.members.issue?.({ clientAuthentication: "confidential" })), (error: unknown) => error instanceof CaseStop && error.outcome.outcome === "not-run" && /issue\.identity/u.test(JSON.stringify(error.outcome)));
      assert.deepEqual(p.asked, []);
    } finally {
      await p.close();
    }
  });
});
