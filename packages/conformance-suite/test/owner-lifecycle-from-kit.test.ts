// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The token family's owner lifecycle fixture for a kit (flip-owner-lifecycle.ts). Protected risk: a case that needs the
// owner's endings reading the target as having none (the whole fixture missing), a view or a stored ledger the kit's
// routes do not serve answered by the suite instead of stopping the case naming the member, and a clock that does not
// follow the moves the suite made.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import type { CaseChannelAbilities, CaseChannelClient } from "../src/harness/case-channel-client.ts";
import { ownerHistoryFromKit, ownerLifecycleFromKit, ownerReviewFromKit } from "../src/harness/families/flip-owner-lifecycle.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { runLifecycleDeployment } from "../src/harness/run-lifecycle-deployment.ts";
import { OWNER_TOKEN, runFor } from "./fixtures/kit-stand-in.ts";

async function product(declare: { readonly listing: boolean; readonly securityEnd: boolean; readonly decoder?: boolean; readonly flat?: boolean }) {
  const seen: { method: string | undefined; url: string | undefined; authorization: string | undefined; body: string }[] = [];
  let origin = "";
  const server = createServer((incoming, outgoing) => {
    let body = "";
    incoming.on("data", (chunk) => {
      body += chunk;
    });
    incoming.on("end", () => {
      seen.push({ method: incoming.method, url: incoming.url, authorization: incoming.headers.authorization, body });
      const json = (incoming.url ?? "").startsWith("/affected") ? { grants: ["grt_1", "grt_3"].map((grantId) => ({ grantId, stage: "offered", choices: { keep: {}, delete: {} } })) } : declare.flat ? { data: [{ id: "grt_1" }] } : incoming.url === "/.well-known/oauth-authorization-server" ? { issuer: origin, revocation_endpoint: `${origin}/revoke` } : {
        grants: [
          { grant_id: "grt_1", erasure: { latest_stage: "receipt_reported", receipt: "2027-01-02T03:04:05.000Z" } },
          { grant_id: "grt_2", erasure: { latest_stage: "sent" } },
          { grant_id: "grt_3" },
        ],
      };
      outgoing.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = runFor(origin);
  const run: KitRun = {
    ...base,
    secrets: { ...base.secrets, OPERATOR_TOKEN: "operator-token" },
    parameters: {
      ...base.parameters,
      clients: [{ name: "client", registration: "preregistered", clientId: "public-client" }],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a credential reference, filled from the run's secrets
      identities: { ...base.parameters.identities, operator: { credential: "${OPERATOR_TOKEN}", presentation: { kind: "bearer" } } },
      ownerLifecycleView: declare.decoder
        ? [
            {
              url: "{as}/grants",
              grants: {
                path: "grants",
                facts: { grantId: "grant_id", stage: { path: "erasure.latest_stage", optional: true }, receipt: { path: "erasure.receipt", optional: true } },
              },
            },
          ]
        : [],
      routes: {
        ...base.parameters.routes,
        grantEnd: { method: "POST", url: "{as}/grants/{grantId}/end", as: "owner" },
        ...(declare.listing && { ownerGrants: { method: "GET", url: "{as}/grants?state=all", as: "owner", returns: { grantIds: "$.grants[*].grant_id" } } }),
        ...(declare.securityEnd && { securityEnd: { method: "POST", url: "{as}/security-endings", as: "operator", body: { grants: ["{grantId}"], reason: "{reason}" } } }),
      },
    },
  };
  const parts = { run, metadataUrl: `${origin}/.well-known/oauth-authorization-server`, queryBase: origin };
  return { parts, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

const codeOf = async (action: () => unknown): Promise<string> => {
  try {
    await action();
  } catch (error) {
    assert.ok(error instanceof CaseStop, String(error));
    return error.outcome.reason.code;
  }
  return "no stop";
};

describe("the owner lifecycle fixture from a kit", () => {
  it("names the kit's two preregistered clients as the two the issuer holds, and none when the kit declares one", async () => {
    const p = await product({ listing: true, securityEnd: false });
    try {
      assert.equal(ownerHistoryFromKit(p.parts, {}).clients, undefined);
      const run = {
        ...p.parts.run,
        parameters: { ...p.parts.run.parameters, clients: [{ name: "client", registration: "preregistered", clientId: "a" }, { name: "client2", registration: "preregistered", clientId: "b" }] },
      } as typeof p.parts.run;
      assert.deepEqual(ownerHistoryFromKit({ ...p.parts, run }, {}).clients, ["a", "b"]);
      // The issuance capture is bound to the route on which the client redeems its code.
      const exchanging = { ...run, parameters: { ...run.parameters, routes: { ...run.parameters.routes, tokenExchange: { method: "POST", url: "{as}/token" } } } } as typeof run;
      assert.equal(ownerHistoryFromKit({ ...p.parts, run: exchanging }, {}).captures?.endpoints.issuance, `${run.bases.as}/token`);
      assert.equal(ownerHistoryFromKit(p.parts, {}).captures?.endpoints.issuance, undefined);
      // The introspection capture is bound to the kit's introspect route; without the route it stays unbound.
      const asking = { ...run, parameters: { ...run.parameters, routes: { ...run.parameters.routes, introspect: { method: "POST", url: "{as}/introspect", as: "owner" } } } } as typeof run;
      assert.equal(ownerHistoryFromKit({ ...p.parts, run: asking }, {}).captures?.endpoints.introspection, `${run.bases.as}/introspect`);
      assert.equal(ownerHistoryFromKit(p.parts, {}).captures?.endpoints.introspection, undefined);
    } finally {
      await p.close();
    }
  });

  it("binds each interactive review to its own declared scope and actual GET", async () => {
    const p = await product({ listing: true, securityEnd: false });
    try {
      const run: KitRun = {
        ...p.parts.run,
        parameters: {
          ...p.parts.run.parameters,
          routes: {
            ...p.parts.run.parameters.routes,
            ownerOffer: { method: "GET", url: "{as}/affected/grant?grant_id={grantId}", as: "owner" },
            ownerClientOffer: { method: "GET", url: "{as}/affected/client?client_id={client.id}", as: "owner" },
            grantsEnd: { method: "POST", url: "{as}/ending", as: "owner" },
          },
        },
      };
      const surface = ownerHistoryFromKit({ ...p.parts, run }, {}).endingSurfaces.find(({ kind }) => kind === "interactive");
      assert.ok(surface?.reviewEndpointFor && surface.review);
      const byGrant = { grantId: "grt_1" };
      const byClient = { clientId: "client-one" };
      assert.equal(surface.reviewEndpointFor(byGrant), `${run.bases.as}/affected/grant?grant_id=grt_1`);
      assert.equal(surface.reviewEndpointFor(byClient), `${run.bases.as}/affected/client?client_id=client-one`);
      await surface.review(byGrant);
      await surface.review(byClient);
      assert.deepEqual(p.seen.slice(-2).map(({ method, url }) => [method, url]), [
        ["GET", "/affected/grant?grant_id=grt_1"],
        ["GET", "/affected/client?client_id=client-one"],
      ]);
    } finally {
      await p.close();
    }
  });

  it("serves the owner's views and ending from the kit's routes, bound to the exact URL of each", async () => {
    const p = await product({ listing: true, securityEnd: true, decoder: true });
    try {
      const history = ownerHistoryFromKit(p.parts, {});
      const view = await history.view("erasure");
      assert.equal((view.json as { grants: unknown[] }).grants.length, 3);
      assert.equal(p.seen.at(-1)?.authorization, `Bearer ${OWNER_TOKEN}`);
      assert.equal(history.captures?.endpoints.erasure, `${p.parts.run.bases.as}/grants`);
      assert.equal(history.captures?.endpoints.securityEnd, `${p.parts.run.bases.as}/security-endings`);
      assert.equal(history.captures?.ownerLifecycleView?.length, 1);
      assert.equal(history.endingSurfaces[0]?.kind, "programmatic");
      await history.endingSurfaces[0]?.submit({ grantId: "grt_1" }, { grt_1: "keep" });
      assert.deepEqual([p.seen.at(-1)?.method, p.seen.at(-1)?.url], ["POST", "/grants/grt_1/end"]);
      await history.securityEnd("grt_1", "key leaked");
      assert.equal(p.seen.at(-1)?.authorization, "Bearer operator-token");
    } finally {
      await p.close();
    }
  });

  it("stops naming the member for what the kit's routes do not serve (broken twin)", async () => {
    const p = await product({ listing: false, securityEnd: false });
    try {
      const history = ownerHistoryFromKit(p.parts, {});
      // The stored ledger code is the one the cases tolerate as "no readback" (owner-lifecycle-kit.ts storedInstruction).
      assert.equal(await codeOf(() => history.instruction("grt_1")), "control:tokens.openOwnerLifecycle.ownerHistory.instruction");
      assert.equal(await codeOf(() => history.view("erasure")), "control:tokens.openOwnerLifecycle.ownerHistory.view.erasure");
      assert.equal(await codeOf(() => history.securityEnd("grt_1", "x")), "control:tokens.openOwnerLifecycle.ownerHistory.securityEnd");
      assert.equal(p.seen.length, 0);
    } finally {
      await p.close();
    }
  });

  it("has the grant's own client revoke its refresh token for an ending the owner did not ask for", async () => {
    const p = await product({ listing: true, securityEnd: false });
    try {
      const reply = await ownerHistoryFromKit(p.parts, {}).unrequestedEnd?.({ accessToken: "at", refreshToken: "rt", clientId: "public-client", expiresAt: 0, grantId: "grt_1", tokenExpiresAt: 0 });
      assert.equal(reply?.status, 200);
      const sent = p.seen.find(({ url }) => url === "/revoke");
      assert.deepEqual(Object.fromEntries(new URLSearchParams(sent?.body)), { token: "rt", token_type_hint: "refresh_token", client_id: "public-client" });
    } finally {
      await p.close();
    }
  });

  it("carries a clock that follows every move the suite made, and the history beside the run's process members", async () => {
    const p = await product({ listing: true, securityEnd: false });
    try {
      const abilities: CaseChannelAbilities = { crash: true, startAgain: true, stopProduct: true, state: true, clock: true, lifetimes: true, secondInstance: false, fault: false };
      const channel: CaseChannelClient = {
        abilities: async () => abilities,
        crash: async () => ({ killed: 1 }),
        startAgain: async () => undefined,
        stopProduct: async () => ({ clean: true }),
        saveState: async () => "s",
        restoreState: async () => undefined,
        operatorEvents: async () => "",
        moveClock: async () => undefined,
        settleClock: async () => undefined,
        fault: async () => "",
        secondInstance: async () => {
          throw new Error("not used");
        },
      };
      const opened = await runLifecycleDeployment({ abilities, adapterId: "t", channel, metadataUrl: p.parts.metadataUrl }).open(Date.now());
      assert.ok(opened?.now);
      const fixture = ownerLifecycleFromKit({ ...opened, now: opened.now }, p.parts);
      const before = fixture.now();
      await fixture.advanceTo(Date.now() + 3_600_000);
      assert.ok(fixture.now() - before >= 3_599_000, "the fixture's clock moved with advanceTo");
      assert.ok(fixture.ownerHistory);
      // The fixture names the discovery address the journey observed, not the run fixture's appended guess.
      assert.equal(fixture.metadataUrl, p.parts.metadataUrl);
      assert.equal(typeof fixture.restartAfterCrash, "function");
    } finally {
      await p.close();
    }
  });

  it("reads the owner's erasure review from the grant list through the kit's decoder, for the grants asked about only", async () => {
    const p = await product({ listing: true, securityEnd: false, decoder: true });
    try {
      const review = ownerReviewFromKit(p.parts);
      assert.ok(review);
      const shown = await review("erasure", ["grt_1"]);
      assert.deepEqual(shown.grants, [{ grantId: "grt_1", choices: [], stage: "receipt-reported", receipt: Date.parse("2027-01-02T03:04:05.000Z") }]);
      // Without an offer route a disconnect shows the grant list's row alone: the suite makes no choices up.
      assert.deepEqual((await review("disconnect", ["grt_1"])).grants.map(({ grantId, choices }) => ({ grantId, choices })), [{ grantId: "grt_1", choices: [] }]);
    } finally {
      await p.close();
    }
  });

  it("shows a disconnect with the choices the affected set offers for each grant, as for an ending", async () => {
    const p = await product({ listing: true, securityEnd: false, decoder: true });
    try {
      const run = { ...p.parts.run, parameters: { ...p.parts.run.parameters, routes: { ...p.parts.run.parameters.routes, ownerOffer: { method: "GET", url: "{as}/affected?grant_id={grantId}", as: "owner" } } } } as typeof p.parts.run;
      const shown = await ownerReviewFromKit({ ...p.parts, run })?.("disconnect", ["grt_1"]);
      assert.deepEqual(shown?.grants[0]?.choices, ["keep", "delete"]);
    } finally {
      await p.close();
    }
  });

  it("shows an undecided ending as offered when only the offer states the stage, and keeps the stage the grant list states", async () => {
    const p = await product({ listing: true, securityEnd: false, decoder: true });
    try {
      const run = { ...p.parts.run, parameters: { ...p.parts.run.parameters, routes: { ...p.parts.run.parameters.routes, ownerOffer: { method: "GET", url: "{as}/affected?grant_id={grantId}", as: "owner" } } } } as typeof p.parts.run;
      const shown = await ownerReviewFromKit({ ...p.parts, run })?.("ending", ["grt_1", "grt_3"]);
      assert.deepEqual(shown?.grants.map(({ grantId, stage }) => ({ grantId, stage })), [
        { grantId: "grt_1", stage: "receipt-reported" },
        { grantId: "grt_3", stage: "offered" },
      ]);
    } finally {
      await p.close();
    }
  });

  it("binds an offer display to the route's path although its query names the grant", async () => {
    const p = await product({ listing: true, securityEnd: false, decoder: true });
    try {
      const run = { ...p.parts.run, parameters: { ...p.parts.run.parameters, routes: { ...p.parts.run.parameters.routes, ownerOffer: { method: "GET", url: "{as}/affected?action=revoke&grant_id={grantId}", as: "owner" } } } } as typeof p.parts.run;
      const history = ownerHistoryFromKit({ ...p.parts, run }, {});
      assert.ok(history.captures?.endpoints.offer?.endsWith("/affected"), JSON.stringify(history.captures?.endpoints));
    } finally {
      await p.close();
    }
  });

  it("stops naming the decoder when the grant list is not the built-in shape and the kit declared none (broken twin)", async () => {
    const p = await product({ listing: true, securityEnd: false, flat: true });
    try {
      assert.equal(await codeOf(() => ownerReviewFromKit(p.parts)?.("erasure", ["grt_1"])), "control:ownerLifecycleView");
    } finally {
      await p.close();
    }
  });
});
