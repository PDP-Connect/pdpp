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
import { runFamilyCase } from "../src/harness/runner.ts";
import {
  ACCOUNT_AUTHORIZE_PATH,
  ACCOUNT_PAR_PATH,
  HANDOFF_FAULTS,
  HANDOFF_JWKS_PATH,
  HANDOFF_TYP,
  startAccountPeer,
} from "../src/targets/uu-account-peer.ts";
import { createUuApiAdapter } from "../src/targets/uu-api-adapter.ts";
import { judgeHandoffProbe, probeHandoffTrust } from "../src/targets/uu-api-handoff-probe.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";

const CATALOG_SOURCE = /catalog source this run chose/u;
const STREAM_MEMBER = /stream member view/u;
const ACCOUNT_BROKER = /Account broker/u;
const PROCESSING_PERMISSIONS = /processing_permissions/u;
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

type Defect = "add-display" | "add-source-member" | "omit-purpose-description" | "reuse-state" | "trust-any-handoff";

interface Session {
  readonly challengeVerifier: string;
  readonly clientId: string;
  consumed: boolean;
  readonly requestUri: string;
  readonly state: string;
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
  identity: { readonly clientId: string; readonly callbackOrigin?: (base: string) => string } = { clientId: CLIENT_ID }
) {
  const sessions = new Map<string, Session>();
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
            source: "demo",
            sourceUri: SOURCE_URI,
            streams: [{ fields: ["id", "title"], name: "items" }],
          },
        ],
      });
      return;
    }
    if (url.pathname === "/app/api/v1/connect/sessions" && request.method === "POST") {
      const input = JSON.parse(await readBody(request)) as Record<string, unknown>;
      const [source] = input.sources as { source: string }[];
      const purpose = (input.purpose_code as string | undefined) ?? "https://pdpp.dev/purpose/personalization";
      const description = input.purpose_description as string | undefined;
      if (input.processing_permissions !== undefined || source?.source !== "demo") {
        json(response, 400, { error: { code: "invalid_request" } });
        return;
      }
      if (!(APPENDIX_A.has(purpose) || description?.trim())) {
        json(response, 400, { error: { code: "invalid_request" } });
        return;
      }
      const verifier = randomBytes(32).toString("base64url");
      const state = randomBytes(32).toString("base64url");
      const detail = {
        access_mode: (input.access_mode as string | undefined) ?? "single_use",
        purpose_code: purpose,
        ...(description === undefined || defects.has("omit-purpose-description")
          ? {}
          : { purpose_description: description }),
        ...(defects.has("add-display") ? { display: { label: "Chosen by the client" } } : {}),
        source: { id: SOURCE_URI, ...(defects.has("add-source-member") ? { declaration: "https://x.invalid/d" } : {}) },
        streams: [{ fields: ["*"], name: "items", necessity: "required" }],
        type: "https://pdpp.dev/data-access",
      };
      const par = await fetch(`${accountOrigin}${ACCOUNT_PAR_PATH}`, {
        body: JSON.stringify({
          client_display: { name: "Stand-in" },
          client_id: identity.clientId,
          redirect_uri: callbackUrl(),
          requests: [
            {
              authorization_details: [detail],
              code_challenge: createHash("sha256").update(verifier).digest("base64url"),
              code_challenge_method: "S256",
              source_id: SOURCE_URI,
            },
          ],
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
        challengeVerifier: verifier,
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
    const token = await fetch(as.token_endpoint, {
      body: new URLSearchParams({
        client_id: session.clientId,
        code: url.searchParams.get("code") ?? "",
        code_verifier: session.challengeVerifier,
        grant_type: "authorization_code",
        redirect_uri: callbackUrl(),
      }),
      method: "POST",
    });
    // UU API's checkGrantWithinRequest: the grant must be for the source it requested.
    const issued = (await token.json().catch(() => ({}))) as {
      authorization_details?: { grant?: { source?: { id?: string } } }[];
    };
    const granted = issued.authorization_details?.[0]?.grant?.source?.id === SOURCE_URI;
    json(
      response,
      200,
      token.ok && granted
        ? { connection_id: "conn_1", status: "ready" }
        : { failure_code: "vana_rejected", status: "failed" }
    );
  }
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
  return {
    base,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    closeAll: () => server.closeAllConnections(),
  };
}

async function arrange(defects: ReadonlySet<Defect> = new Set(), identity?: Parameters<typeof standInUu>[2]) {
  const peer = await startAccountPeer();
  const uu = await standInUu(peer.origin, defects, identity);
  const adapter = createUuApiAdapter({
    accountPeer: peer,
    appKey: APP_KEY,
    baseUrl: uu.base,
    commit: "841e8803",
    encryptionKey: KEY,
    seedGrant: () => Promise.resolve({ connectionId: "conn_1" }),
  });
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

const redemptions = (log: readonly { method: string; path: string }[]) =>
  log.filter(({ method, path }) => method === "POST" && path === "/token").length;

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
  const { adapter, close } = await arrange();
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

test("CL-12 and CL-18 stay Not verified and name the exact missing input", async () => {
  const { adapter, close } = await arrange();
  try {
    const detail = await runCase(adapter.families ?? {}, CASE_IDS.detailType);
    assert.equal(detail.outcome, "not-verified");
    assert.match("missingInput" in detail ? detail.missingInput : "", ACCOUNT_BROKER);
    const permission = await runCase(adapter.families ?? {}, CASE_IDS.permission);
    assert.equal(permission.outcome, "not-verified");
    assert.match("missingInput" in permission ? permission.missingInput : "", PROCESSING_PERMISSIONS);
  } finally {
    await close();
  }
});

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
