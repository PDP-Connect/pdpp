// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A client's selection request sent on the kit's request route, and the product's answer, handed to the selection cases as
// it was given; and the selection fixture over the suite's seeded source, whose owner reviews, narrows and approves on the
// product's own routes.
//
// Protected risk: a wrong product credited by a request it never received, or by a grant the suite shaped. A field list
// the case left out filled in before the product saw it; a refusal whose error code is not the product's; an owner's
// narrowing applied by the suite instead of read from the grant the product issued; a choice with no route to travel on
// reported as made.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { CaseStop } from "../src/harness/case-stop.ts";
import { selectionMembers } from "../src/harness/journey/selection-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import type { RouteTemplate } from "../src/harness/kit/route-template.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import type { SelectionFixture } from "../src/harness/selection-fixture.ts";
import { SELECTION_EMPTY_STREAMS, seedSelectionSource, selectionDescriptors } from "../src/harness/seed/selection-seed.ts";
import { HttpTargetAdapter } from "../src/targets/http-target.ts";

const OWNER_TOKEN = "owner-token";
const SOURCE = "https://fixture.invalid/source";
const DECLARED = ["id", "title", "body"];

interface Faults {
  /** The product takes a request naming a field its declaration does not have. */
  admitsAnything?: boolean;
  /** The product issues every requested field whatever the owner kept. */
  ignoresChoice?: boolean;
}

interface Detail {
  readonly streams?: readonly { readonly name: string; readonly fields?: readonly string[] }[];
}

async function product(faults: Faults = {}) {
  const seen = { authorize: [] as Record<string, unknown>[], decisions: [] as Record<string, unknown>[] };
  const sessions = new Map<string, { challenge: string; details: readonly Detail[]; kept?: Record<string, { fields?: string[] } | null> }>();
  let next = 0;
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const send = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(value));
      const url = new URL(request.url ?? "/", "http://stand-in");
      const owner = request.headers.authorization === `Bearer ${OWNER_TOKEN}`;
      if (["/api/review", "/api/decide"].includes(url.pathname) && !owner) return send(401, {});
      if (url.pathname === "/api/authorize") {
        const asked = JSON.parse(body) as { code_challenge: string; authorization_details: Detail[] };
        seen.authorize.push(asked as unknown as Record<string, unknown>);
        const undeclared = asked.authorization_details.some((detail) => detail.streams?.some((stream) => stream.fields?.some((field) => !DECLARED.includes(field))));
        if (undeclared && !faults.admitsAnything) return send(400, { error: "invalid_authorization_details" });
        next += 1;
        sessions.set(`s-${next}`, { challenge: asked.code_challenge, details: asked.authorization_details });
        return send(201, { session: `s-${next}` });
      }
      if (url.pathname === "/api/review") {
        const held = sessions.get(url.searchParams.get("session") ?? "");
        if (!held) return send(404, { error: "no_session" });
        const streams = held.details.flatMap((detail) => detail.streams ?? []).map((stream) => ({ name: stream.name, fields: stream.fields ?? DECLARED }));
        return send(200, { digest: `d-${url.searchParams.get("session")}`, source: SOURCE, access_mode: "continuous", streams });
      }
      if (url.pathname === "/api/decide") {
        const decided = JSON.parse(body) as { session: string; digest?: string; choices?: Record<string, { fields?: string[] } | null> };
        seen.decisions.push(decided);
        const held = sessions.get(decided.session);
        if (!held || decided.digest !== `d-${decided.session}`) return response.writeHead(409).end();
        if (decided.choices) held.kept = decided.choices;
        return response.writeHead(302, { location: `http://127.0.0.1:9/callback?code=code-${decided.session}` }).end();
      }
      if (url.pathname === "/api/token") {
        const form = new URLSearchParams(body);
        const session = (form.get("code") ?? "").replace(/^code-/u, "");
        const held = sessions.get(session);
        if (!held || createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url") !== held.challenge) return send(400, { error: "invalid_grant" });
        const streams = held.details
          .flatMap((detail) => detail.streams ?? [])
          .flatMap((stream) => {
            const kept = faults.ignoresChoice || held.kept === undefined ? { fields: stream.fields ?? DECLARED } : held.kept[stream.name];
            return kept ? [{ name: stream.name, fields: kept.fields ?? stream.fields ?? DECLARED }] : [];
          });
        return send(200, { access_token: `at-${session}`, authorization_details: [{ grant: { grant_id: `grt_${session}`, streams } }] });
      }
      return send(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    seen,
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
    },
    returns: { sessionId: "$.session" },
  },
  reviewRead: { method: "GET", url: "{as}/api/review?session={sessionId}", as: "owner", returns: { reviewDigest: "$.digest", streams: "$.streams", source: "$.source", accessMode: "$.access_mode" } },
  reviewDecision: { method: "POST", url: "{as}/api/decide", as: "owner", body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}", choices: "{ownerChoices?}" } },
  tokenExchange: {
    method: "POST",
    url: "{as}/api/token",
    as: "none",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=authorization_code&code={code}&client_id={clientId}&redirect_uri={redirectUri}&code_verifier={codeVerifier}",
  },
};

