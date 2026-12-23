// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The authorization family the suite builds from a product's parameters sends the suite's requests unchanged, carries
// the owner's session only to the product's own authorization endpoint, hands a product's refusal to the case as the
// product's answer, and never plays an owner choice the product's page tasks do not offer.
//
// Protected risk: a kit steering what the suite asks or where it sends the owner's session; a refusal read as a missing
// input; a decline read as an approval.

import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { authorizationFamilyFromKit } from "../src/harness/families/authorization-from-kit.ts";
import type { AuthorizationJourney } from "../src/harness/journey/authorization-journey.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { OwnerPageRefusal } from "../src/harness/owner-page-notice.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { selectionDescriptors } from "../src/harness/seed/selection-seed.ts";
import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { oauth } from "../src/tests/authorization-family-support.ts";
import { runFor } from "./fixtures/kit-stand-in.ts";

interface Seen {
  readonly cookie: string | undefined;
  readonly method: string;
  readonly path: string;
}

async function listener(withOauth = false) {
  const seen: Seen[] = [];
  let origin = "";
  const server = createServer((request: IncomingMessage, response) => {
    seen.push({ cookie: request.headers.cookie, method: request.method ?? "", path: request.url ?? "" });
    if (withOauth) {
      const address = new URL(request.url ?? "/", origin);
      if (address.pathname === "/.well-known/oauth-authorization-server") {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          pushed_authorization_request_endpoint: `${origin}/par`,
          token_endpoint: `${origin}/token`,
        }));
        return;
      }
      if (address.pathname === "/par") {
        request.resume();
        response.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ request_uri: "urn:fixture:ready", expires_in: 60 }));
        return;
      }
      if (address.pathname === "/authorize" && !request.headers.cookie) {
        const location = address.searchParams.get("prompt") === "none"
          ? "http://127.0.0.1:9/callback?error=login_required"
          : `${origin}/signin`;
        response.writeHead(302, { location }).end();
        return;
      }
    }
    response.writeHead(302, { location: "http://127.0.0.1:9/callback?code=x" }).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { origin, seen, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** A journey that records what the family asked of it; no browser. */
function journeyAt(origin: string, behaviour: Partial<Record<"openReview" | "decide", unknown>> = {}) {
  const asked: { decision?: string; picks?: unknown; callback?: { readonly state: string; readonly redirectUri: string } } = {};
  const journey = {
    authorizationEndpoint: () => `${origin}/authorize`,
    discoveredTokenAddress: () => `${origin}/token`,
    client: () => ({ id: "client-1", redirectUri: "http://127.0.0.1:9/callback" }),
    signedInOwner: () => Promise.resolve({ cookie: "session=owner", origin }),
    lastArrival: () => undefined,
    shownRefusal: () => Promise.resolve({ error: "invalid_request" }),
    openReview: (_location?: string, picks?: unknown, callback?: { readonly state: string; readonly redirectUri: string }) => {
      asked.picks = picks;
      if (callback !== undefined) asked.callback = callback;
      return Promise.resolve(
        behaviour.openReview ?? { outcome: { kind: "awaiting-decision", captures: [{ html: "<p>review</p>", task: "show", url: "u" }], url: "u" }, arrivedBefore: 0 }
      );
    },
    decideOpenReview: (decision: string) => {
      asked.decision = decision;
      const callback = asked.callback;
      const outcome = { kind: "returned", captures: [] };
      if (behaviour.decide !== undefined || callback === undefined) return Promise.resolve(behaviour.decide ?? { outcome });
      const url = new URL(callback.redirectUri);
      url.searchParams.set("error", "access_denied");
      url.searchParams.set("state", callback.state);
      return Promise.resolve({ outcome, arrival: url.searchParams, arrivalUrl: url.href });
    },
  } as unknown as AuthorizationJourney;
  return { journey, asked };
}

describe("the authorization family built from a product's parameters", () => {

  for (const declaresDecision of [false, true]) {
    it(declaresDecision
      ? "declines a refused review on the original session"
      : "names reviewDecision when a refused review cannot be declined", async (t) => {
      const origin = "http://127.0.0.1:1";
      const location = `${origin}/review/session-fixture`;
      const redirectUri = "http://127.0.0.1:9/callback";
      const expected = { state: "fixture-state", redirectUri };
      const { journey } = journeyAt(origin, {
        openReview: { outcome: { kind: "awaiting-decision", ran: [], captures: [], url: location }, arrivedBefore: 0 },
      });
      const base = runFor(origin);
      const run: KitRun = {
        ...base,
        parameters: {
          ...base.parameters,
          addresses: { ...base.parameters.addresses, reviewEntry: "{as}/review/{sessionId}" },
          routes: {
            ...base.parameters.routes,
            reviewRead: { method: "GET", url: "{as}/review/{sessionId}", as: "owner" },
            ...(declaresDecision && {
              reviewDecision: { method: "POST", url: "{as}/decision/{sessionId}", as: "owner", body: { decision: "{decision}" } },
            }),
          },
        },
      };
      const requests: { url: string; method: string; body: unknown }[] = [];
      t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input, init);
        requests.push({ url: request.url, method: request.method, body: request.method === "POST" ? await request.json() : null });
        if (request.url === location) return Response.json({ error: "invalid_request" }, { status: 400 });
        assert.equal(request.url, `${origin}/decision/session-fixture`);
        return new Response(null, { status: 302, headers: { location: `${redirectUri}?error=access_denied&state=${expected.state}` } });
      });
      const family = authorizationFamilyFromKit({
        journey: Object.assign(journey, { ownerSession: () => journey.signedInOwner() }),
        metadataUrl: `${origin}/m`,
        run,
      });
      const observe = family.observeReviewEntry;
      assert.ok(observe);
      if (!declaresDecision) {
        await assert.rejects(() => observe(location, expected), (error: unknown) =>
          error instanceof CaseStop && error.outcome.reason.text.includes("parameters.routes.reviewDecision"));
        assert.deepEqual(requests, [{ url: location, method: "GET", body: null }]);
        return;
      }
      await assert.rejects(() => family.review!(location, undefined, expected), ProductAnswer);
      const returned = await observe(location, expected);
      assert.ok(returned instanceof Response);
      assert.equal(new URL(returned.headers.get("location") ?? "").searchParams.get("error"), "access_denied");
      assert.deepEqual(requests, [
        { url: location, method: "GET", body: null },
        { url: `${origin}/decision/session-fixture`, method: "POST", body: { decision: "deny" } },
      ]);
    });
  }

  it("keeps a recorded client callback without a declared decision route", async () => {
    const origin = "http://127.0.0.1:1";
    const redirectUri = "http://127.0.0.1:9/callback";
    const state = "fixture-state";
    const arrival = new URLSearchParams({ state, error: "invalid_authorization_details" });
    const { journey, asked } = journeyAt(origin, {
      openReview: { outcome: { kind: "returned", captures: [] }, arrival },
    });
    const base = runFor(origin);
    const routes = { ...base.parameters.routes };
    delete routes.reviewDecision;
    const run = { ...base, parameters: { ...base.parameters, routes } };
    const family = authorizationFamilyFromKit({ journey, metadataUrl: `${origin}/m`, run });
    const result = await family.observeReviewEntry?.(`${origin}/review`, { state, redirectUri });
    assert.ok(result instanceof Response);
    assert.equal(result.headers.get("location"), `${redirectUri}?${arrival}`);
    assert.equal(asked.decision, undefined);
  });

  it("carries a session for ordinary direct OAuth entry, but not PAR or signed-out probes", async () => {
    const product = await listener(true);
    try {
      const { journey } = journeyAt(product.origin);
      const metadataUrl = `${product.origin}/.well-known/oauth-authorization-server`;
      const family = authorizationFamilyFromKit({ journey, metadataUrl });
      const client = await oauth({ ...family, metadataIssuer: product.origin });
      const owner = await client.direct([]);
      assert.equal(new URL(owner.headers.get("location") ?? "").searchParams.get("code"), "x");
      const staged = await client.stage([], {}, true);
      assert.equal(staged.response.status, 201);
      assert.equal((await staged.open()).headers.get("location"), `${product.origin}/signin`);
      const quiet = await client.direct([], { prompt: "none" }, undefined, "signed-out");
      assert.equal(new URL(quiet.headers.get("location") ?? "").searchParams.get("error"), "login_required");
      const wire = product.seen.slice(1).map(({ method, path, cookie }) => [method, new URL(path, product.origin).pathname, cookie]);
      assert.deepEqual(wire, [
        ["GET", "/authorize", "session=owner"],
        ["POST", "/par", undefined],
        ["GET", "/authorize", undefined],
        ["GET", "/authorize", undefined],
      ]);
    } finally {
      await product.close();
    }
  });

  it("sends the owner's session to the product's authorization endpoint only, and nothing else carries it", async () => {
    const product = await listener();
    const elsewhere = await listener();
    try {
      const { journey } = journeyAt(product.origin);
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${product.origin}/m` });
      await family.request(new Request(`${product.origin}/authorize?client_id=c`), "owner");
      await family.request(new Request(`${product.origin}/par`, { method: "POST", body: "a=b" }), "owner");
      await family.request(new Request(`${product.origin}/other`), "owner");
      await family.request(new Request(`${elsewhere.origin}/authorize?client_id=c`), "owner");
      assert.equal(product.seen[0]?.cookie, "session=owner");
      assert.equal(product.seen[1]?.cookie, undefined, "a push is a back-channel request and carries no browser session");
      assert.equal(product.seen[2]?.cookie, undefined, "only the authorization endpoint receives the session");
      assert.equal(elsewhere.seen[0]?.cookie, undefined, "an address that is not the product's origin never receives it");
    } finally {
      await product.close();
      await elsewhere.close();
    }
  });

  it("hands the case the product's introspection answer itself, not the exchange wrapper around it", async () => {
    const { journey } = journeyAt("http://127.0.0.1:1");
    const answer = { active: true, grant_id: "grt_1" };
    const family = authorizationFamilyFromKit({
      journey,
      metadataUrl: "http://127.0.0.1:1/m",
      introspect: () => Promise.resolve({ status: 200, body: answer }),
    });
    assert.deepEqual(await family.introspect?.("tok"), answer);
  });

  it("stops at the owner choice the page tasks cannot play, before it sends or opens anything", async () => {
    const { journey } = journeyAt("http://127.0.0.1:1");
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m" });
    await assert.rejects(
      () => family.review?.("http://127.0.0.1:1/consent", { streams: { s: null } }) ?? Promise.resolve(),
      (error: unknown) => error instanceof CaseStop
    );
  });

  it("opens the review with the accounts the owner picks, so the page's account step is played before the review", async () => {
    const { journey, asked } = journeyAt("http://127.0.0.1:1");
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m" });
    await family.review?.("http://127.0.0.1:1/consent", { streams: { s: { instanceIds: ["a", "b"] } } });
    assert.deepEqual(asked.picks, [
      { stream: "s", instance: "a" },
      { stream: "s", instance: "b" },
    ]);
    await family.review?.("http://127.0.0.1:1/consent");
    assert.equal(asked.picks, undefined, "a review with no pick asks for none");
  });

  it("hands the case the product's page refusal of several picked accounts as the product's answer", async () => {
    const stuck = { outcome: { kind: "stuck", captures: [], url: "u", reason: "the page shows pdpp-consent-fatal" } };
    const { journey } = journeyAt("http://127.0.0.1:1", { decide: stuck });
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m" });
    const review = await family.review?.("http://127.0.0.1:1/consent", { streams: { s: { instanceIds: ["a", "b"] } } });
    await assert.rejects(
      () => review?.finish("approve", "") ?? Promise.resolve(),
      (error: unknown) => error instanceof OwnerPageRefusal && /code invalid_request/u.test(error.message)
    );
    const one = await family.review?.("http://127.0.0.1:1/consent", { streams: { s: { instanceIds: ["a"] } } });
    await assert.rejects(() => one?.finish("approve", "") ?? Promise.resolve(), (error: unknown) => error instanceof CaseStop, "one pick is not a fan-in refusal");
  });

  it("hands the product's refusal on its page to the case as the product's answer", async () => {
    const { journey } = journeyAt("http://127.0.0.1:1", { openReview: { outcome: { kind: "stuck", captures: [], url: "u", reason: "r" }, arrivedBefore: 0 } });
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m" });
    await assert.rejects(
      () => family.review?.("http://127.0.0.1:1/consent") ?? Promise.resolve(),
      (error: unknown) => error instanceof OwnerPageRefusal && /code invalid_request/u.test(error.message)
    );
  });

  it("hands the case the statements the kit's show task captured from the final review, tagged by the kit's wording", async () => {
    const awaiting = {
      kind: "awaiting-decision",
      captures: [{ html: "<p>review</p>", task: "show", url: "u" }],
      url: "u",
      ran: [{ task: "show", captured: { held: { found: true, text: "You can ask for deletion at any time." } } }],
    };
    const { journey } = journeyAt("http://127.0.0.1:1", { openReview: { outcome: awaiting, arrivedBefore: 0 } });
    const run = { bases: {}, multiInstance: false, secrets: {}, parameters: { disclosure: { regions: ["held"], language: "en", facets: { "deletion-any-time": ["ask for deletion"] } } } };
    const read = await authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m", run }).review?.("http://127.0.0.1:1/consent");
    assert.deepEqual(read?.disclosureStatements, [{ facet: "deletion-any-time", language: "en", text: "You can ask for deletion at any time." }]);
    // Without a declaration the family reads none, so the case still stops naming the missing observation.
    const bare = await authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m" }).review?.("http://127.0.0.1:1/consent");
    assert.equal(bare?.disclosureStatements, undefined);
  });

  it("plays a decline as a decline and returns the redirect the product sent, error included", async () => {
    const { journey, asked } = journeyAt("http://127.0.0.1:1");
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m" });
    const expected = { state: "fixture-decline", redirectUri: family.client.redirectUri };
    const review = await family.review?.("http://127.0.0.1:1/consent", undefined, expected);
    const reply = await review?.finish("decline", "");
    assert.deepEqual(asked.callback, expected);
    assert.equal(reply?.headers.get("location"), `${expected.redirectUri}?error=access_denied&state=fixture-decline`);
    assert.equal(asked.decision, "deny");
    assert.equal(reply?.status, 302);
    const callback = new URL(reply?.headers.get("location") ?? "");
    assert.equal(callback.searchParams.get("error"), "access_denied");
    assert.equal(callback.searchParams.get("code"), null);
  });

  it("sends a pushed request's arrival at the authorization endpoint without the owner's session", async () => {
    const product = await listener();
    try {
      const { journey } = journeyAt(product.origin);
      const run = { bases: {}, multiInstance: false, secrets: {}, parameters: { authorizationEntry: { flow: "pushed-authorization-request" } } } as unknown as KitRun;
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${product.origin}/m`, run });
      await family.request(new Request(`${product.origin}/authorize?request_uri=r&client_id=c`));
      assert.equal(product.seen[0]?.cookie, undefined);
    } finally {
      await product.close();
    }
  });

  it("sends the session to an authorization endpoint on another declared origin than the issuer's, where it was opened", async () => {
    const account = await listener();
    const issuer = await listener();
    try {
      // The issuer publishes metadata on its own origin; the owner signs in, and is asked, on the account origin.
      const { journey } = journeyAt(account.origin);
      const family = authorizationFamilyFromKit({ journey, metadataUrl: `${issuer.origin}/.well-known/oauth-authorization-server` });
      await family.request(new Request(`${account.origin}/authorize?client_id=c`), "owner");
      assert.equal(account.seen[0]?.cookie, "session=owner");
    } finally {
      await account.close();
      await issuer.close();
    }
  });

  it("keeps the session from an authorization endpoint on an origin other than the one it was opened on", async () => {
    const product = await listener();
    try {
      const { journey } = journeyAt(product.origin);
      const opened = { ...journey, signedInOwner: () => Promise.resolve({ cookie: "session=owner", origin: "http://127.0.0.1:1" }) } as AuthorizationJourney;
      const family = authorizationFamilyFromKit({ journey: opened, metadataUrl: `${product.origin}/m` });
      await family.request(new Request(`${product.origin}/authorize?client_id=c`), "owner");
      assert.equal(product.seen[0]?.cookie, undefined, "a session goes back only to the origin it was opened on");
    } finally {
      await product.close();
    }
  });

  it("raises the product's own answer to seeding at every request instead of judging a source it never held", async () => {
    const { journey } = journeyAt("http://127.0.0.1:1");
    const refusal = new ProductAnswer("authorization.declare", { status: 400 });
    const family = authorizationFamilyFromKit({
      journey,
      metadataUrl: "http://127.0.0.1:1/m",
      selection: { failure: refusal },
    });
    await assert.rejects(() => family.request(new Request("http://127.0.0.1:1/authorize")), (error: unknown) => error === refusal);
  });
});

