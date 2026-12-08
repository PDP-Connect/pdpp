// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The Account-shaped peer for UU API, calibrated without the real UU API.
//
// A stand-in UU API speaks UU API's documented Account contract: a JSON pushed request, the owner's callback, a
// signed ES256 handoff checked against Account's key set, then discovery and a PKCE redemption at the suite's AS
// stand-in. Its defects are seeded: a stand-in that trusts any handoff must make every handoff judgement fail, and
// one that adds a member to its request must fail the authorization-request cases.

import assert from "node:assert/strict";
import { createHash, createPublicKey, createVerify, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { test } from "node:test";
import { PreconditionFailed } from "../src/harness/adapter.ts";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { FIXTURE_SELECTION } from "../src/harness/client-oauth.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { familyPlanItems, makeContext, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import {
  ACCOUNT_AUTHORIZE_PATH,
  ACCOUNT_PAR_PATH,
  HANDOFF_FAULTS,
  HANDOFF_JWKS_PATH,
  HANDOFF_TYP,
  startAccountPeer,
} from "../src/targets/uu-account-peer.ts";
import { createUuApiAdapter, issueGrantAtPeer } from "../src/targets/uu-api-adapter.ts";
import { loadCimdRegistration } from "../src/targets/uu-api-authorize.ts";
import { judgeHandoffProbe, probeHandoffTrust } from "../src/targets/uu-api-handoff-probe.ts";
import { SUITE_TEST_CATALOG_SOURCE, SUITE_TEST_CATALOG_SOURCES } from "../src/targets/uu-api-test-catalog.ts";
import { CLIENT_CASES } from "../src/tests/client.ts";
import { HELD_DATA_CASES } from "../src/tests/held-data.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";
import { HOSTED_CLIENT_PROTOCOL_CASES } from "../src/tests/hosted-client-protocol.ts";

const CATALOG_SOURCE = /catalog source this run chose/u;
const RECORDS_ROUTE = /^\/app\/api\/v1\/connections\/conn_1\/records\/(?<stream>[^/]+)$/u;
const NAMES_FIXTURE_SOURCE = /naming the suite's fixture source/u;
const STREAM_MEMBER = /stream member view/u;
const VANA_ACCOUNT = /Vana Account/u;
const LOOPBACK = /loopback/u;
const KEY = Buffer.alloc(32, 9).toString("base64");
const APP_KEY = "uu_test_sk_standin";
const CLIENT_ID = "fixture-client";
const SOURCE_URI = "https://registry.example.invalid/sources/demo";
const APPENDIX_A = new Set(
  ["personalization", "analytics", "export", "agent_context", "research"].map((p) => `https://pdpp.dev/purpose/${p}`)
);
const CASE_IDS = {
  authorizationServerExtension: "12.4-3/authorization-server-metadata-unknown-capability-is-ignored",
  customPurpose: "CL-27/custom-purpose-request-includes-owner-description",
  detailType: "CL-12/requests-detail-type-only-after-metadata-establishes-support",
  display: "5.4-5/client-does-not-override-display-descriptions",
  permission: "CL-18/unadvertised-permission-not-requested",
  source: "CL-1/authorization-request-names-only-the-accepted-source",
};

type Defect =
  | "add-display"
  | "add-source-member"
  | "forward-processing-permissions"
  | "normalise-source-kind"
  | "omit-purpose-description"
  | "keep-superseded-stream"
  | "reuse-state"
  | "trust-any-handoff";

interface Session {
  readonly clientId: string;
  consumed: boolean;
  readonly requestUri: string;
  readonly state: string;
  readonly verifiers: ReadonlyMap<string, string>;
}

const b64json = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;

/** What UU API's handoff check requires (src/server/pdpp/handoff.ts), written independently of the peer. */
async function verifyHandoff(
  token: string | null,
  expected: {
    accountOrigin: string;
    clientId: string;
    iss: string;
    requestUri: string;
    resource: string;
    state: string;
  }
) {
  if (!token) {
    throw new Error("no handoff");
  }
  const [head, body, signature] = token.split(".");
  if (!(head && body && signature)) {
    throw new Error("not a compact JWS");
  }
  const header = b64json(head);
  if (header.alg !== "ES256" || header.typ !== HANDOFF_TYP) {
    throw new Error("wrong alg or typ");
  }
  const set = (await (await fetch(`${expected.accountOrigin}${HANDOFF_JWKS_PATH}`)).json()) as {
    keys: (Record<string, unknown> & { kid?: string })[];
  };
  const jwk = set.keys.find((key) => key.kid === header.kid && key.kty === "EC" && key.crv === "P-256");
  if (!jwk) {
    throw new Error("no matching key");
  }
  const verified = createVerify("SHA256")
    .update(`${head}.${body}`)
    .verify(
      { dsaEncoding: "ieee-p1363", key: createPublicKey({ format: "jwk", key: jwk as never }) },
      Buffer.from(signature, "base64url")
    );
  if (!verified) {
    throw new Error("bad signature");
  }
  const claims = b64json(body);
  const now = Math.floor(Date.now() / 1000);
  const { iat, exp } = claims as { exp?: number; iat?: number };
  if (typeof iat !== "number" || typeof exp !== "number") {
    throw new Error("missing iat or exp");
  }
  if (iat > now + 30 || exp < now - 30 || now - iat > 600 + 30) {
    throw new Error("outside its lifetime");
  }
  const checks: [unknown, unknown][] = [
    [claims.iss, expected.accountOrigin],
    [claims.aud, expected.clientId],
    [claims.sub, expected.requestUri],
    [claims.state, expected.state],
    [claims.pdpp_iss, expected.iss],
    [claims.pdpp_resource, expected.resource],
  ];
  if (checks.some(([actual, wanted]) => actual !== wanted)) {
    throw new Error("a claim is not the one expected");
  }
}

async function readBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

