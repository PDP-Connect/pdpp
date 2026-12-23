// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's own authorization and token families for a product whose owner approves by its own routes. A case sends an
// ordinary authorization request; the product's endpoint answers it, or, when that endpoint serves no client request, the
// suite plays the step on the kit's authorizeRequest route and names it as played. The owner's review at the kit's
// reviewEntry address is read from the product's review route and decided on its decision route; the case redeems the
// code itself.
//
// Protected risk: a wrong product credited through a played step. A played entry not named as played, so AS-1 reads it as
// the product's entry; a parameter the route did not carry reported as sent; the product's refusal of the request turned
// into a review; a location that is not the product's review read as one; a choice sent where no route carries it.

import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { authorizationFamilyFromKit, reviewsByRoutes } from "../src/harness/families/authorization-from-kit.ts";
import { namingInstance } from "../src/harness/families/flip-auth-pushed-approval.ts";
import { tokensFamilyFromKit } from "../src/harness/families/tokens-from-kit.ts";
import { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import { reviewBySession } from "../src/harness/journey/api-approval-review.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { checkRouteRules } from "../src/harness/kit/route-rules.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";
import { oauth } from "../src/tests/authorization-family-support.ts";

const OWNER_TOKEN = "owner-token";
const GRANTOR_TOKEN = "grantor-token";
const SECOND_TOKEN = "second-owner-token";
const SOURCE = "https://fixture.invalid/source";

interface Faults {
  /** The product's own authorization endpoint takes the client's request and sends the owner to its review. */
  ownEntry?: boolean;
  /** Accepts a pushed request before opening its API review. */
  pushedEntry?: boolean;
  refusedPushedArrival?: 404 | 405;
  /** The product refuses every request on its request route. */
  refusesRequest?: boolean;
  /** The product lets an owner with no authority over this request approve it as a representative. */
  outsiderApproves?: boolean;
}

async function product(faults: Faults = {}) {
  const seen = { decisions: [] as { actor: string; body: Record<string, unknown> }[], requests: [] as Record<string, unknown>[] };
  const pushedWire: { cookie: string | undefined; authentication: string | undefined }[] = [];
  const sessions = new Map<string, Record<string, unknown>>();
  let origin = "";
  const open = (asked: Record<string, unknown>) => {
    const id = `s-${sessions.size + 1}`;
    sessions.set(id, asked);
    return id;
  };
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const send = (status: number, value: unknown, headers: Record<string, string> = {}) =>
        response.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
      const url = new URL(request.url ?? "/", "http://stand-in");
      const actor = request.headers.authorization === `Bearer ${OWNER_TOKEN}` ? "owner" : request.headers.authorization === `Bearer ${GRANTOR_TOKEN}` ? "grantor" : request.headers.authorization === `Bearer ${SECOND_TOKEN}` ? "secondOwner" : "none";
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return send(200, {
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/api/token`,
          ...(faults.pushedEntry && { pushed_authorization_request_endpoint: `${origin}/par`, require_pushed_authorization_requests: true }),
        });
      }
      if (url.pathname === "/par" && faults.pushedEntry) {
        pushedWire.push({ cookie: request.headers.cookie, authentication: request.headers.authorization });
        const id = open(Object.fromEntries(new URLSearchParams(body)));
        return send(201, { request_uri: `urn:fixture:${id}`, expires_in: 60 });
      }
      if (url.pathname === "/authorize") {
        const arrived = url.searchParams.get("request_uri");
        if (faults.pushedEntry && arrived?.startsWith("urn:fixture:")) {
          const id = arrived.slice("urn:fixture:".length);
          if (faults.refusedPushedArrival) return send(faults.refusedPushedArrival, { error: "invalid_request" });
          if (sessions.has(id)) return send(302, {}, { location: `${origin}/review/${id}` });
        }
        if (!faults.ownEntry) return send(404, { error: "not_found" });
        const asked = Object.fromEntries(url.searchParams);
        return send(302, {}, { location: `${origin}/review/${open(asked)}` });
      }
      if (url.pathname === "/api/authorize") {
        const asked = JSON.parse(body) as Record<string, unknown>;
        seen.requests.push(asked);
        if (faults.refusesRequest) return send(400, { error: "invalid_request", error_description: "refused by the product" });
        return send(201, { session: open(asked) });
      }
      if (url.pathname === "/api/review") {
        if (actor !== "owner") return send(401, {});
        const asked = sessions.get(url.searchParams.get("session") ?? "");
        if (!asked) return send(404, { error: "no_session" });
        const details = (typeof asked.authorization_details === "string" ? JSON.parse(asked.authorization_details) : asked.authorization_details) as { streams: unknown[] }[];
        return send(200, { digest: "d-1", access_mode: "continuous", streams: details[0]?.streams ?? [] });
      }
      if (url.pathname === "/api/decide") {
        if (actor === "none") return send(401, {});
        if (actor === "secondOwner" && !faults.outsiderApproves) {
          seen.decisions.push({ actor, body: JSON.parse(body) as Record<string, unknown> });
          return send(403, { error: "access_denied" });
        }
        const decided = JSON.parse(body) as Record<string, unknown>;
        seen.decisions.push({ actor, body: decided });
        const asked = sessions.get(String(decided.session));
        if (!asked || decided.digest !== "d-1") return send(409, { error: "stale_review" });
        const back = new URL(String(asked.redirect_uri));
        back.searchParams.set("code", `code-${String(decided.session)}`);
        back.searchParams.set("state", String(asked.state));
        return send(200, { grant_id: "grt_1", redirect_uri: back.href });
      }
      if (url.pathname === "/api/token") {
        const form = new URLSearchParams(body);
        const asked = sessions.get((form.get("code") ?? "").replace(/^code-/u, ""));
        const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
        if (!asked || challenge !== asked.code_challenge) return send(400, { error: "invalid_grant" });
        return send(200, { access_token: "client-token", grant_id: "grt_1", token_type: "Bearer" });
      }
      return send(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    seen,
    pushedWire,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const ROUTES: Record<string, RouteTemplate> = {
  authorizeRequest: {
    method: "POST",
    url: "{as}/api/authorize",
    as: "none",
    body: {
      client_id: "{clientId}",
      redirect_uri: "{redirectUri}",
      state: "{state}",
      code_challenge: "{codeChallenge}",
      code_challenge_method: "{codeChallengeMethod}",
      response_type: "{responseType}",
      authorization_details: "{authorizationDetails}",
      client_display: "{request.client_display?}",
    },
    returns: { sessionId: "$.session" },
  },
  reviewRead: { method: "GET", url: "{as}/api/review?session={sessionId}", as: "owner", returns: { reviewDigest: "$.digest", streams: "$.streams", accessMode: "$.access_mode" } },
  reviewDecision: {
    method: "POST",
    url: "{as}/api/decide",
    as: "owner",
    body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}", expires_at: "{ownerExpiresAt?}" },
    returns: { grantId: "$.grant_id", redirectUri: "$.redirect_uri" },
  },
  tokenExchange: {
    method: "POST",
    url: "{as}/api/token",
    as: "none",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=authorization_code&code={code}&client_id={clientId}&redirect_uri={redirectUri}&code_verifier={codeVerifier}",
  },
};

function runFor(origin: string, edit: { reviewEntry?: string | null; routes?: Readonly<Record<string, RouteTemplate>>; grantor?: boolean; second?: boolean } = {}): KitRun {
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      authorizationEntry: { flow: "api-approval", pkce: true },
      ...(edit.reviewEntry !== null && { addresses: { reviewEntry: edit.reviewEntry ?? "{as}/review/{sessionId}" } }),
      clients: [{ name: "client", registration: "preregistered", clientId: "client-1" }],
      identities: {
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
        owner: { credential: "${OWNER_TOKEN}" },
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
        ...(edit.grantor && { grantor: { credential: "${GRANTOR_TOKEN}" } }),
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
        ...(edit.second && { secondOwner: { credential: "${SECOND_TOKEN}" } }),
      },
      routes: { ...ROUTES, ...edit.routes },
    },
    secrets: { OWNER_TOKEN, GRANTOR_TOKEN, SECOND_TOKEN },
  };
}

/** A case's own authorization request, with its own PKCE pair. */
function clientRequest(endpoint: string, redirectUri: string, omit: readonly string[] = []) {
  const verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({
    client_id: "client-1",
    redirect_uri: redirectUri,
    response_type: "code",
    state: "case-state",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    authorization_details: JSON.stringify([{ type: "https://pdpp.dev/data-access", source: { id: SOURCE }, streams: [{ name: "notes", fields: ["id"] }] }]),
    client_display: JSON.stringify({ name: "Case client" }),
  });
  for (const name of omit) query.delete(name);
  return { url: `${endpoint}?${query}`, verifier };
}

async function withFamily<T>(faults: Faults, edit: Parameters<typeof runFor>[1], body: (family: ReturnType<typeof authorizationFamilyFromKit>, live: Awaited<ReturnType<typeof product>>, journey: AuthorizationJourney, run: KitRun) => Promise<T>): Promise<T> {
  const live = await product(faults);
  let journey: AuthorizationJourney | undefined;
  try {
    const run = runFor(live.origin, edit);
    journey = await AuthorizationJourney.open(run);
    const family = authorizationFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), run });
    return await body(family, live, journey, run);
  } finally {
    await journey?.close();
    await live.close();
  }
}

const stopsOn = (code: string) => (error: unknown) => {
  assert.ok(error instanceof CaseStop, `a stop, got ${String(error)}`);
  assert.equal(error.outcome.reason.code, code);
  return true;
};

describe("the authorization family for a product whose owner approves by its own routes", () => {
  it("uses the OAuth helper to open, approve and redeem the declared API review", () =>
    withFamily({}, {}, async (family, live) => {
      const client = await oauth(family);
      const response = await client.direct([{
        type: "https://pdpp.dev/data-access",
        source: { id: SOURCE },
        streams: [{ name: "notes", fields: ["id"] }],
      }]);
      assert.equal(response.status, 302);
      assert.match(family.playedEntry?.exchangeOf(response) ?? "", /played in place of a client entry/u);
      assert.equal(live.seen.requests.length, 1);
      const review = await family.review?.(response.headers.get("location") ?? "");
      assert.ok(review);
      const done = await review.finish("approve", review.revision);
      const back = new URL(done.headers.get("location") ?? "");
      const code = back.searchParams.get("code");
      assert.ok(code);
      assert.equal((await client.redeem(code)).status, 200);
      assert.equal(live.seen.decisions[0]?.actor, "owner");
    }));

  it("uses owner intent for the declared API follow without credentialing PAR", () =>
    withFamily({ pushedEntry: true }, {}, async (family, live) => {
      const followIntents: (string | undefined)[] = [];
      const client = await oauth({
        ...family,
        request: (request, intent) => {
          if (new URL(request.url).searchParams.has("request_uri")) followIntents.push(intent);
          return family.request(request, intent);
        },
      });
      const staged = await client.stage([{
        type: "https://pdpp.dev/data-access",
        source: { id: SOURCE },
        streams: [{ name: "notes", fields: ["id"] }],
      }]);
      assert.equal(staged.response.status, 201);
      const opened = await staged.open();
      assert.equal(opened.status, 302);
      assert.deepEqual(followIntents, ["owner"]);
      assert.deepEqual(live.pushedWire, [{ cookie: undefined, authentication: undefined }]);
      assert.equal(live.seen.requests.length, 0, "the pushed handle was not reconstructed as a direct request");
      assert.ok(await family.review?.(opened.headers.get("location") ?? ""));
    }));

  for (const status of [404, 405] as const) {
    it(`keeps the product's native ${status} for an accepted pushed handle`, () =>
      withFamily({ pushedEntry: true, refusedPushedArrival: status }, {}, async (family, live) => {
        const client = await oauth(family);
        const staged = await client.stage([{
          type: "https://pdpp.dev/data-access",
          source: { id: SOURCE },
          streams: [{ name: "notes", fields: ["id"] }],
        }]);
        assert.equal(staged.response.status, 201);
        const opened = await staged.open();
        assert.equal(opened.status, status);
        assert.deepEqual(await opened.json(), { error: "invalid_request" });
        assert.equal(family.playedEntry?.exchangeOf(opened), undefined);
        assert.equal(live.pushedWire.length, 1);
        assert.equal(live.seen.requests.length, 0);
      }));
  }

  it("plays the client's entry on the request route, names it played, and says what it sent", () =>
    withFamily({}, {}, async (family, live, journey) => {
      const asked = clientRequest(`${live.origin}/authorize`, journey.client().redirectUri);
      const entered = await family.request(new Request(asked.url), "owner");
      assert.equal(entered.status, 302);
      assert.equal(entered.headers.get("location"), `${live.origin}/review/s-1`);
      assert.match(family.playedEntry?.exchangeOf(entered) ?? "", /played in place of a client entry/u);
      const sent = family.playedEntry?.sentParameters?.(entered);
      assert.equal(sent?.state, "case-state");
      assert.deepEqual(sent?.client_display, { name: "Case client" });
      assert.deepEqual(live.seen.requests[0]?.client_display, { name: "Case client" });
    }));

  it("reads the review from the routes and hands back the product's redirect, whose code the case redeems itself", () =>
    withFamily({}, {}, async (family, live, journey) => {
      const asked = clientRequest(`${live.origin}/authorize`, journey.client().redirectUri);
      const location = (await family.request(new Request(asked.url), "owner")).headers.get("location") ?? "";
      const review = await family.review?.(location);
      assert.ok(review);
      assert.deepEqual(review.artifact?.streams, [{ name: "notes", fields: ["id"], instance_ids: [] }]);
      const finished = await review.finish("approve", review.revision);
      const back = new URL(finished.headers.get("location") ?? "");
      assert.equal(back.searchParams.get("state"), "case-state");
      const token = await fetch(`${live.origin}/api/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code") ?? "", code_verifier: asked.verifier }).toString(),
      });
      assert.equal(token.status, 200);
    }));

  it("hands the product's refusal of the request to the case as it answered, still named played", () =>
    withFamily({ refusesRequest: true }, {}, async (family, live, journey) => {
      const entered = await family.request(new Request(clientRequest(`${live.origin}/authorize`, journey.client().redirectUri).url), "owner");
      assert.equal(entered.status, 400);
      assert.deepEqual(await entered.clone().json(), { error: "invalid_request", error_description: "refused by the product" });
      assert.ok(family.playedEntry?.exchangeOf(entered));
    }));

  it("does not play a product's own entry, and reads its own review location back to the session", () =>
    withFamily({ ownEntry: true }, {}, async (family, live, journey) => {
      const entered = await family.request(new Request(clientRequest(`${live.origin}/authorize`, journey.client().redirectUri).url), "owner");
      assert.equal(entered.status, 302);
      assert.equal(family.playedEntry?.exchangeOf(entered), undefined);
      assert.equal(live.seen.requests.length, 0);
      const review = await family.review?.(entered.headers.get("location") ?? "");
      assert.equal(review?.revision, "d-1");
    }));

  it("stops on a location that is not the kit's review address, and on a request the route cannot send as built", () =>
    withFamily({}, {}, async (family, live, journey) => {
      await assert.rejects(family.review?.(`${live.origin}/elsewhere/s-1`) ?? Promise.resolve(), stopsOn("control:owner-review"));
      const without = clientRequest(`${live.origin}/authorize`, journey.client().redirectUri, ["code_challenge"]);
      await assert.rejects(family.request(new Request(without.url), "owner"), stopsOn("control:authorization-entry"));
      assert.equal(live.seen.requests.length, 0);
    }));

  it("keeps today's page path when the kit names no review address", () =>
    withFamily({}, { reviewEntry: null }, async (family, _live, _journey, run) => {
      assert.equal(reviewsByRoutes(run), false);
      assert.equal(family.playedEntry, undefined);
    }));
});

describe("the token family for a product whose owner approves by its own routes", () => {
  it("approves with the owner's expiry on the decision route and returns the product's callback", () =>
    withFamily({}, {}, async (_family, live, journey, run) => {
      const tokens = tokensFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), fixture: { fields: ["id"], sourceId: SOURCE, stream: "notes" }, queryBase: `${live.origin}/v1`, run });
      const asked = clientRequest(`${live.origin}/authorize`, journey.client().redirectUri);
      const callback = await tokens.approve?.(asked.url, { expiresAt: "2027-01-01T00:00:00Z" });
      assert.match(callback ?? "", /code=code-s-1/u);
      assert.equal(live.seen.decisions[0]?.body.expires_at, "2027-01-01T00:00:00Z");
    }));

  it("passes the product's refusal of the request through as its answer", () =>
    withFamily({ refusesRequest: true }, {}, async (_family, live, journey, run) => {
      const tokens = tokensFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), fixture: { fields: ["id"], sourceId: SOURCE, stream: "notes" }, queryBase: `${live.origin}/v1`, run });
      await assert.rejects(tokens.approve?.(clientRequest(`${live.origin}/authorize`, journey.client().redirectUri).url) ?? Promise.resolve(), (error: unknown) => error instanceof Error && error.name === "ProductAnswer");
    }));

  it("asks for the grant under the source id the product knows, from the kit's aliases", () =>
    withFamily({}, {}, async (_family, live, journey, run) => {
      const known = "https://registry.example/connectors/notes";
      const aliased = { ...run, parameters: { ...run.parameters, sourceAliases: { [SOURCE]: known } } };
      const fixture = { fields: ["id"], sourceId: SOURCE, stream: "notes" };
      const tokens = tokensFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), fixture, queryBase: `${live.origin}/v1`, run: aliased });
      assert.equal((tokens.ordinaryDetail as { source: { id: string } }).source.id, known);
      const plain = tokensFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), fixture, queryBase: `${live.origin}/v1`, run });
      assert.equal((plain.ordinaryDetail as { source: { id: string } }).source.id, SOURCE);
    }));

  it("names the one instance the grant asks for when the product holds more than one, so the owner is not asked to pick", () =>
    withFamily({}, {}, async (_family, live, journey, run) => {
      const fixture = { fields: ["id"], sourceId: SOURCE, stream: "notes" };
      const streamOf = (detail: unknown) => (detail as { streams: Record<string, unknown>[] }).streams[0];
      const named = tokensFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), fixture: { ...fixture, instanceId: "conn_first" }, queryBase: `${live.origin}/v1`, run });
      assert.deepEqual(streamOf(named.ordinaryDetail)?.instance_ids, ["conn_first"]);
      const single = tokensFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), fixture, queryBase: `${live.origin}/v1`, run });
      assert.equal(streamOf(single.ordinaryDetail)?.instance_ids, undefined);
    }));

  it("asks a pushed grant for the owner's instance only where the case named none", () => {
    const asked = [
      { name: "notes", fields: ["id"], instanceIds: [] },
      { name: "files", fields: ["id"], instanceIds: ["conn_second"] },
    ];
    assert.deepEqual(namingInstance(asked, "conn_first").map(({ instanceIds }) => instanceIds), [["conn_first"], ["conn_second"]]);
    assert.equal(namingInstance(asked, undefined), asked);
  });

  it("offers the movable-clock lifecycle opener the run built, and none when it built none", () =>
    withFamily({}, {}, async (_family, live, journey, run) => {
      const movable = async () => ({ movableClock: { control: "the launcher's clock verb" } }) as never;
      const tokens = tokensFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), fixture: { fields: ["id"], sourceId: SOURCE, stream: "notes" }, queryBase: `${live.origin}/v1`, run, openOwnerLifecycleMovableClock: movable });
      assert.equal(tokens.openOwnerLifecycleMovableClock, movable);
      const plain = tokensFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), fixture: { fields: ["id"], sourceId: SOURCE, stream: "notes" }, queryBase: `${live.origin}/v1`, run });
      assert.equal(plain.openOwnerLifecycleMovableClock, undefined);
    }));

  it("keeps today's expiry stop when the kit names no review address", () =>
    withFamily({}, { reviewEntry: null }, async (_family, live, journey, run) => {
      const tokens = tokensFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), fixture: { fields: ["id"], sourceId: SOURCE, stream: "notes" }, queryBase: `${live.origin}/v1`, run });
      await assert.rejects(tokens.approve?.(`${live.origin}/authorize`, { expiresAt: "2027-01-01T00:00:00Z" }) ?? Promise.resolve(), stopsOn("control:owner-review.set-expiry"));
    }));
});

describe("a representative's approval on the decision route", () => {
  it("is sent as the grantor, and its redirect ends the review", () =>
    withFamily({}, { grantor: true }, async (family, live, journey, run) => {
      const location = (await family.request(new Request(clientRequest(`${live.origin}/authorize`, journey.client().redirectUri).url), "owner")).headers.get("location") ?? "";
      const review = await reviewBySession({ run, sessionId: location.split("/").at(-1) ?? "", choice: { representativeSessions: ["grantor"] } });
      assert.equal(await review.representative?.approve("grantor", review.revision), true);
      assert.deepEqual(review.representative?.events, [{ phase: "approval", session: "grantor" }]);
      assert.equal(live.seen.decisions[0]?.actor, "grantor");
      const finished = await review.finish("approve", review.revision);
      assert.match(finished.headers.get("location") ?? "", /code=code-s-1/u);
      assert.equal(live.seen.decisions.length, 1, "the owner sends no second decision");
    }));

  it("offers the grantor as the authorized session and the second owner as the unauthorized one, only when the kit names both", () =>
    withFamily({}, { grantor: true, second: true }, async (family, live, journey, run) => {
      assert.deepEqual(family.representativeSessions, { authorized: ["grantor"], unauthorized: "secondOwner" });
      assert.equal(authorizationFamilyFromKit({ journey, metadataUrl: journey.metadataUrl(), run: runFor(live.origin, { grantor: true }) }).representativeSessions, undefined);
      assert.equal(run.parameters.identities?.secondOwner !== undefined, true);
    }));

  it("reports an outsider's refused approval as refused, and the owner sends no decision of their own", () =>
    withFamily({}, { grantor: true, second: true }, async (family, live, journey, run) => {
      const location = (await family.request(new Request(clientRequest(`${live.origin}/authorize`, journey.client().redirectUri).url), "owner")).headers.get("location") ?? "";
      const review = await reviewBySession({ run, sessionId: location.split("/").at(-1) ?? "", choice: { representativeSessions: ["secondOwner"] } });
      assert.equal(await review.representative?.approve("secondOwner", review.revision), false);
      const finished = await review.finish("approve", review.revision);
      assert.equal(finished.status, 403);
      assert.deepEqual(live.seen.decisions.map(({ actor }) => actor), ["secondOwner"]);
    }));

  it("reports an outsider's approval the product accepted as accepted", () =>
    withFamily({ outsiderApproves: true }, { grantor: true, second: true }, async (family, live, journey, run) => {
      const location = (await family.request(new Request(clientRequest(`${live.origin}/authorize`, journey.client().redirectUri).url), "owner")).headers.get("location") ?? "";
      const review = await reviewBySession({ run, sessionId: location.split("/").at(-1) ?? "", choice: { representativeSessions: ["secondOwner"] } });
      assert.equal(await review.representative?.approve("secondOwner", review.revision), true);
      assert.equal((await review.finish("approve", review.revision)).status, 302);
    }));

  it("ends no representatives' review that saw no representative decision", () =>
    withFamily({}, { grantor: true }, async (family, live, journey, run) => {
      await family.request(new Request(clientRequest(`${live.origin}/authorize`, journey.client().redirectUri).url), "owner");
      const review = await reviewBySession({ run, sessionId: "s-1", choice: { representativeSessions: ["grantor"] } });
      await assert.rejects(review.finish("approve", review.revision), stopsOn("fixture:representative-review-events"));
    }));

  it("stops when the kit gives the grantor no identity", () =>
    withFamily({}, {}, async (_family, _live, _journey, run) => {
      await assert.rejects(reviewBySession({ run, sessionId: "s-1", choice: { representativeSessions: ["grantor"] } }), stopsOn("control:owner-review.approve-as-grantor"));
    }));

  it("is never the kit's choice: a decision route the kit sends as the grantor is refused", () => {
    const run = runFor("http://127.0.0.1:9", { routes: { reviewDecision: { ...(ROUTES.reviewDecision as RouteTemplate), as: "grantor" } } });
    assert.throws(() => checkRouteRules(run.parameters), /sent as "grantor"/u);
  });

  it("refuses a review address that does not carry the session exactly once", () => {
    assert.throws(() => checkRouteRules(runFor("http://127.0.0.1:9", { reviewEntry: "{as}/review" }).parameters), /reviewEntry/u);
  });
});