function runFor(origin: string, routes: Readonly<Record<string, RouteTemplate | undefined>> = {}): KitRun {
  const merged: Record<string, RouteTemplate> = { ...ROUTES };
  for (const [name, route] of Object.entries(routes)) {
    if (route) merged[name] = route;
    else delete merged[name];
  }
  return {
    bases: { as: origin, rs: origin },
    multiInstance: false,
    parameters: {
      authorizationEntry: { flow: "api-approval", pkce: true },
      clients: [{ name: "client", registration: "preregistered", clientId: "client-1" }],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a credential reference as ${NAME}.
      identities: { owner: { credential: "${OWNER_TOKEN}" } },
      routes: merged,
    },
    secrets: { OWNER_TOKEN },
  };
}

it("seeds selection through the complete declaration document route", async () => {
  const { document, streams } = selectionDescriptors();
  const written = streams.length - SELECTION_EMPTY_STREAMS.length;
  const ingestedStreams: string[] = [];
  const sourceId = (document.source as { id: string }).id;
  const declarations: unknown[] = [];
  let legacyCalls = 0;
  let ingested = 0;
  const instances: unknown[] = [];
  let compoundKey: unknown;
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/legacy") {
      legacyCalls++;
      response.writeHead(400).end('{"error":"document_required"}');
    } else if (request.url === "/api/document") {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        const received = JSON.parse(body);
        declarations.push(received);
        const declaration = received.document;
        const complete = Object.keys(received).length === 1 &&
          Array.isArray(declaration?.selection_presets) &&
          declaration.selection_presets.length > 0 &&
          Array.isArray(declaration.streams) &&
          declaration.streams.length === streams.length &&
          declaration.streams.every((stream: { selection?: { fields?: boolean; resources?: boolean } }) =>
            stream.selection?.fields === true && typeof stream.selection.resources === "boolean");
        response.writeHead(complete ? 201 : 400).end("{}");
      });
    } else if (request.url === "/api/ingest" && declarations.length === 1) {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        const sent = JSON.parse(body);
        instances.push(sent.instance);
        if (sent.stream === "fixture_editions") compoundKey = sent.records[0]?.key;
        ingestedStreams.push(sent.stream);
        ingested++;
        response.writeHead(201).end("{}");
      });
    } else if (request.method === "GET" && request.url?.startsWith("/v1/streams/") && ingested === written) {
      // An owner list read: the streams the seed wrote a record into hold one, the stream it left empty holds none.
      const stream = decodeURIComponent(request.url.split("/")[3]?.split("?")[0] ?? "");
      response.setHeader("pdpp-version", "0.1");
      response.end(JSON.stringify({ data: ingestedStreams.includes(stream) ? [{ instance_id: "fixture-instance" }] : [] }));
    } else {
      response.writeHead(404).end("{}");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const run = runFor(origin, {
      declarationSubmit: { method: "POST", url: "{as}/api/legacy", as: "none", body: {} },
      declarationDocumentSubmit: { method: "POST", url: "{as}/api/document", as: "none", body: { document: "{document}" } },
      ingest: { method: "POST", url: "{rs}/api/ingest", as: "none", body: { records: "{records}", instance: "{instanceId}", stream: "{stream}" } },
    });
    const seeded = await seedSelectionSource({
      queryBase: `${origin}/v1`,
      run: { ...run, parameters: { ...run.parameters, sourceAliases: { [sourceId]: "fixture" } } },
    });
    assert.deepEqual(declarations, [{ document }]);
    assert.equal(legacyCalls, 0);
    assert.equal(ingested, written);
    // A kit whose ingest route carries the instance gets one name for every stream of the source.
    assert.deepEqual(instances, Array.from({ length: written }, () => "suite-selection-connection"));
    assert.equal(seeded.instanceId, "fixture-instance");
    // The fixture's date-time stream is declared and left without a record, and the owner's own read observes it empty.
    assert.deepEqual(SELECTION_EMPTY_STREAMS, ["fixture_events"]);
    assert.equal(ingestedStreams.includes("fixture_events"), false);
    assert.equal((await seeded.countRecords("fixture_events")).count, 0);
    assert.equal((await seeded.countRecords("fixture_items")).count, 1);
    // Core §4: fixture_editions declares ["id", "edition"].
    assert.deepEqual(compoundKey, ["Catalogue A", "Second"]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it("seeds selection under a credential minted for the kit's connection, minting before registering", async () => {
  const { document, streams } = selectionDescriptors();
  const written = streams.length - SELECTION_EMPTY_STREAMS.length;
  const sourceId = (document.source as { id: string }).id;
  const seen: string[] = [];
  let ingested = 0;
  // Like a product whose owner credentials are limited to one source: the owner's own credential names another source,
  // so it may mint a credential for this one but registering a connection here needs the minted credential.
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    const auth = request.headers.authorization ?? "";
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      if (request.url === "/api/document") {
        response.writeHead(201).end("{}");
      } else if (decodeURIComponent(request.url ?? "") === "/api/connections/selection:0xowner" && request.method === "PUT") {
        seen.push(`register ${JSON.parse(body).source} as ${auth}`);
        response.writeHead(auth === "Bearer minted" ? 200 : 403).end("{}");
      } else if (request.url === "/api/owner-token" && auth === `Bearer ${OWNER_TOKEN}`) {
        seen.push(`mint ${JSON.parse(body).instance}`);
        response.writeHead(200).end('{"access_token":"minted"}');
      } else if (request.url === "/api/ingest" && auth === "Bearer minted" && JSON.parse(body).instance === "selection:0xowner") {
        ingested++;
        response.writeHead(201).end("{}");
      } else if (request.method === "GET" && request.url?.startsWith("/v1/streams/") && auth === "Bearer minted" && ingested === written) {
        response.end('{"data":[{"instance_id":"selection:0xowner"}]}');
      } else {
        response.writeHead(401).end("{}");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const run = runFor(origin, {
      declarationDocumentSubmit: { method: "POST", url: "{as}/api/document", as: "none", body: { document: "{document}" } },
      instanceRegister: { method: "PUT", url: "{rs}/api/connections/{instanceId}", as: "owner", body: { source: "{sourceAlias}" } },
      ownerTokenMint: { method: "POST", url: "{as}/api/owner-token", as: "owner", body: { instance: "{instanceId}" }, returns: { token: "$.access_token" } },
      ingest: { method: "POST", url: "{rs}/api/ingest", as: "owner", body: { records: "{records}", instance: "{instanceId}" } },
    });
    const parameters = {
      ...run.parameters,
      sourceAliases: { [sourceId]: "fixture" },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a launcher value as ${NAME}.
      connectionAliases: { [sourceId]: "selection:${OWNER_ADDRESS}" },
      // The order this stand-in needs: mint with the owner's credential, then register with the minted one.
      connectionSetup: "mint-first" as const,
    };
    const seeded = await seedSelectionSource({
      queryBase: `${origin}/v1`,
      run: { ...run, parameters, secrets: { ...run.secrets, OWNER_ADDRESS: "0xowner" } },
    });
    assert.deepEqual(seen, ["mint selection:0xowner", "register fixture as Bearer minted"]);
    assert.equal(ingested, written);
    assert.equal(seeded.instanceId, "selection:0xowner");
    // A connection handle naming a launcher value the launcher did not give stops the seed before anything is sent.
    seen.length = 0;
    await assert.rejects(seedSelectionSource({ queryBase: `${origin}/v1`, run: { ...run, parameters } }), /connectionAliases/u);
    assert.deepEqual(seen, []);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

// A stand-in for a product that mints an owner credential for one connection and takes registrations, with the two rules
// a product may hold on their order: a mint only for a connection already registered, or a registration only under the
// credential minted for it.
interface ConnectionRules {
  readonly mintNeedsRegistration?: boolean;
  readonly registerNeedsMinted?: boolean;
}

async function connectionProduct(rules: ConnectionRules, streams: number) {
  const seen: string[] = [];
  let registered = false;
  let ingested = 0;
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    const presented = request.headers.authorization;
    const owner = presented === `Bearer ${OWNER_TOKEN}`;
    const minted = presented === "Bearer minted";
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      if (request.url === "/api/document") {
        response.writeHead(201).end("{}");
      } else if (decodeURIComponent(request.url ?? "") === "/api/connections/selection:0xowner" && request.method === "PUT" && (owner || minted)) {
        seen.push(`register ${JSON.parse(body).source} as ${owner ? "owner" : "minted"}`);
        if (rules.registerNeedsMinted && !minted) {
          response.writeHead(403).end('{"error":"wrong_source"}');
          return;
        }
        registered = true;
        response.writeHead(201).end("{}");
      } else if (request.url === "/api/owner-token" && owner) {
        seen.push(`mint ${JSON.parse(body).instance}`);
        if (rules.mintNeedsRegistration && !registered) {
          response.writeHead(404).end('{"error":"unknown_connection"}');
          return;
        }
        response.writeHead(200).end(JSON.stringify({ access_token: "minted" }));
      } else if (request.url === "/api/ingest" && minted && JSON.parse(body).instance === "selection:0xowner") {
        ingested++;
        response.writeHead(201).end("{}");
      } else if (request.method === "GET" && request.url?.startsWith("/v1/streams/") && minted && ingested === streams) {
        response.end('{"data":[{"instance_id":"selection:0xowner"}]}');
      } else {
        response.writeHead(401).end("{}");
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

describe("the selection seed's connection setup order", () => {
  const orders = {
    "register-first": ["register fixture as owner", "mint selection:0xowner"],
    "mint-first": ["mint selection:0xowner", "register fixture as minted"],
  } as const;
  const products = [
    // The refused step is named by the product's own answer: the mint is the POST, the registration the PUT.
    { name: "mints only for a registered connection", rules: { mintNeedsRegistration: true }, needs: "register-first", method: "POST", code: "unknown_connection" },
    { name: "registers only under the minted credential", rules: { registerNeedsMinted: true }, needs: "mint-first", method: "PUT", code: "wrong_source" },
  ] as const;
  for (const { name, rules, needs, method, code } of products) {
    for (const setup of ["register-first", "mint-first"] as const) {
      const matching = setup === needs;
      it(`${matching ? "seeds" : "names the refused product step"} with ${setup} against a product that ${name}`, async () => {
        const { document, streams } = selectionDescriptors();
        const sourceId = (document.source as { id: string }).id;
        const fake = await connectionProduct(rules, streams.length - SELECTION_EMPTY_STREAMS.length);
        try {
          const run = runFor(fake.origin, {
            declarationDocumentSubmit: { method: "POST", url: "{as}/api/document", as: "none", body: { document: "{document}" } },
            instanceRegister: { method: "PUT", url: "{rs}/api/connections/{instanceId}", as: "owner", body: { source: "{sourceAlias}" } },
            ownerTokenMint: { method: "POST", url: "{as}/api/owner-token", as: "owner", body: { instance: "{instanceId}" }, returns: { token: "$.access_token" } },
            ingest: { method: "POST", url: "{rs}/api/ingest", as: "owner", body: { records: "{records}", instance: "{instanceId}" } },
          });
          const parameters = {
            ...run.parameters,
            sourceAliases: { [sourceId]: "fixture" },
            // biome-ignore lint/suspicious/noTemplateCurlyInString: the contract writes a launcher value as ${NAME}.
            connectionAliases: { [sourceId]: "selection:${OWNER_ADDRESS}" },
            connectionSetup: setup,
          };
          const seeding = seedSelectionSource({ queryBase: `${fake.origin}/v1`, run: { ...run, parameters, secrets: { ...run.secrets, OWNER_ADDRESS: "0xowner" } } });
          if (matching) {
            const seeded = await seeding;
            assert.deepEqual(fake.seen, orders[setup]);
            assert.equal(seeded.instanceId, "selection:0xowner");
          } else {
            await assert.rejects(seeding, (error: unknown) => {
              assert.ok(error instanceof ProductAnswer, String(error));
              assert.equal(error.member, "authorization.seed");
              assert.equal(error.errorCode, code);
              assert.equal((error.exchange as unknown as { request?: { method?: string } }).request?.method, method);
              return true;
            });
            assert.deepEqual(fake.seen, orders[setup].slice(0, 1));
          }
        } finally {
          await fake.close();
        }
      });
    }
  }
});

function membersOf(run: KitRun, seeded: { instanceId: string; writtenAs?: string; countRecords?: NonNullable<SelectionFixture["countRecords"]> } | null = { instanceId: "inst-1" }, introspect?: (token: string) => Promise<{ status: number; body: unknown }>) {
  return selectionMembers({
    ...(introspect && { introspectToken: introspect }),
    run,
    client: () => Promise.resolve({ id: "client-1", redirectUri: "http://127.0.0.1:9/callback" }),
    session: () => Promise.resolve(undefined),
    sourceId: () => Promise.resolve(SOURCE),
    selectionSource: () => Promise.resolve(seeded ?? undefined),
  });
}

async function withMembers<T>(faults: Faults, routes: Readonly<Record<string, RouteTemplate | undefined>>, body: (members: NonNullable<ReturnType<typeof membersOf>>, live: Awaited<ReturnType<typeof product>>) => Promise<T>): Promise<T> {
  const live = await product(faults);
  try {
    const members = membersOf(runFor(live.origin, routes));
    assert.ok(members, "members built from the kit's routes");
    return await body(members, live);
  } finally {
    await live.close();
  }
}

const detailOf = (fields?: readonly string[]) => ({ type: "https://pdpp.dev/data-access", source: { id: SOURCE }, streams: [{ name: "notes", ...(fields && { fields }) }] });

describe("selection requests and the selection fixture on the product's own routes", () => {
  describe("submitSelection", () => {
    it("sends the request as the case wrote it, a missing field list still missing, and returns the product's answer", () =>
      withMembers({}, {}, async (members, live) => {
        const outcome = await members.submitSelection({ streams: [{ name: "notes" }], timeRange: { since: "2026-01-01" } });
        assert.equal(outcome.status, 201);
        assert.equal(outcome.errorCode, undefined);
        const [detail] = live.seen.authorize[0]?.authorization_details as Record<string, unknown>[];
        assert.deepEqual(detail?.source, { id: SOURCE });
        assert.deepEqual(detail?.streams, [{ name: "notes", time_range: { since: "2026-01-01" } }]);
        assert.equal(detail?.retention, undefined);
        assert.ok(outcome.request, "the request as sent");
      }));

    it("passes the product's refusal and its own error code through", () =>
      withMembers({}, {}, async (members) => {
        const outcome = await members.submitSelection({ streams: [{ name: "notes", fields: ["id", "ssn"] }] });
        assert.equal(outcome.status, 400);
        assert.equal(outcome.errorCode, "invalid_authorization_details");
      }));

    it("reports a product that admits an undeclared field as having accepted it", () =>
      withMembers({ admitsAnything: true }, {}, async (members) => {
        const outcome = await members.submitSelection({ streams: [{ name: "notes", fields: ["id", "ssn"] }] });
        assert.equal(outcome.status, 201);
        assert.equal(outcome.errorCode, undefined);
      }));

    it("sends the retention the case asked for with submitRetentionSelection", () =>
      withMembers({}, {}, async (members, live) => {
        await members.submitRetentionSelection({ streams: [{ name: "notes", fields: ["id"] }] }, "P30D");
        const [detail] = live.seen.authorize[0]?.authorization_details as Record<string, unknown>[];
        assert.deepEqual(detail?.retention, { max_duration: "P30D", on_expiry: "delete" });
      }));
  });

  describe("selectionFixture", () => {
    it("carries the owner's count of a stream's records when the seed gives it", () =>
      withMembers({}, {}, async (members) => {
        assert.equal((await members.selectionFixture())?.countRecords, undefined);
        const counted = { instanceId: "inst-1", countRecords: () => Promise.resolve({ count: 0, evidence: [] }) };
        const run = runFor("http://127.0.0.1:9");
        const withCount = membersOf(run, counted);
        const counts = await (await withCount?.selectionFixture())?.countRecords?.("fixture_events");
        assert.deepEqual(counts, { count: 0, evidence: [] });
      }));

    it("carries whose state declaration acceptance is only when the kit states it", () =>
      withMembers({}, {}, async (members) => {
        assert.equal((await members.selectionFixture())?.declarationAcceptance, undefined);
        const stated = { scope: "owner" as const, source: "The product checks acceptance in the owner's review" };
        const run = runFor("http://127.0.0.1:9", {});
        const withAcceptance = membersOf({ ...run, parameters: { ...run.parameters, declarationAcceptance: stated } });
        assert.deepEqual((await withAcceptance?.selectionFixture())?.declarationAcceptance, stated);
      }));

    it("names the client and the seeded instance, and approves the review as shown", () =>
      withMembers({}, {}, async (members, live) => {
        const fixture = await members.selectionFixture();
        assert.ok(fixture);
        assert.equal(fixture.clientId, "client-1");
        assert.equal(fixture.instanceId, "inst-1");
        const staged = await fixture.submit([detailOf(["id", "title"])]);
        assert.equal(staged?.outcome.status, 201);
        const chosen = await staged?.choose?.();
        assert.ok(chosen && "review" in chosen);
        const decision = await chosen.review.approve();
        assert.equal(decision?.outcome.status, 200);
        assert.deepEqual(live.seen.decisions[0]?.choices, undefined);
      }));

    it("carries the product's own answer of which stored instance each client handle names, and none when it gives none", async () => {
      const live = await product({});
      try {
        const asked: string[] = [];
        const answer = (rows: unknown) => (token: string) => {
          asked.push(token);
          return Promise.resolve({ status: 200, body: { active: true, pdpp_instance_bindings: rows } });
        };
        const approved = async (introspect: ReturnType<typeof answer>, writtenAs?: string) => {
          const members = membersOf(runFor(live.origin, {}), { instanceId: "inst-1", ...(writtenAs && { writtenAs }) }, introspect);
          const fixture = await members?.selectionFixture();
          const staged = await fixture?.submit([detailOf(["id", "title"])]);
          const chosen = await staged?.choose?.();
          assert.ok(chosen && "review" in chosen);
          return chosen.review.approve();
        };
        const bound = await approved(answer([{ stream: "notes", instance_id: "handle-1", rs_instance: "inst-1" }, { stream: "notes", instance_id: 3 }]));
        assert.equal(asked.length, 1);
        assert.deepEqual(bound?.instanceBindings?.map(({ authority, clientHandle, clientId, ownerInstanceId, stream }) => ({ authority, clientHandle, clientId, ownerInstanceId, stream })), [
          { authority: "rs-enforcement", clientHandle: "handle-1", clientId: "client-1", ownerInstanceId: "inst-1", stream: "notes" },
        ]);
        assert.equal((await approved(answer(undefined)))?.instanceBindings, undefined);
        // The product states the stored connection by the handle the suite wrote the records under; any other one stays as stated.
        const states = async (stored: string) => (await approved(answer([{ stream: "notes", instance_id: "handle-1", rs_instance: stored }]), "written-1"))?.instanceBindings?.map(({ ownerInstanceId }) => ownerInstanceId);
        assert.deepEqual(await states("written-1"), ["inst-1"]);
        assert.deepEqual(await states("written-2"), ["written-2"]);
      } finally {
        await live.close();
      }
    });

    it("sends the owner's narrowing and reads the grant the product issued", () =>
      withMembers({}, {}, async (members, live) => {
        const fixture = await members.selectionFixture();
        const staged = await fixture?.submit([detailOf(["id", "title", "body"])]);
        const chosen = await staged?.choose?.({ streams: [{ name: "notes", fields: ["id"] }] });
        assert.ok(chosen && "review" in chosen);
        const decision = await chosen.review.approve();
        assert.deepEqual(live.seen.decisions[0]?.choices, { notes: { fields: ["id"] } });
        assert.deepEqual((decision?.issuance?.[0]?.grant as { streams: unknown }).streams, [{ name: "notes", fields: ["id"] }]);
      }));

    it("reports the product's grant, not the owner's choice, when the product ignores the choice", () =>
      withMembers({ ignoresChoice: true }, {}, async (members) => {
        const fixture = await members.selectionFixture();
        const staged = await fixture?.submit([detailOf(["id", "title"])]);
        const chosen = await staged?.choose?.({ streams: [{ name: "notes", fields: ["id"] }] });
        assert.ok(chosen && "review" in chosen);
        const decision = await chosen.review.approve();
        assert.deepEqual((decision?.issuance?.[0]?.grant as { streams: unknown }).streams, [{ name: "notes", fields: ["id", "title"] }]);
      }));

    it("offers no owner choice on a refused request, and none for a proposal no route carries", () =>
      withMembers({}, {}, async (members, live) => {
        const fixture = await members.selectionFixture();
        const refused = await fixture?.submit([detailOf(["ssn"])]);
        assert.equal(refused?.outcome.errorCode, "invalid_authorization_details");
        assert.equal(refused?.choose, undefined);
        const staged = await fixture?.submit([detailOf(["id"])]);
        assert.equal(await staged?.choose?.({ streams: [{ name: "notes" }], proposedRetention: { max_duration: "P1D", on_expiry: "delete" } }), null);
        assert.equal(live.seen.decisions.length, 0);
      }));

    it("stops naming the route when the owner's narrowing has no route to travel on, and decides nothing", () =>
      withMembers({}, { reviewDecision: { ...ROUTES.reviewDecision, body: { session: "{sessionId}", decision: "{decision}", digest: "{reviewDigest?}" } } as RouteTemplate }, async (members, live) => {
        const staged = await (await members.selectionFixture())?.submit([detailOf(["id", "title"])]);
        await assert.rejects(staged?.choose?.({ streams: [{ name: "notes", fields: ["id"] }] }) ?? Promise.resolve(), (error: unknown) => {
          assert.ok(error instanceof CaseStop);
          assert.equal(error.outcome.reason.code, "control:owner-review.narrow");
          return true;
        });
        assert.equal(live.seen.decisions.length, 0);
      }));

    it("is null when the suite seeded no selection source", async () => {
      assert.equal(await membersOf(runFor("http://127.0.0.1:9"), null)?.selectionFixture(), null);
    });
  });

  it("is not offered without the request route, on its own or on the generic target", () => {
    assert.equal(membersOf(runFor("http://127.0.0.1:9", { authorizeRequest: undefined })), undefined);
    const base = { targetId: "t", targetVersion: "1", baseUrl: "http://127.0.0.1:9", roles: ["authorization-server" as const], streams: [], capabilities: { incrementalSync: false, ownerTokens: false, selfExport: false, separatedDeployment: false, singleUseGrants: false, views: false } };
    assert.equal(new HttpTargetAdapter(base).submitSelection, undefined);
    assert.equal(new HttpTargetAdapter({ ...base, kit: runFor("http://127.0.0.1:9", { authorizeRequest: undefined }) }).selectionFixture, undefined);
    const wired = new HttpTargetAdapter({ ...base, kit: runFor("http://127.0.0.1:9") });
    assert.equal(typeof wired.submitSelection, "function");
    assert.equal(typeof wired.submitRetentionSelection, "function");
    assert.equal(typeof wired.selectionFixture, "function");
  });
});

it("lists the stream views at source level only when the kit declares sourceLevelViews", async () => {
  const sourceId = (selectionDescriptors().document.source as { id: string }).id;
  const sent: Array<{ document: { views?: Array<{ id: string }>; streams: Array<{ views?: Array<{ id: string }> }> } }> = [];
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/api/document") {
      let body = "";
      request.setEncoding("utf8");
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => { sent.push(JSON.parse(body)); response.writeHead(201).end("{}"); });
    } else response.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const sourceLevelViews of [false, true]) {
      const run = runFor(origin, { declarationDocumentSubmit: { method: "POST", url: "{as}/api/document", as: "none", body: { document: "{document}" } }, ingest: { method: "POST", url: "{rs}/api/ingest", as: "none", body: { records: "{records}" } } });
      // The seed stops later (no ingest route answers); the declaration it submitted first is what this reads.
      await seedSelectionSource({ queryBase: `${origin}/v1`, run: { ...run, parameters: { ...run.parameters, sourceAliases: { [sourceId]: "fixture" }, sourceLevelViews } } }).catch(() => undefined);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  assert.equal(sent.length, 2);
  const streamViews = [...new Set(sent[1]?.document.streams.flatMap((s) => (s.views ?? []).map((v) => v.id)))];
  assert.ok(streamViews.length > 0);
  assert.equal(sent[0]?.document.views, undefined);
  assert.deepEqual((sent[1]?.document.views ?? []).map((v) => v.id), streamViews);
});

it("gives the second instance's declaration the same source-level views as the run's own", async () => {
  const { declareSelectionSource } = await import("../src/harness/families/flip-auth-privacy.ts");
  const sent: Array<{ document: { views?: unknown[] } }> = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => { sent.push(JSON.parse(body)); response.writeHead(201, { "content-type": "application/json" }).end("{}"); });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const sourceLevelViews of [false, true]) {
      const run = runFor(origin, { declarationDocumentSubmit: { method: "POST", url: "{as}/api/document", as: "none", body: { document: "{document}" } } });
      assert.equal((await declareSelectionSource({ ...run, parameters: { ...run.parameters, sourceLevelViews } })).accepted, true);
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  assert.equal(sent[0]?.document.views, undefined);
  assert.ok((sent[1]?.document.views?.length ?? 0) > 0);
});