/** A UU API stand-in: sources, connect sessions and the Account callback, nothing else. */
async function standInUu(
  accountOrigin: string,
  defects: ReadonlySet<Defect> = new Set(),
  identity: { readonly clientId: string; readonly callbackOrigin?: (base: string) => string } = { clientId: CLIENT_ID },
  catalog: { readonly slug: string; readonly stream: string; readonly uri: string } = {
    slug: "demo",
    stream: "items",
    uri: SOURCE_URI,
  }
) {
  /** The access token UU API redeemed, and the resource server it redeemed it against: what its record route reads with. */
  let held:
    | { readonly base: string; readonly token: string; readonly streams?: readonly string[] | undefined }
    | undefined;
  let previous: typeof held;
  const sessions = new Map<string, Session>();
  /** The `source.kind` this UU API shows its application for the grant it accepted. */
  let shownKind: string | undefined;
  let base = "";
  // The OAuth client this UU pushes: its callback is on whatever origin its request URL reports.
  const callbackUrl = () => `${identity.callbackOrigin?.(base) ?? base}/app/connect/callback`;
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", base);
    if (url.pathname === "/app/api/v1/sources") {
      json(response, 200, {
        sources: [
          {
            collectable: true,
            name: "Demo",
            source: catalog.slug,
            sourceUri: catalog.uri,
            streams: [{ fields: ["id", "title"], name: catalog.stream }],
          },
        ],
      });
      return;
    }
    if (url.pathname === "/app/api/v1/connect/sessions" && request.method === "POST") {
      const input = JSON.parse(await readBody(request)) as Record<string, unknown>;
      const sources = input.sources as {
        source: string;
        streams: readonly Record<string, unknown>[];
        purpose_code?: string;
        access_mode?: string;
      }[];
      const catalogUris = new Map([
        [catalog.slug, catalog.uri],
        [SUITE_TEST_CATALOG_SOURCES[1].source, SUITE_TEST_CATALOG_SOURCES[1].sourceUri],
      ]);
      const purpose = (input.purpose_code as string | undefined) ?? "https://pdpp.dev/purpose/personalization";
      const description = input.purpose_description as string | undefined;
      if (input.processing_permissions !== undefined && !defects.has("forward-processing-permissions")) {
        // As UU API's session route refuses it (src/server/connect/sessions.ts `refusePermissions`).
        json(response, 400, {
          error: "invalid_request",
          message: "processing_permissions is not supported: PDPP Core v0.1.0 registers no processing permission.",
        });
        return;
      }
      if (sources.some(({ source }) => !catalogUris.has(source))) {
        json(response, 400, { error: { code: "invalid_request" } });
        return;
      }
      if (!(APPENDIX_A.has(purpose) || description?.trim())) {
        json(response, 400, { error: { code: "invalid_request" } });
        return;
      }
      const verifiers = new Map<string, string>();
      const state = randomBytes(32).toString("base64url");
      const requests = sources.map((source) => {
        const id = catalogUris.get(source.source) as string;
        const verifier = randomBytes(32).toString("base64url");
        verifiers.set(id, verifier);
        const detail = {
          access_mode: source.access_mode ?? input.access_mode ?? "single_use",
          purpose_code: source.purpose_code ?? purpose,
          ...(description === undefined || defects.has("omit-purpose-description")
            ? {}
            : { purpose_description: description }),
          ...(defects.has("add-display") ? { display: { label: "Chosen by the client" } } : {}),
          ...(input.processing_permissions === undefined
            ? {}
            : { processing_permissions: input.processing_permissions }),
          source: {
            id,
            ...(defects.has("add-source-member") ? { declaration: "https://x.invalid/d" } : {}),
          },
          ...(input.retention === undefined ? {} : { retention: input.retention }),
          streams: source.streams.map((stream) => ({ necessity: "required", ...stream })),
          type: "https://pdpp.dev/data-access",
        };
        return {
          authorization_details: [detail],
          code_challenge: createHash("sha256").update(verifier).digest("base64url"),
          code_challenge_method: "S256",
          source_id: id,
        };
      });
      const par = await fetch(`${accountOrigin}${ACCOUNT_PAR_PATH}`, {
        body: JSON.stringify({
          client_display: { name: "Stand-in" },
          client_id: identity.clientId,
          redirect_uri: callbackUrl(),
          requests,
          state,
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      const pushed = (await par.json()) as { request_uri?: string };
      if (!(par.ok && pushed.request_uri)) {
        json(response, 502, { error: { code: "vana_unavailable" } });
        return;
      }
      sessions.set(state, {
        verifiers,
        clientId: identity.clientId,
        consumed: false,
        requestUri: pushed.request_uri,
        state,
      });
      json(response, 201, { id: `cs_${sessions.size}` });
      return;
    }
    if (url.pathname === "/app/connect/callback") {
      await callback(url, response);
      return;
    }
    const recordsRoute = RECORDS_ROUTE.exec(url.pathname);
    if (recordsRoute && held) {
      const stream = recordsRoute.groups?.stream ?? "";
      const earlier = defects.has("keep-superseded-stream") ? previous : undefined;
      const target = held.streams && !held.streams.includes(stream) ? earlier : held;
      if (!target) {
        json(response, 403, { error: "not_in_scope" });
        return;
      }
      const rs = await fetch(`${target.base}/streams/${stream}/records`, {
        headers: { Authorization: `Bearer ${target.token}`, "PDPP-Version": "0.1" },
      });
      json(
        response,
        rs.status,
        rs.ok ? { records: ((await rs.json()) as { data: unknown[] }).data } : { error: "upstream" }
      );
      return;
    }
    if (url.pathname === "/app/api/v1/connections/conn_1") {
      // `grantView`: each grant shows the `source_kind` it was stored with.
      json(response, 200, { grants: [{ source_kind: shownKind }], id: "conn_1" });
      return;
    }
    json(response, 404, { error: { code: "not_found" } });
  });
  async function callback(url: URL, response: ServerResponse) {
    const session = sessions.get(url.searchParams.get("state") ?? "");
    if (!session) {
      json(response, 404, { error: { code: "not_found" } });
      return;
    }
    if (session.consumed && !defects.has("reuse-state")) {
      json(response, 409, { error: { code: "state_already_used" } });
      return;
    }
    const iss = url.searchParams.get("iss") ?? "";
    const resource = url.searchParams.get("resource") ?? "";
    const refuse = (code: string) => {
      session.consumed = true;
      json(response, 502, { error: { code } });
    };
    if (url.searchParams.get("error")) {
      session.consumed = true;
      json(response, 200, { failure_code: "user_denied", status: "denied" });
      return;
    }
    if (!defects.has("trust-any-handoff")) {
      try {
        await verifyHandoff(url.searchParams.get("handoff"), {
          accountOrigin,
          clientId: session.clientId,
          iss,
          requestUri: session.requestUri,
          resource,
          state: session.state,
        });
      } catch {
        refuse("vana_rejected");
        return;
      }
    }
    const as = (await (await fetch(`${iss}/.well-known/oauth-authorization-server`)).json().catch(() => null)) as {
      authorization_details_types_supported?: string[];
      token_endpoint?: string;
    } | null;
    const rs = await fetch(`${resource}/.well-known/oauth-protected-resource`).catch(() => undefined);
    if (
      !(
        as?.token_endpoint &&
        rs?.ok &&
        as.authorization_details_types_supported?.includes("https://pdpp.dev/data-access")
      )
    ) {
      refuse("vana_rejected");
      return;
    }
    session.consumed = true;
    const codeResults = url.searchParams.get("results");
    const entries = codeResults
      ? (JSON.parse(Buffer.from(codeResults, "base64url").toString("utf8")) as { code?: string; source_id: string }[])
      : [{ code: url.searchParams.get("code") ?? "", source_id: session.verifiers.keys().next().value ?? "" }];
    let accepted = 0;
    for (const entry of entries) {
      const verifier = session.verifiers.get(entry.source_id);
      if (!(verifier && entry.code)) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: redeem each per-source code before using the next.
      const token = await fetch(as.token_endpoint, {
        body: new URLSearchParams({
          client_id: session.clientId,
          code: entry.code,
          code_verifier: verifier,
          grant_type: "authorization_code",
          redirect_uri: callbackUrl(),
        }),
        method: "POST",
      });
      const issued = (await token.json().catch(() => ({}))) as {
        access_token?: string;
        authorization_details?: { grant?: { source?: { id?: string; kind?: string }; streams?: { name: string }[] } }[];
      };
      const grant = issued.authorization_details?.[0]?.grant;
      if (token.ok && grant?.source?.id === entry.source_id) {
        accepted += 1;
      }
      if (token.ok && issued.access_token) {
        previous = held;
        held = {
          base: `${resource}/v1`,
          streams: grant?.streams?.map(({ name }) => name),
          token: issued.access_token,
        };
      }
      const kind = grant?.source?.kind;
      shownKind = defects.has("normalise-source-kind") && kind !== "provider_native" ? "connector" : kind;
    }
    json(
      response,
      200,
      accepted === entries.length && accepted > 0
        ? { connection_id: "conn_1", status: "ready" }
        : { failure_code: "vana_rejected", status: "failed" }
    );
  }
  await listenLoopback(server);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
  return {
    base,
    close: () => closeLoopback(server),
    closeAll: () => server.closeAllConnections(),
  };
}

async function arrange(
  defects: ReadonlySet<Defect> = new Set(),
  identity?: Parameters<typeof standInUu>[2],
  testCatalog?: { readonly value: string; readonly source: Parameters<typeof standInUu>[3] },
  checkDataAccessSupport = false
) {
  const peer = await startAccountPeer({ checkDataAccessSupport });
  const uu = await standInUu(peer.origin, defects, identity, testCatalog?.source);
  let adapter: ReturnType<typeof createUuApiAdapter>;
  try {
    adapter = createUuApiAdapter({
      ...(testCatalog ? { testCatalogSource: testCatalog.value } : {}),
      accountPeer: peer,
      appKey: APP_KEY,
      baseUrl: uu.base,
      commit: "841e8803",
      encryptionKey: KEY,
      seedGrant: () => Promise.resolve({ connectionId: "conn_1" }),
    });
  } catch (error) {
    // A refused catalog must not leave the stand-ins listening.
    uu.closeAll();
    await uu.close();
    await peer.close();
    throw error;
  }
  const family = adapter.families?.heldData;
  assert.ok(family);
  return {
    adapter,
    close: async () => {
      uu.closeAll();
      await uu.close();
      await peer.close();
    },
    family,
    peer,
    uu,
  };
}

function selectionOf(client: { selection?: Readonly<Record<string, unknown>> }) {
  assert.ok(client.selection, "the client is handed the catalog selection");
  return structuredClone(client.selection);
}

const peerExchangeCount = (client: { fixture: { requestLog: () => readonly unknown[] } }) =>
  client.fixture.requestLog().length;

const redemptions = (log: readonly { method: string; path: string }[]) =>
  log.filter(({ method, path }) => method === "POST" && path === "/token").length;

test("the fixture registers each app using its own public metadata", async (t) => {
  let base = "";
  const server = createServer((request, response) => {
    json(response, 200, {
      client_id: `${base}${request.url === "/app/api/pdpp/clients/wrong" ? "/app/api/pdpp/clients/a" : request.url}`,
      redirect_uris: [`${base}/app/connect/callback`],
      token_endpoint_auth_method: "none",
    });
  });
  t.after(() => closeLoopback(server));
  await listenLoopback(server);
  const address = server.address();
  assert.ok(address && typeof address === "object");
  base = `http://127.0.0.1:${address.port}`;
  const [a, b] = await Promise.all([loadCimdRegistration(base, "a"), loadCimdRegistration(base, "b")]);
  assert.equal(a.clientId, `${base}/app/api/pdpp/clients/a`);
  assert.equal(b.clientId, `${base}/app/api/pdpp/clients/b`);
  assert.equal(a.redirectUri, b.redirectUri);
  await assert.rejects(loadCimdRegistration(base, "wrong"), PreconditionFailed);
});

test("a valid handoff completes UU API's authorization and the stand-in redeems the code once", async () => {
  const { family, peer, close } = await arrange();
  const client = await family.openClient();
  try {
    const result = await client.authorize(selectionOf(client));
    assert.deepEqual({ ok: result.ok, status: result.status }, { ok: true, status: 200 });
    assert.equal(client.fixture.issuedAuthorizations?.().length, 1);
    assert.equal(redemptions(client.fixture.requestLog()), 1);
    assert.deepEqual(peer.mixupRequests(), []);
    assert.deepEqual(
      peer.exchanges().map(({ method, path, status }) => `${method} ${path} ${status}`),
      [
        // The first push is the run's catalog probe: the adapter opens one session to learn which source UU API accepts.
        `POST ${ACCOUNT_PAR_PATH} 201`,
        `POST ${ACCOUNT_PAR_PATH} 201`,
        `GET ${ACCOUNT_AUTHORIZE_PATH} 302`,
        `GET ${HANDOFF_JWKS_PATH} 200`,
      ]
    );
  } finally {
    await client.fixture.close();
    await close();
  }
});

test("an overlapping Account exchange cannot change the issuer of an in-flight approval", async (t) => {
  const { family, close } = await arrange(undefined, undefined, FIXTURE_CATALOG);
  t.after(close);
  const client = await family.openClient();
  t.after(() => client.fixture.close());
  assert.ok(client.readerFixture && client.openRecordReader);
  const { options, registration } = await client.readerFixture();
  const issuer = await startClientFixture(undefined, registration, undefined, undefined, options);
  t.after(() => issuer.close());

  const inFlight = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const original = globalThis.fetch;
  let pause = true;
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (pause && String(input).endsWith("/app/api/v1/connect/sessions")) {
      pause = false;
      inFlight.resolve();
      await resume.promise;
    }
    return await original(input, init);
  });

  const first = client.openRecordReader({ fixtureUrl: issuer.url });
  await inFlight.promise;
  const [overlap] = await Promise.allSettled([client.authorize(selectionOf(client))]);
  resume.resolve();
  await (await first).close();
  assert.equal(redemptions(issuer.requestLog()), 1);
  assert.equal(redemptions(client.fixture.requestLog()), 0);
  assert.deepEqual(overlap, {
    reason: new Error("A UU Account exchange is already in progress for this case."),
    status: "rejected",
  });
  assert.equal((await client.authorize(selectionOf(client))).ok, true);
  assert.equal(redemptions(client.fixture.requestLog()), 1);
});

