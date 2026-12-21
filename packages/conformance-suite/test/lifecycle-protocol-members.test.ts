// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The steps a lifecycle case takes with a credential it holds, made by the suite from the kit's routes and the AS's
// discovery document: an ordinary read, the client's RFC 7009 revocation, the owner's token disable and the operator's
// security ending. Protected risk: a revocation sent to a URL the kit made up, a credential disabled by a grant the suite
// never issued, or a keep/delete choice put into a request RFC 7009 does not define.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import type { PdppResponse } from "../src/harness/http.ts";
import { CaseStop } from "../src/harness/case-stop.ts";
import { lifecycleMembersFromRoutes } from "../src/harness/families/flip-life-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { OWNER_TOKEN, runFor } from "./fixtures/kit-stand-in.ts";

const OPERATOR_TOKEN = "operator-token";

async function product(noTokenEndpoint = false, revocationExtension?: { disposition?: string; reportedAt?: string }) {
  const seen: { method: string | undefined; url: string | undefined; authorization: string | undefined; version: string | undefined; body: string }[] = [];
  let origin = "";
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk) => {
      body += chunk;
    });
    incoming.on("end", () => {
      seen.push({ method: incoming.method, url: incoming.url, authorization: incoming.headers.authorization, version: String(incoming.headers["pdpp-version"]), body });
      const reply = (status: number, json: unknown) => {
        outgoing.writeHead(status, { "content-type": "application/json", "pdpp-version": "0.1" }).end(JSON.stringify(json));
      };
      if (incoming.url === "/.well-known/oauth-authorization-server") reply(200, { issuer: origin, revocation_endpoint: `${origin}/revoke`, ...(noTokenEndpoint ? {} : { token_endpoint: `${origin}/token` }) });
      else if (incoming.url === "/token") reply(200, { access_token: "rotated-access", refresh_token: "rotated-refresh", expires_in: 3600 });
      else if (incoming.url?.startsWith("/streams/") && incoming.headers.authorization === "Bearer live") reply(200, { data: [] });
      else if (incoming.url?.startsWith("/streams/")) reply(401, { error: "invalid_token" });
      else reply(200, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = runFor(origin);
  const run: KitRun = {
    ...base,
    secrets: { ...base.secrets, OPERATOR_TOKEN },
    parameters: {
      ...base.parameters,
      clients: [{ name: "client", registration: "preregistered", clientId: "public-client" }],
      ...(revocationExtension && { revocationExtension }),
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a credential reference, filled from the run's secrets
      identities: { ...base.parameters.identities, operator: { credential: "${OPERATOR_TOKEN}", presentation: { kind: "bearer" } } },
      routes: {
        ...base.parameters.routes,
        grantEnd: { method: "POST", url: "{as}/grants/{grantId}/end", as: "owner" },
        tokenDisable: { method: "POST", url: "{as}/grants/{grantId}/disable-tokens", as: "owner", body: { client_id: "{client.id}" } },
        securityEnd: { method: "POST", url: "{as}/security-endings", as: "operator", body: { grants: ["{grantId}"], reason: "{reason}" } },
      },
    },
  };
  const members = lifecycleMembersFromRoutes({
    run,
    issueGrant: async () => ({
      accessToken: "live",
      grantId: "grt_1",
      streams: [],
      issuanceCapture: ISSUANCE,
      tokenResponseBody: { access_token: "live", refresh_token: "refresh-1", expires_in: 3600, authorization_details: [{ grant: { grant_id: "grt_1", client: { client_id: "public-client" } } }] },
    }),
    protocol: { metadataUrl: `${origin}/.well-known/oauth-authorization-server`, queryBase: origin },
    introspect: async (token) => ({ status: 200, body: { active: token === "live" } }),
  });
  return { members, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const ISSUANCE = { status: 200 } as unknown as PdppResponse;
const stopped = (error: unknown) => error instanceof CaseStop && error.outcome.outcome === "not-run";

describe("lifecycle protocol members from the kit", () => {
  it("observes the ordinary read as the resource server's decision and offers it as an introspection probe that claims no cache", async () => {
    const p = await product();
    try {
      const served = await p.members.readObservation?.("live");
      const refused = await p.members.readObservation?.("dead");
      assert.deepEqual([served?.status, served?.decodedDecision, refused?.status, refused?.decodedDecision], [200, true, 401, true]);
      assert.equal(p.members.introspectionProbe?.cached, undefined);
      assert.equal((await p.members.introspectionProbe?.read("live", "records"))?.authorized, true);
      assert.equal((await p.members.introspectionProbe?.read("dead", "records"))?.authorized, false);
      await assert.rejects(async () => p.members.introspectionProbe?.read("live", "signed-blob"), stopped);
    } finally {
      await p.close();
    }
  });

  it("reads the records with the credential and Core's version, and returns the product's status", async () => {
    const p = await product();
    try {
      assert.equal(await p.members.read?.("live"), 200);
      assert.equal(await p.members.read?.("dead"), 401);
      assert.deepEqual(p.seen.map(({ url, authorization, version }) => [url?.split("?")[0]?.startsWith("/streams/"), authorization, version]), [
        [true, "Bearer live", "0.1"],
        [true, "Bearer dead", "0.1"],
      ]);
    } finally {
      await p.close();
    }
  });

  it("revokes at the endpoint the discovery document names, as the public client, with the hint", async () => {
    const p = await product();
    try {
      assert.equal(await p.members.revokeToken?.("tok", "refresh_token"), 200);
      const sent = p.seen.find(({ url }) => url === "/revoke");
      assert.equal(sent?.method, "POST");
      assert.deepEqual(Object.fromEntries(new URLSearchParams(sent?.body)), { token: "tok", token_type_hint: "refresh_token", client_id: "public-client" });
    } finally {
      await p.close();
    }
  });

  it("stops, sending nothing, when the case asks for a revocation RFC 7009 cannot carry (broken twin)", async () => {
    const p = await product();
    try {
      await assert.rejects(Promise.resolve(p.members.revokeToken?.("tok", "access_token", { disposition: "delete" })), stopped);
      await assert.rejects(Promise.resolve(p.members.revokeToken?.("tok", "access_token", { clientAuthentication: "confidential" })), stopped);
      assert.equal(p.seen.length, 0);
    } finally {
      await p.close();
    }
  });

  it("carries the token endpoint's captured reply into the issued grant, which the issuance cases cite", async () => {
    const p = await product();
    try {
      assert.equal(((await p.members.issue?.({})) as { issuanceCapture?: unknown } | null)?.issuanceCapture, ISSUANCE);
    } finally {
      await p.close();
    }
  });

  it("disables the grant of a credential the fixture issued, and stops for one it did not", async () => {
    const p = await product();
    try {
      await p.members.issue?.({});
      await p.members.disableToken?.("refresh-1");
      const sent = p.seen.at(-1);
      assert.deepEqual([sent?.method, sent?.url, sent?.authorization], ["POST", "/grants/grt_1/disable-tokens", `Bearer ${OWNER_TOKEN}`]);
      // The route names the client the grant belongs to: the client the fixture issued the token to.
      assert.deepEqual(JSON.parse(sent?.body ?? ""), { client_id: "public-client" });
      await assert.rejects(Promise.resolve(p.members.disableToken?.("someone-elses")), stopped);
    } finally {
      await p.close();
    }
  });

  it("ends a grant for security as the operator with the reason the case gave", async () => {
    const p = await product();
    try {
      await p.members.securityRevoke?.("grt_1", "key leaked");
      const sent = p.seen.at(-1);
      assert.equal(sent?.authorization, `Bearer ${OPERATOR_TOKEN}`);
      assert.deepEqual(JSON.parse(sent?.body ?? ""), { grants: ["grt_1"], reason: "key leaked" });
    } finally {
      await p.close();
    }
  });

  it("exchanges a refresh token as the public client at the token endpoint the discovery document names", async () => {
    const p = await product();
    try {
      await p.members.issue?.({ refresh: true });
      const answered = await p.members.exchangeRefresh?.("refresh-1");
      const sent = p.seen.find(({ url }) => url === "/token");
      assert.equal(sent?.method, "POST");
      assert.deepEqual(Object.fromEntries(new URLSearchParams(sent?.body)), { grant_type: "refresh_token", refresh_token: "refresh-1", client_id: "public-client" });
      assert.deepEqual([answered?.status, answered?.accessToken, answered?.refreshToken, answered?.request?.url.endsWith("/token")], [200, "rotated-access", "rotated-refresh", true]);
      // The rotated credential belongs to the grant of the one it replaced, so a later disable by it names that grant.
      await p.members.disableToken?.("rotated-refresh");
      assert.equal(p.seen.at(-1)?.url, "/grants/grt_1/disable-tokens");
    } finally {
      await p.close();
    }
  });

  it("stops naming the token endpoint when the discovery document has none (broken twin)", async () => {
    const p = await product(true);
    try {
      await assert.rejects(Promise.resolve(p.members.exchangeRefresh?.("refresh-1")), (error) => error instanceof CaseStop && error.outcome.reason.code === "control:lifecycleDeployment.open.exchangeRefresh");
    } finally {
      await p.close();
    }
  });

  it("hands a case the product's introspection body, not the status around it", async () => {
    const p = await product();
    try {
      assert.deepEqual(await p.members.introspect?.("live"), { active: true });
      assert.deepEqual(await p.members.introspect?.("gone"), { active: false });
    } finally {
      await p.close();
    }
  });
});

describe("the revocation's choice and reported time", () => {
  it("are sent under the form field names the kit declares, and a field the kit does not name stops the case naming it", async () => {
    const p = await product();
    try {
      await assert.rejects(() => (p.members.revokeToken as NonNullable<typeof p.members.revokeToken>)("live", "refresh_token", { disposition: "delete" }), stopped);
      assert.equal(p.seen.some(({ url }) => url === "/revoke"), false, "nothing was sent");
    } finally {
      await p.close();
    }
    const declared = await product(false, { disposition: "pdpp_disposition", reportedAt: "reported_at" });
    try {
      await declared.members.revokeToken?.("live", "refresh_token", { disposition: "delete", reportedAt: Date.UTC(2026, 11, 18) });
      const form = new URLSearchParams(declared.seen.find(({ url }) => url === "/revoke")?.body);
      assert.equal(form.get("pdpp_disposition"), "delete");
      assert.equal(form.get("reported_at"), "2026-12-18T00:00:00.000Z");
      assert.equal(form.get("token"), "live");
    } finally {
      await declared.close();
    }
  });
});
