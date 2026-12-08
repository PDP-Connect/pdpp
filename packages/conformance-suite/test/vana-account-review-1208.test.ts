// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The composed Vana deployment: the Personal Server's endpoints with Vana Account as the owner consent surface.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { MissingFamilyInput } from "../src/harness/runner.ts";
import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { vanaTopology } from "../src/targets/vana-personal-server.ts";
import type { VanaFamilyConfig } from "../src/targets/vana-ps-families.ts";
import { vanaFamilies, vanaReviewTerms, vanaSelectionFixture } from "../src/targets/vana-ps-families.ts";
import { vanaSelectionDeclaration, vanaSelectionScopes } from "../src/targets/vana-ps-selection.ts";

const INSTANCE_CHOICES_ONLY = /instance choices only/u;
const SHA256_HEX = /^[0-9a-f]{64}$/u;
const PLAYED_LABEL = /^Owner-session authorize route/u;
const HTTP_404 = /HTTP 404/u;
const CLIENT_ENTRY_INPUT = /client-reachable authorization entry/u;

const config: VanaFamilyConfig = {
  baseUrl: "http://ps.test",
  clientId: "music_recommendations",
  otherClientId: "music_recommendations_other",
  redirectUri: "https://app.example.com/callback",
  ownerBootstrapToken: "boot-secret",
  purposeCode: "https://pdpp.dev/purpose/personalization",
  sourceId: "https://registry.pdpp.dev/connectors/spotify",
  stream: { name: "top_artists", fields: ["id", "name"] },
  account: { origin: "http://account.test", sessionCookie: "account-session" },
};

interface Call {
  readonly body: string;
  readonly headers: Headers;
  readonly method: string;
  readonly url: string;
}

function fakeDeployment(answer: (call: Call) => Response | undefined) {
  const calls: Call[] = [];
  const http = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    return request.text().then((body) => {
      const call = { url: request.url, method: request.method, headers: request.headers, body };
      calls.push(call);
      if (call.url.endsWith("/pdpp/v1/owner/token")) {
        return Response.json({ access_token: "owner-bearer" });
      }
      return answer(call) ?? Response.json({ error: "not_found" }, { status: 404 });
    });
  }) as typeof fetch;
  return { calls, http };
}

const REVIEW = {
  requester: { client_id: "music_recommendations", display_name: "Music" },
  data: {
    access_mode: "continuous",
    streams: [
      {
        name: "fixture_items",
        instance_ids: ["selection:0xowner"],
        fields: ["id", "title"],
        time_constraint: { field: "event_date", since: "2026-01-01" },
      },
    ],
    expires_at: "2027-01-01T00:00:00Z",
  },
  policy: { purpose_code: "https://pdpp.dev/purpose/personalization" },
  review_digest: "digest-1",
};

const authorizeUrl = (details: unknown) => {
  const url = new URL("/pdpp/v1/authorize", config.baseUrl);
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    state: "s",
    code_challenge: "c",
    code_challenge_method: "S256",
    authorization_details: JSON.stringify(details),
  }).toString();
  return url;
};

test("a client's authorization request opens the owner session with exactly the client's parameters", async () => {
  const { calls, http } = fakeDeployment((call) =>
    call.method === "POST" && call.url === "http://ps.test/pdpp/v1/authorize"
      ? Response.json({ session_id: "as_1" }, { status: 201 })
      : undefined
  );
  const { authorization } = vanaFamilies(config, http);
  assert.ok(authorization);
  const details = [{ type: "https://pdpp.dev/data-access", source: { id: SELECTION_FIXTURE.source } }];
  const reply = await authorization.request(new Request(authorizeUrl(details)));
  assert.equal(reply.status, 302);
  // The owner is sent to Account's consent route for the session the server opened.
  assert.equal(reply.headers.get("location"), "http://account.test/api/pdpp-consent/as_1/review");
  const opened = calls.find(({ url }) => url === "http://ps.test/pdpp/v1/authorize");
  assert.equal(opened?.headers.get("authorization"), "Bearer owner-bearer");
  assert.deepEqual(JSON.parse(opened?.body ?? ""), {
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    state: "s",
    code_challenge: "c",
    code_challenge_method: "S256",
    authorization_details: details,
  });
});

test("a refused authorization request is the server's own reply, unchanged", async () => {
  const refusal = { error: "invalid_authorization_details", error_description: "no" };
  const { http } = fakeDeployment((call) =>
    call.url === "http://ps.test/pdpp/v1/authorize" ? Response.json(refusal, { status: 400 }) : undefined
  );
  const reply = await vanaFamilies(config, http).authorization?.request(new Request(authorizeUrl([{}])));
  assert.equal(reply?.status, 400);
  assert.equal(reply?.headers.has("location"), false);
  assert.deepEqual(await reply?.json(), refusal);
});