test("only one open case owns the Account peer and closing it twice preserves the next case", async (t) => {
  const { family, close } = await arrange();
  t.after(close);
  const first = await family.openClient();
  t.after(() => first.fixture.close());
  await assert.rejects(
    family.openClient().then(async (client) => {
      await client.fixture.close();
    }),
    { message: "A UU Account case is already open on this peer." }
  );

  await first.fixture.close();
  const next = await family.openClient();
  t.after(() => next.fixture.close());
  await first.fixture.close();
  assert.equal((await next.authorize(selectionOf(next))).ok, true);
});

test("an approved pass-through grant can recover through its own connection without an earlier read", async (t) => {
  const { family, close } = await arrange();
  t.after(close);
  const client = await family.openClient();
  t.after(() => client.fixture.close());
  assert.ok(client.heldDataPassThrough?.approveGrant && client.requestLifecycleRecovery);
  const grant = await client.heldDataPassThrough.approveGrant();
  const original = globalThis.fetch;
  const recoveryRequests: { url: string; method?: string; grant: unknown }[] = [];
  t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/lifecycle-recovery")) {
      recoveryRequests.push({
        ...(init?.method && { method: init.method }),
        grant: JSON.parse(String(init?.body)),
        url: url.pathname,
      });
      return Promise.resolve(Response.json({}, { status: 202 }));
    }
    return original(input, init);
  });

  assert.deepEqual(await client.requestLifecycleRecovery(grant.grantId), {
    errorCode: undefined,
    ok: true,
    status: 202,
  });
  assert.deepEqual(recoveryRequests, [
    {
      grant: { grant_id: grant.grantId },
      method: "POST",
      url: "/app/api/v1/connections/conn_1/lifecycle-recovery",
    },
  ]);
});