describe("the suite's authorization fixture source", () => {
  it("is declared with its views, presets and consent-time fields as the cases ask for them", () => {
    const { document, streams } = selectionDescriptors();
    const main = streams.find(({ name }) => name === SELECTION_FIXTURE.stream);
    assert.deepEqual(main?.views, [{ id: "summary", label: "Fixture view summary", fields: [SELECTION_FIXTURE.minimum] }]);
    assert.equal(main?.consentTimeField, SELECTION_FIXTURE.timeField);
    assert.deepEqual((main?.properties[SELECTION_FIXTURE.timeField] as { format?: string }).format, SELECTION_FIXTURE.timeFieldFormat);
    assert.deepEqual((document.selection_presets as { id: string }[]).map(({ id }) => id), ["basic"]);
    assert.equal((document.source as { id: string }).id, SELECTION_FIXTURE.source);
  });
});

describe("the product's own declaration admission, over the kit's document route", () => {
  const DOCUMENT = { declaration_version: "v1", source: { id: "urn:test", kind: "connector" } };
  async function admitting(answer: (body: string) => { status: number; body: unknown }) {
    const server = createServer((request, response) => {
      let text = "";
      request.on("data", (chunk) => (text += chunk));
      request.on("end", () => {
        const { status, body } = answer(text);
        response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const base = runFor(origin);
    const route = { method: "POST", url: "{rs}/declarations", as: "owner", body: "{document}", returns: { declarationVersion: "$.version", retainedDigest: "$.digest" } };
    const run = { ...base, parameters: { ...base.parameters, routes: { ...base.parameters.routes, declarationDocumentSubmit: route } } } as typeof base;
    const { journey } = journeyAt(origin);
    return { family: authorizationFamilyFromKit({ journey, metadataUrl: `${origin}/m`, run }), close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
  }

  it("classes the product's answer: accepted, refused with its code, and no decision at all", async () => {
    const product = await admitting((body) => {
      const { declaration_version: version } = JSON.parse(body) as { declaration_version: string };
      if (version === "v1") return { status: 200, body: { version, digest: "a".repeat(64) } };
      if (version === "bad") return { status: 400, body: { error: "invalid_document" } };
      return { status: 401, body: { error: "unauthorized" } };
    });
    try {
      const declarations = product.family.declarations;
      assert.equal(await declarations?.admit(DOCUMENT), "accepted");
      assert.equal(await declarations?.admit({ ...DOCUMENT, declaration_version: "bad" }), "rejected");
      assert.equal(await declarations?.admit({ ...DOCUMENT, declaration_version: "x" }), "violation", "a refused credential says nothing about the document");
      const submitted = await declarations?.submit?.(DOCUMENT);
      assert.equal(submitted?.decisionSource, "decoded-admission");
      assert.equal(submitted?.retainedDigest, "a".repeat(64));
    } finally {
      await product.close();
    }
  });

  it("broken twin: a family built with no document route has no admission, and stops naming the control", async () => {
    const { journey } = journeyAt("http://127.0.0.1:1");
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m", run: runFor("http://127.0.0.1:1") });
    assert.equal(family.declarations, undefined);
  });
});

describe("whose state declaration acceptance is", () => {
  it("is the product's own statement in its parameters, and absent when the kit states none", () => {
    const { journey } = journeyAt("http://127.0.0.1:1");
    const run = runFor("http://127.0.0.1:1");
    const stated = { scope: "owner" as const, source: "The product checks acceptance in the owner's review" };
    assert.deepEqual(authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m", run: { ...run, parameters: { ...run.parameters, declarationAcceptance: stated } } }).declarationAcceptance, stated);
    assert.equal(authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m", run }).declarationAcceptance, undefined);
  });
});

describe("the client-visible status channels", () => {
  it("are the product's own inventory from its parameters, and absent when the kit states none", () => {
    const { journey } = journeyAt("http://127.0.0.1:1");
    const run = runFor("http://127.0.0.1:1");
    const inventory = { source: "The route registry lists no status route", channels: [] };
    const family = (parameters: Record<string, unknown>) => authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m", run: { ...run, parameters: { ...run.parameters, ...parameters } } });
    assert.deepEqual(family({ privacyStatusChannels: inventory }).privacyStatusChannels, inventory);
    assert.equal(family({}).privacyStatusChannels, undefined);
  });

  it("hands the case the introspection body itself, not the status wrapped around it (AS-51d reads the grant rows from it)", async () => {
    const { journey } = journeyAt("http://127.0.0.1:1");
    const body = { active: true, authorization_details: [{ grant: { streams: [{ required_fields: ["id"] }] } }] };
    const family = authorizationFamilyFromKit({ journey, metadataUrl: "http://127.0.0.1:1/m", introspect: async () => ({ status: 200, body }) });
    assert.deepEqual(await family.introspect?.("t"), body);
  });
});

describe("the page a sign-in redirect returns to", () => {
  it("is the owner's review address, not the sign-in page", async () => {
    const { pageToReturnTo } = await import("../src/harness/families/authorization-from-kit.ts");
    assert.equal(
      pageToReturnTo("http://127.0.0.1:1/login?next=%2Fpdpp%2Fauthorize%3Fclient_id%3Dc%26request_uri%3Du"),
      "http://127.0.0.1:1/pdpp/authorize?client_id=c&request_uri=u"
    );
    assert.equal(pageToReturnTo("http://127.0.0.1:1/login?next=https%3A%2F%2Felsewhere.example%2Fx"), "http://127.0.0.1:1/login?next=https%3A%2F%2Felsewhere.example%2Fx");
    assert.equal(pageToReturnTo("http://127.0.0.1:1/pdpp/authorize?request_uri=u"), "http://127.0.0.1:1/pdpp/authorize?request_uri=u");
  });
});