test("other requests reach the server untouched", async () => {
  const { calls, http } = fakeDeployment(() => Response.json({ issuer: "http://ps.test" }));
  const reply = await vanaFamilies(config, http).authorization?.request(
    new Request("http://ps.test/.well-known/oauth-authorization-server/pdpp/v1")
  );
  assert.equal(reply?.status, 200);
  assert.deepEqual(
    calls.map(({ method, url }) => `${method} ${url}`),
    ["GET http://ps.test/.well-known/oauth-authorization-server/pdpp/v1"]
  );
});

test("the owner reviews and decides through Account with the Account session and the owner's PS token", async () => {
  const callback = `${config.redirectUri}?code=c1&state=s`;
  const { calls, http } = fakeDeployment((call) => {
    switch (`${call.method} ${call.url}`) {
      case "GET http://account.test/api/pdpp-consent/as_1/review":
        return Response.json({ session_id: "as_1", review: REVIEW });
      case "POST http://account.test/api/pdpp-consent/as_1/approve":
        return Response.json({ redirect_uri: callback, grant_id: "grt_1" });
      case "POST http://account.test/api/pdpp-consent/as_1/deny":
        return Response.json({ redirect_uri: `${config.redirectUri}?error=access_denied&state=s` });
      default:
        return;
    }
  });
  const { authorization } = vanaFamilies(config, http);
  assert.ok(authorization?.review);
  const review = await authorization.review("http://account.test/api/pdpp-consent/as_1/review");
  assert.ok(review);
  assert.equal(review.revision, "digest-1");
  assert.deepEqual(review.shown?.streams, [
    {
      name: "fixture_items",
      fields: ["id", "title"],
      instance_ids: ["selection:0xowner"],
      required_fields: [],
      // The type comes from the fixture declaration the suite wrote, not from the server.
      time_constraint: { field: "event_date", type: "date", since: "2026-01-01" },
    },
  ]);
  const approved = await review.finish("approve", review.revision);
  assert.equal(approved.status, 302);
  assert.equal(approved.headers.get("location"), callback);
  const denied = await review.finish("decline", review.revision);
  assert.equal(new URL(denied.headers.get("location") ?? "").searchParams.get("error"), "access_denied");
  const toAccount = calls.filter(({ url }) => url.startsWith("http://account.test/"));
  assert.equal(toAccount.length, 3);
  for (const call of toAccount) {
    assert.equal(call.headers.get("cookie"), "vana_account_session=account-session");
    assert.equal(call.headers.get("x-pdpp-owner-token"), "owner-bearer");
    // Account holds the owner's token only as the forwarded header, never as its own bearer.
    assert.equal(call.headers.has("authorization"), false);
  }
  assert.deepEqual(JSON.parse(toAccount[1]?.body ?? ""), { review_digest: "digest-1" });
  assert.deepEqual(JSON.parse(toAccount[2]?.body ?? ""), {});
});

test("an Account refusal reaches the case as Account answered it", async () => {
  const { http } = fakeDeployment((call) =>
    call.url.endsWith("/review")
      ? Response.json({ review: REVIEW })
      : Response.json({ error: "stale_review" }, { status: 409 })
  );
  const review = await vanaFamilies(config, http).authorization?.review?.(
    "http://account.test/api/pdpp-consent/as_1/review"
  );
  const reply = await review?.finish("approve", "old");
  assert.equal(reply?.status, 409);
});

test("owner choices Account cannot carry are named missing inputs", async () => {
  const { http } = fakeDeployment(() => Response.json({ review: REVIEW }));
  const review = vanaFamilies(config, http).authorization?.review;
  assert.ok(review);
  const location = "http://account.test/api/pdpp-consent/as_1/review";
  await assert.rejects(review(location, { streams: { fixture_items: null } }), INSTANCE_CHOICES_ONLY);
  await assert.rejects(review(location, { expiresAt: "2027-01-01T00:00:00Z" }), MissingFamilyInput);
  await assert.rejects(review(location, { language: "fr" }), MissingFamilyInput);
  assert.ok(await review(location, {}));
});

test("the second registered client is offered for cases comparing two clients", () => {
  assert.deepEqual(vanaFamilies(config).authorization?.otherClient, {
    id: "music_recommendations_other",
    redirectUri: config.redirectUri,
  });
});