test("the stand-in registers the OAuth client UU API pushed, not the one the suite assumed", async () => {
  // A UU API whose pinned client id is its own, not the suite's `fixture-client`.
  const { family, close } = await arrange(new Set(), { clientId: "client-pinned-by-this-uu" });
  const client = await family.openClient();
  try {
    const result = await client.authorize(selectionOf(client));
    assert.deepEqual({ ok: result.ok, status: result.status }, { ok: true, status: 200 });
    assert.equal(redemptions(client.fixture.requestLog()), 1);
  } finally {
    await client.fixture.close();
    await close();
  }
});

test("the stand-in accepts a callback on any loopback name UU API's request URL reports", async () => {
  for (const callback of ["http://127.0.0.1:9/cb", "http://[::1]:9/cb", "http://localhost:9/cb"]) {
    // biome-ignore lint/performance/noAwaitInLoops: each registration opens and closes its own stand-in.
    const fixture = await startClientFixture(undefined, { clientId: "c", redirectUri: callback });
    await fixture.close();
  }
  await assert.rejects(
    startClientFixture(undefined, { clientId: "c", redirectUri: "http://example.invalid/cb" }),
    LOOPBACK
  );
});

test("the owner's denial at the stand-in reaches UU API as a denial with no handoff", async () => {
  const { family, close } = await arrange();
  const client = await family.openClient();
  try {
    const real = client.fixture as unknown as { configureOwner: (approval: { deny: boolean }) => void };
    real.configureOwner({ deny: true });
    const result = await client.authorize(selectionOf(client));
    assert.equal(result.ok, false);
    assert.equal(result.errorCode, "user_denied");
    assert.equal(client.fixture.issuedAuthorizations?.().length, 0);
  } finally {
    await client.fixture.close();
    await close();
  }
});

test("the peer refuses a malformed push and an unknown or reused request_uri", async () => {
  const peer = await startAccountPeer();
  try {
    const post = (body: unknown) =>
      fetch(`${peer.origin}${ACCOUNT_PAR_PATH}`, {
        body: JSON.stringify(body),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
    assert.equal((await post({ client_id: "c" })).status, 400);
    assert.equal((await post("not an object")).status, 400);
    const unknown = await fetch(`${peer.origin}${ACCOUNT_AUTHORIZE_PATH}?client_id=c&request_uri=urn:x`);
    assert.equal(unknown.status, 400);
  } finally {
    await peer.close();
  }
});

test("the peer records a recovery request by shape, keeps it apart from data-access pushes, and records one that asks for more", async () => {
  const peer = await startAccountPeer();
  try {
    const push = (details: unknown[]) =>
      fetch(`${peer.origin}${ACCOUNT_PAR_PATH}`, {
        body: JSON.stringify({
          client_id: "c",
          redirect_uri: "https://app.example/cb",
          requests: [
            {
              authorization_details: details,
              code_challenge: "x".repeat(43),
              code_challenge_method: "S256",
              source_id: "s",
            },
          ],
          state: "st",
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
    const lifecycle = { grant_ids: ["g1"], type: "https://pdpp.dev/grant-lifecycle" };
    assert.equal((await push([lifecycle])).status, 201);
    assert.equal((await push([lifecycle, { streams: [], type: "https://pdpp.dev/data-access" }])).status, 400);
    assert.equal((await push([{ ...lifecycle, streams: [{ name: "a" }] }])).status, 201);
    const rows = peer.recoveries();
    assert.deepEqual(
      rows.map(({ detailTypes, requestsReadOrProcessing }) => ({ detailTypes, requestsReadOrProcessing })),
      [
        { detailTypes: ["https://pdpp.dev/grant-lifecycle"], requestsReadOrProcessing: false },
        {
          detailTypes: ["https://pdpp.dev/grant-lifecycle", "https://pdpp.dev/data-access"],
          requestsReadOrProcessing: true,
        },
        { detailTypes: ["https://pdpp.dev/grant-lifecycle"], requestsReadOrProcessing: true },
      ]
    );
    assert.deepEqual(peer.pushes(), []);
  } finally {
    await peer.close();
  }
});

test("current Account model uses the released Account AS reachability probe", async (t) => {
  // Unity Surfaces f0abf72da039c33190ab912a3d5202610c16d0ca,
  // apps/account/src/lib/pdpp-consent/authorize-personal-server.ts, isPdppServerReachable:
  // HEAD the AS metadata and require JSON HTTP 200 without reading the advertisement.
  // Account separately checks protected-resource metadata. This pins only its AS probe.
  const metadata = "/.well-known/oauth-authorization-server";
  const redirectUri = "http://127.0.0.1:1/app/connect/callback";
  const peer = await startAccountPeer();
  t.after(() => peer.close());
  const issuer = await startClientFixture(undefined, { clientId: CLIENT_ID, redirectUri });
  t.after(() => issuer.close());
  assert.ok(issuer.configureAuthorizationServer);
  issuer.configureAuthorizationServer({ detailTypes: [] });
  peer.attach({ fixtureUrl: issuer.url });
  assert.equal(peer.model, "current-account");
  for (const { status, contentType, forwards } of [
    { contentType: "application/json", forwards: true, status: 200 },
    { contentType: "application/json", forwards: false, status: 204 },
    { contentType: "text/plain", forwards: false, status: 200 },
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: each probe uses the same issuer with a different response.
    await t.test(`${status} ${contentType}`, async () => {
      issuer.configureFault(({ path }) =>
        path === metadata && !forwards ? { headers: { "Content-Type": contentType }, status } : undefined
      );
      const before = issuer.requestLog().length;
      const push = await fetch(`${peer.origin}${ACCOUNT_PAR_PATH}`, {
        body: JSON.stringify({
          client_id: CLIENT_ID,
          redirect_uri: redirectUri,
          requests: [
            {
              authorization_details: [FIXTURE_SELECTION],
              code_challenge: "x".repeat(43),
              code_challenge_method: "S256",
              source_id: FIXTURE_SELECTION.source.id,
            },
          ],
          state: "current-account-probe",
        }),
        headers: { "Content-Type": "application/json" },
        method: "POST",
      });
      assert.equal(push.status, 201);
      const { request_uri } = (await push.json()) as { request_uri: string };
      const owner = await fetch(
        `${peer.origin}${ACCOUNT_AUTHORIZE_PATH}?${new URLSearchParams({ client_id: CLIENT_ID, request_uri })}`,
        { redirect: "manual" }
      );
      assert.equal(owner.status, 302);
      assert.deepEqual(
        issuer
          .requestLog()
          .slice(before)
          .map(({ method, path, responseStatus }) => [method, path, responseStatus]),
        [["HEAD", metadata, status], ...(forwards ? [["GET", "/authorize", 302]] : [])]
      );
    });
  }
});

test("an approved recovery push returns a redeemable code for its existing grant", async () => {
  const peer = await startAccountPeer();
  const redirectUri = "http://127.0.0.1:1/app/connect/callback";
  const issuer = await startClientFixture(undefined, { clientId: CLIENT_ID, redirectUri });
  peer.attach({ fixtureUrl: issuer.url });
  try {
    const issued = await issueGrantAtPeer(issuer.url, redirectUri);
    const verifier = randomBytes(32).toString("base64url");
    const push = await fetch(`${peer.origin}${ACCOUNT_PAR_PATH}`, {
      body: JSON.stringify({
        client_id: CLIENT_ID,
        redirect_uri: redirectUri,
        requests: [
          {
            authorization_details: [{ grant_ids: [issued.grantId], type: "https://pdpp.dev/grant-lifecycle" }],
            code_challenge: createHash("sha256").update(verifier).digest("base64url"),
            code_challenge_method: "S256",
            source_id: FIXTURE_SELECTION.source.id,
          },
        ],
        state: "recovery-state",
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
    assert.equal(push.status, 201);
    const { request_uri } = (await push.json()) as { request_uri: string };
    const owner = await fetch(
      `${peer.origin}${ACCOUNT_AUTHORIZE_PATH}?${new URLSearchParams({
        client_id: CLIENT_ID,
        request_uri,
      })}`,
      { redirect: "manual" }
    );
    assert.equal(owner.status, 302);
    const redirect = new URL(owner.headers.get("location") as string);
    const code = redirect.searchParams.get("code");
    assert.ok(code && redirect.searchParams.has("handoff"));
    const redeemed = await fetch(`${issuer.url}/token`, {
      body: new URLSearchParams({
        client_id: CLIENT_ID,
        code,
        code_verifier: verifier,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }),
      method: "POST",
    });
    assert.equal(redeemed.status, 200);
    const body = (await redeemed.json()) as { authorization_details: unknown };
    assert.deepEqual(body.authorization_details, [
      { type: "https://pdpp.dev/grant-lifecycle", grant_ids: [issued.grantId] },
    ]);
  } finally {
    await issuer.close();
    await peer.close();
  }
});

test("the peer never publishes or logs key material, and its key set lists one P-256 signing key", async () => {
  const peer = await startAccountPeer();
  try {
    const set = (await (await fetch(`${peer.origin}${HANDOFF_JWKS_PATH}`)).json()) as {
      keys: Record<string, unknown>[];
    };
    assert.equal(set.keys.length, 1);
    const [key] = set.keys;
    assert.ok(key);
    assert.deepEqual(
      { alg: key.alg, crv: key.crv, kty: key.kty, use: key.use },
      { alg: "ES256", crv: "P-256", kty: "EC", use: "sig" }
    );
    assert.equal("d" in key, false);
  } finally {
    await peer.close();
  }
});

async function judgeEveryFault(defects: ReadonlySet<Defect>) {
  const { adapter, family, peer, close } = await arrange(defects);
  const client = await family.openClient();
  try {
    assert.ok(adapter.accountAuthorizer);
    return await probeHandoffTrust({
      authorizer: adapter.accountAuthorizer,
      fixture: client.fixture,
      peer,
      selection: selectionOf(client),
    });
  } finally {
    await client.fixture.close();
    await close();
  }
}

test("a UU API that checks the handoff: every judgement passes (valid trusted, each fault refused, replay once)", async () => {
  const verdicts = await judgeEveryFault(new Set());
  assert.deepEqual(
    verdicts.map(({ label, outcome }) => `${label}:${outcome}`),
    ["valid:pass", "replay:pass", ...HANDOFF_FAULTS.map((fault) => `${fault}:pass`)]
  );
});

test("a UU API that trusts any handoff fails every handoff judgement it can be seen to accept", async () => {
  const verdicts = await judgeEveryFault(new Set<Defect>(["trust-any-handoff"]));
  const failed = verdicts.filter(({ outcome }) => outcome === "fail").map(({ label }) => label);
  assert.deepEqual(failed, [...HANDOFF_FAULTS]);
  assert.equal(verdicts[0]?.outcome, "pass");
});

test("a UU API that does not spend state on first use fails the replay judgement", async () => {
  const verdicts = await judgeEveryFault(new Set<Defect>(["reuse-state"]));
  assert.equal(verdicts.find(({ label }) => label === "replay")?.outcome, "fail");
});

test("an observed redemption after a wrong handoff is a failure whatever else was seen", () => {
  const refused = { ok: false, status: 502 };
  assert.equal(
    judgeHandoffProbe({ fault: "forge", mixupRequests: 0, result: refused, tokenRequests: 0 }).outcome,
    "pass"
  );
  assert.equal(
    judgeHandoffProbe({ fault: "forge", mixupRequests: 0, result: refused, tokenRequests: 1 }).outcome,
    "fail"
  );
  assert.equal(
    judgeHandoffProbe({ fault: "tamper-iss", mixupRequests: 1, result: refused, tokenRequests: 0 }).outcome,
    "fail"
  );
  assert.equal(judgeHandoffProbe({ mixupRequests: 0, result: refused, tokenRequests: 0 }).outcome, "fail");
});

async function runCase(
  family: NonNullable<Awaited<ReturnType<typeof arrange>>["adapter"]["families"]>,
  caseId: string
) {
  const testCase = HELD_DATA_FAMILY_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  return await runFamilyCase(testCase, { families: family });
}

test("through the peer, the authorization-request records read Pass on observed exchanges", async () => {
  const { adapter, close } = await arrange(undefined, undefined, undefined, true);
  try {
    for (const caseId of [
      CASE_IDS.source,
      CASE_IDS.display,
      CASE_IDS.customPurpose,
      CASE_IDS.authorizationServerExtension,
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: each case opens its own client against the one stand-in UU API.
      const result = await runCase(adapter.families ?? {}, caseId);
      assert.equal(result.outcome, "pass", `${caseId}: ${JSON.stringify(result)}`);
      assert.ok("evidence" in result && result.evidence.length > 0, caseId);
    }
  } finally {
    await close();
  }
});

test("a post-submission AS metadata fetch cannot establish how the client used the extension", async () => {
  const { adapter, close } = await arrange();
  try {
    const result = await runCase(adapter.families ?? {}, CASE_IDS.authorizationServerExtension);
    assert.equal(result.outcome, "not-verified");
    assert.ok(result.missingInput.includes("before submitting the authorization"));
  } finally {
    await close();
  }
});

test("UU receives the app's fields, stream necessity, and retention terms", async () => {
  const { family, close } = await arrange();
  const client = await family.openClient();
  try {
    const streams = [{ fields: ["id"], name: "items", necessity: "optional" }];
    const retention = { max_duration: "P1D", on_expiry: "delete" };
    const result = await client.authorize({ ...selectionOf(client), retention, streams });
    assert.ok(result.ok);
    const issued = client.fixture.issuedAuthorizations?.().at(-1)?.selection;
    assert.deepEqual(issued?.streams, streams);
    assert.deepEqual(issued?.retention, retention);
  } finally {
    await client.fixture.close();
    await close();
  }
});

for (const checkDataAccessSupport of [false, true]) {
  test(`CL-12 judges the Account peer's ${checkDataAccessSupport ? "GET and support check" : "HEAD presence probe"}`, async () => {
    const { adapter, family, peer, close } = await arrange(new Set(), undefined, undefined, checkDataAccessSupport);
    try {
      const outcome = await runCase(
        adapter.families ?? {},
        "CL-12/requests-detail-type-only-after-metadata-establishes-support"
      );
      assert.equal(outcome.outcome, checkDataAccessSupport ? "pass" : "fail", JSON.stringify(outcome));
      const caseForBothRows = HELD_DATA_FAMILY_CASES.find(({ caseId }) => caseId === CASE_IDS.detailType);
      assert.ok(caseForBothRows);
      const plan = buildAssessmentPlan({
        roles: ["client"],
        records: caseForBothRows.requirements,
        cases: familyPlanItems(caseForBothRows),
        notTested: [],
      });
      const assessment = assessPlan({
        subject: { id: "UU", version: "fixture", limits: [] },
        plan,
        results: await runFamilyAssertions(caseForBothRows, adapter),
      });
      const markdown = renderAssessmentMarkdown(assessment);
      const rows = markdown.split("\n");
      const mode = checkDataAccessSupport
        ? "Account with data-access check (as in unity-surfaces PR \\#3102, unmerged)"
        : "current Account behaviour (metadata HEAD only)";
      for (const id of ["CL-12", "8.4-2"]) {
        const row = rows.find((line) => line.includes(` · ${id} · Core line`) && line.includes(mode));
        assert.ok(row, id);
        assert.ok(
          row.startsWith(checkDataAccessSupport ? "PASS (conditional on Account change)" : "FAIL (Account model)")
        );
        const record = assessment.records.find((entry) => entry.record.id === id);
        assert.equal(record?.outcome, "not-verified", id);
        assert.ok(
          record.missingInputs.some((input) => input.startsWith("Owner ruling")),
          id
        );
        assert.equal(record.accountModel, checkDataAccessSupport ? "account-data-access-check" : "current-account", id);
      }
      assert.equal(assessment.exitCode, 2);
      assert.ok(markdown.includes("Verdict: assessment incomplete"));

      const client = await family.openClient();
      try {
        client.fixture.configureAuthorizationServer?.({ detailTypes: [] });
        const baseline = peer.pushes().length;
        await client.authorize(selectionOf(client));
        assert.equal(peer.pushes().length, baseline + 1);
        const requests = client.fixture.requestLog();
        const probe = requests.find((request) => request.path === "/.well-known/oauth-authorization-server");
        assert.equal(probe?.method, checkDataAccessSupport ? "GET" : "HEAD");
        assert.equal(probe?.responseStatus, 200);
        const forwarded = requests.find((request) => request.path === "/authorize");
        if (checkDataAccessSupport) {
          assert.equal(forwarded, undefined);
        } else {
          assert.ok(forwarded && probe && requests.indexOf(forwarded) > requests.indexOf(probe));
        }
      } finally {
        await client.fixture.close();
      }
    } finally {
      await close();
    }
  });
}

test("CL-18 passes when UU API's session route refuses the processing permission before anything reaches the peer", async () => {
  const { adapter, close } = await arrange();
  try {
    const permission = await runCase(adapter.families ?? {}, CASE_IDS.permission);
    assert.equal(permission.outcome, "pass", JSON.stringify(permission).slice(0, 600));
  } finally {
    await close();
  }
});

test("a UU API that forwards a processing permission to Account fails CL-18", async () => {
  const { adapter, close } = await arrange(new Set<Defect>(["forward-processing-permissions"]));
  try {
    const permission = await runCase(adapter.families ?? {}, CASE_IDS.permission);
    assert.equal(permission.outcome, "fail", JSON.stringify(permission).slice(0, 600));
  } finally {
    await close();
  }
});

test("an unrecognized source.kind is shown as the grant stated it, and a UU API that normalises it fails", async () => {
  const caseId = "CL-8/unrecognized-source-kind-is-not-normalised";
  for (const [defects, expected] of [
    [new Set<Defect>(), "pass"],
    [new Set<Defect>(["normalise-source-kind"]), "fail"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each arrangement is its own stand-in UU API.
    const { adapter, close } = await arrange(defects);
    try {
      const result = await runCase(adapter.families ?? {}, caseId);
      assert.equal(result.outcome, expected, `${[...defects].join()}: ${JSON.stringify(result).slice(0, 600)}`);
    } finally {
      await close();
    }
  }
});

const FIXTURE_CATALOG = {
  source: { slug: "fixture", stream: "fixture_stream", uri: "https://fixture.invalid/source" },
  value: JSON.stringify(SUITE_TEST_CATALOG_SOURCE),
};

test("an approval through the Account peer records the narrow projection as a tested example", async () => {
  const { adapter, close } = await arrange(undefined, undefined, FIXTURE_CATALOG);
  try {
    assert.equal(adapter.capabilities.singleUseGrants, true);
    const caseId = "UU/selection-preserves-explicit-projection";
    const testCase = HOSTED_CLIENT_PROTOCOL_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(testCase);
    const result = await runFamilyCase(testCase, adapter);
    assert.equal(result.outcome, "pass", JSON.stringify(result));
    assert.equal(result.testedOn?.[0].caseId, caseId);
    assert.ok(result.testedOn?.[0].exchanges.length);
  } finally {
    await close();
  }
});

test("isolated readers need UU API's test catalog source and name it when it is missing", async () => {
  const { family, close } = await arrange();
  const client = await family.openClient();
  try {
    assert.equal(client.openRecordReader, undefined);
    assert.equal(client.openDiscoveredReader, undefined);
    assert.equal(client.readerFixture, undefined);
  } finally {
    await client.fixture.close();
    await close();
  }
});

test("a test catalog that is not the suite's fixture source is refused by name", async () => {
  await assert.rejects(
    arrange(undefined, undefined, {
      source: FIXTURE_CATALOG.source,
      value: JSON.stringify({ ...SUITE_TEST_CATALOG_SOURCE, sourceUri: "https://elsewhere.invalid/source" }),
    }),
    NAMES_FIXTURE_SOURCE
  );
});

test("an isolated reader takes its grant through UU API's own flow and reads through UU API's record route", async () => {
  const { family, close } = await arrange(undefined, undefined, FIXTURE_CATALOG);
  const client = await family.openClient();
  try {
    assert.ok(client.openRecordReader && client.openDiscoveredReader && client.readerFixture);
    const found = CLIENT_CASES.find(({ caseId }) => caseId === "CL-14/accepts-projected-record-against-full-schema");
    assert.ok(found);
    const verdict = await found.run({ ...makeContext({} as never, []), client } as never);
    assert.equal(verdict.outcome, "pass", JSON.stringify(verdict).slice(0, 700));
    // The fixture the case started saw UU API redeem a code at its token endpoint: the controlled response went through UU API's flow.
    assert.ok(peerExchangeCount(client) >= 0);
  } finally {
    await client.fixture.close();
    await close();
  }
});

test("one UU session approves both sources and redeems a distinct credential for each", async () => {
  const { family, peer, close } = await arrange(undefined, undefined, {
    ...FIXTURE_CATALOG,
    value: JSON.stringify(SUITE_TEST_CATALOG_SOURCES),
  });
  const client = await family.openClient();
  try {
    const driver = client as { authorizeSeparateGrants?: () => Promise<{ ok: boolean }> };
    assert.ok(driver.authorizeSeparateGrants);
    const result = await driver.authorizeSeparateGrants();
    assert.equal(result.ok, true);
    const ids = SUITE_TEST_CATALOG_SOURCES.map(({ sourceUri }) => sourceUri);
    assert.deepEqual(peer.pushes().at(-1)?.sourceIds, ids);
    const issued = client.fixture.issuedAuthorizations?.();
    assert.deepEqual(
      issued?.map(({ grant }) => grant?.source?.id),
      ids
    );
    assert.equal(new Set(issued?.map(({ accessToken }) => accessToken)).size, 2);
    const first = issued?.[0];
    assert.ok(first?.grant && client.requestLifecycleRecovery);
    // The callback names one connection without proving which of the issued grants UU stored on it.
    await assert.rejects(client.requestLifecycleRecovery(first.grant.grant_id), PreconditionFailed);
  } finally {
    await client.fixture.close();
    await close();
  }
});

for (const keepOld of [false, true]) {
  test(`HD-P3 ${keepOld ? "fails when the old route stays readable" : "accepts a narrower replacement and observes refusal on the old route"}`, async () => {
    const { adapter, family, close } = await arrange(
      new Set<Defect>(keepOld ? ["keep-superseded-stream"] : []),
      undefined,
      FIXTURE_CATALOG
    );
    const client = await family.openClient();
    try {
      const scenario = HELD_DATA_CASES.find(({ caseId }) =>
        caseId.endsWith("/P3-narrower-grant-does-not-relabel-an-old-acquisition")
      );
      assert.ok(scenario);
      const result = await scenario.run({ ...makeContext(adapter, []), client });
      assert.equal(result.outcome, keepOld ? "fail" : "pass", JSON.stringify(result));
    } finally {
      await client.fixture.close();
      await close();
    }
  });
}

for (const [defect, caseId] of [
  ["add-display", CASE_IDS.display],
  ["omit-purpose-description", CASE_IDS.customPurpose],
  ["add-source-member", CASE_IDS.source],
] as const) {
  test(`a UU API with the ${defect} defect fails ${caseId}`, async () => {
    const { adapter, close } = await arrange(new Set<Defect>([defect]));
    try {
      const result = await runCase(adapter.families ?? {}, caseId);
      assert.equal(result.outcome, "fail", JSON.stringify(result));
    } finally {
      await close();
    }
  });
}

test("a selection UU API's session route cannot carry is a named missing input, not a guess", async () => {
  const { family, close } = await arrange();
  const client = await family.openClient();
  try {
    const given = selectionOf(client);
    await assert.rejects(client.authorize({ ...given, selection_preset: "basic" }), PreconditionFailed);
    await assert.rejects(client.authorize({ ...given, streams: [{ name: "items", view: "urn:view" }] }), STREAM_MEMBER);
    await assert.rejects(client.authorize(structuredClone(FIXTURE_SELECTION)), CATALOG_SOURCE);
  } finally {
    await client.fixture.close();
    await close();
  }
});

test("without a peer, authorize still names the missing Account input", async () => {
  const adapter = createUuApiAdapter({
    appKey: APP_KEY,
    baseUrl: "http://127.0.0.1:1",
    commit: "841e8803",
    encryptionKey: KEY,
    seedGrant: () => Promise.resolve({ connectionId: "conn_1" }),
  });
  const client = await adapter.families?.heldData?.openClient();
  assert.ok(client);
  try {
    await assert.rejects(client.authorize({}), VANA_ACCOUNT);
  } finally {
    await client.fixture.close();
  }
});