test("an owner ending sends the owner's disposition to the revocation route", async () => {
  const { calls, http } = fakeDeployment((call) =>
    call.url === "http://ps.test/pdpp/v1/revoke" ? Response.json({ grant_id: "grt_1", status: "revoked" }) : undefined
  );
  const end = vanaFamilies(config, http).tokens?.controls?.endGrant;
  assert.ok(end);
  await end("grt_1", "keep");
  await end("grt_1", "delete");
  const revokes = calls.filter(({ url }) => url === "http://ps.test/pdpp/v1/revoke");
  assert.equal(revokes[0]?.headers.get("authorization"), "Bearer owner-bearer");
  assert.deepEqual(
    revokes.map(({ body }) => Object.fromEntries(new URLSearchParams(body))),
    [
      { grant_id: "grt_1", disposition: "keep" },
      { grant_id: "grt_1", disposition: "delete" },
    ]
  );
  const { http: refusing } = fakeDeployment(() => Response.json({ error: "not_found" }, { status: 404 }));
  const refused = vanaFamilies(config, refusing).tokens?.controls?.endGrant;
  assert.ok(refused);
  await assert.rejects(refused("grt_1", "keep"), MissingFamilyInput);
});

test("the selection fixture approves only what the review shows, then redeems the code with its own verifier", async () => {
  let verifierSeen: string | null = null;
  let challengeSent: string | undefined;
  const { http } = fakeDeployment((call) => {
    switch (`${call.method} ${call.url}`) {
      case "POST http://ps.test/pdpp/v1/authorize":
        challengeSent = (JSON.parse(call.body) as { code_challenge?: string }).code_challenge;
        return Response.json({ session_id: "as_1", expires_at: "x" }, { status: 201 });
      case "GET http://account.test/api/pdpp-consent/as_1/review":
        return Response.json({ review: REVIEW });
      case "POST http://account.test/api/pdpp-consent/as_1/approve":
        return Response.json({ redirect_uri: `${config.redirectUri}?code=c1&state=s`, grant_id: "grt_1" });
      case "POST http://ps.test/pdpp/v1/token":
        verifierSeen = new URLSearchParams(call.body).get("code_verifier");
        return Response.json({ access_token: "t", authorization_details: [] });
      default:
        return;
    }
  });
  const fixture = await vanaSelectionFixture(config, http, () => "selection:0xowner")();
  assert.ok(fixture);
  assert.equal(fixture.instanceId, "selection:0xowner");
  const staged = await fixture.submit([{ type: "https://pdpp.dev/data-access" }]);
  assert.equal(staged?.outcome.status, 201);
  assert.ok(staged?.choose);
  // A narrowing the surface cannot carry is not exercised.
  assert.equal(await staged.choose({ streams: [{ name: "fixture_items", fields: ["id"] }] }), null);
  const chosen = await staged.choose({ streams: [{ name: "fixture_items", fields: ["title", "id"] }] });
  assert.ok(chosen && "review" in chosen);
  const decision = await chosen.review.approve();
  assert.equal(decision?.outcome.status, 200);
  assert.ok(verifierSeen);
  const { createHash } = await import("node:crypto");
  assert.equal(createHash("sha256").update(verifierSeen).digest("base64url"), challengeSent);
  assert.equal(await vanaSelectionFixture(config, http, () => undefined)(), null);
});

test("a refused selection is reported with the server's status and error code, and offers no owner choice", async () => {
  const { http } = fakeDeployment(() =>
    Response.json({ error: "invalid_authorization_details", error_description: "no" }, { status: 400 })
  );
  const fixture = await vanaSelectionFixture(config, http, () => "selection:0xowner")();
  const staged = await fixture?.submit([{}]);
  assert.equal(staged?.outcome.status, 400);
  assert.equal(staged?.outcome.errorCode, "invalid_authorization_details");
  assert.equal(staged?.choose, undefined);
});

test("review terms keep unshown members absent and take only what the review states", () => {
  const terms = vanaReviewTerms({ data: { streams: [] }, requester: {}, policy: {} });
  assert.equal(terms.accessMode, "continuous");
  assert.deepEqual(terms.streams, []);
  for (const member of ["clientId", "purposeCode", "purposeDescription", "retention", "expiresAt"] as const) {
    assert.equal(member in terms, false, member);
  }
});

test("the selection fixture is written as a Core declaration with one scope row per stream", () => {
  const declaration = vanaSelectionDeclaration() as {
    source: { id: string };
    declaration_version: string;
    selection_presets: { id: string }[];
    streams: { name: string; views?: { id: string }[] }[];
  };
  assert.equal(declaration.source.id, SELECTION_FIXTURE.source);
  assert.equal(declaration.declaration_version, SELECTION_FIXTURE.revision);
  // Core's shape: presets and views carry `id`.
  assert.equal(declaration.selection_presets[0]?.id, "basic");
  assert.equal(declaration.streams.find(({ name }) => name === SELECTION_FIXTURE.stream)?.views?.[0]?.id, "summary");
  assert.deepEqual(
    vanaSelectionScopes(),
    declaration.streams.map(({ name }) => `selection.${name}`)
  );
});

test("co-location is declared only from a boot file that creates exactly one server", () => {
  const scratch = mkdtempSync(join(tmpdir(), "vana-topology-"));
  try {
    const path = join(scratch, "boot.mts");
    writeFileSync(path, "const config = { pdpp: {\n enabled: true } };\nconst ctx = await createServer(config);\n");
    const declared = vanaTopology(path);
    assert.equal(declared?.topology?.state, "co-located");
    assert.match(String(declared?.topology?.evidence[0]?.sha256), SHA256_HEX);
    writeFileSync(path, "await createServer(a);\nawait createServer(b);\npdpp: { enabled: true }");
    assert.equal(vanaTopology(path), undefined);
    assert.equal(vanaTopology(join(scratch, "missing.mts")), undefined);
    assert.equal(vanaTopology(undefined), undefined);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("a played client entry is labelled as the step really sent, with the advertised endpoint's own answer", async () => {
  const { calls, http } = fakeDeployment((call) =>
    call.method === "POST" && call.url === "http://ps.test/pdpp/v1/authorize"
      ? Response.json({ session_id: "as_1" }, { status: 201 })
      : undefined
  );
  const { authorization } = vanaFamilies(config, http);
  assert.ok(authorization?.playedEntry);
  const reply = await authorization.request(new Request(authorizeUrl([{}])));
  // The client's GET reaches the advertised endpoint first; only its 404 lets the run play the step.
  assert.equal(calls[0]?.method, "GET");
  assert.ok(calls[0]?.url.startsWith("http://ps.test/pdpp/v1/authorize?"));
  const label = authorization.playedEntry.exchangeOf(reply) ?? "";
  assert.match(label, PLAYED_LABEL);
  assert.match(label, HTTP_404);
  assert.match(authorization.playedEntry.missing, CLIENT_ENTRY_INPUT);
});

test("a client GET the advertised endpoint answers is returned unchanged and is not played", async () => {
  const callback = `${config.redirectUri}?code=c1&state=s`;
  const { calls, http } = fakeDeployment((call) =>
    call.method === "GET" && call.url.startsWith("http://ps.test/pdpp/v1/authorize?")
      ? new Response(null, { status: 302, headers: { location: callback } })
      : undefined
  );
  const { authorization } = vanaFamilies(config, http);
  const reply = await authorization?.request(new Request(authorizeUrl([{}]), { redirect: "manual" }));
  assert.equal(reply?.headers.get("location"), callback);
  assert.equal(reply && authorization?.playedEntry?.exchangeOf(reply), undefined);
  assert.ok(!calls.some(({ method }) => method === "POST"));
});

test("owner sessions one run opens are not visible to another run's grant ending", async () => {
  const other = "https://registry.pdpp.dev/connectors/other-source";
  const minted: string[] = [];
  const deployment = () =>
    fakeDeployment((call) => {
      if (call.url === "http://ps.test/pdpp/v1/authorize" && call.method === "POST") {
        return Response.json({ session_id: "as_1" }, { status: 201 });
      }
      return call.url.endsWith("/pdpp/v1/revoke") ? Response.json({ error: "forbidden" }, { status: 403 }) : undefined;
    });
  const first = deployment();
  const earlier = vanaFamilies(config, first.http);
  await earlier.authorization?.request(
    new Request(authorizeUrl([{ type: "https://pdpp.dev/data-access", source: { id: other } }]))
  );
  const second = deployment();
  const later = vanaFamilies(config, second.http);
  await assert.rejects(later.tokens?.controls?.endGrant?.("grt_1", "keep") ?? Promise.reject(new Error("no control")));
  for (const call of second.calls.filter(({ url }) => url.endsWith("/pdpp/v1/owner/token"))) {
    minted.push(JSON.parse(call.body).source_id);
  }
  assert.deepEqual(minted, [config.sourceId]);
});

test("the client's own introspection call carries its client_id and no owner or RS credential", async () => {
  const { calls, http } = fakeDeployment((request) =>
    request.url === "http://ps.test/pdpp/v1/introspect"
      ? Response.json({ error: "invalid_client" }, { status: 401 })
      : undefined
  );
  const answer = await vanaFamilies(config, http).tokens?.introspectAsClient?.("client-token");
  assert.deepEqual(answer, { status: 401, body: { error: "invalid_client" } });
  const [call] = calls;
  assert.equal(call?.headers.has("authorization"), false);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(call?.body)), {
    token: "client-token",
    client_id: config.clientId,
  });
});
