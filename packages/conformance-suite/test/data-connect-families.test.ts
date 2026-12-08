// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// biome-ignore-all lint/performance/useTopLevelRegex: Test assertions read better with their pattern in place.
// biome-ignore-all lint/suspicious/useAwait: The fake product's handler is async to match fetch.
// biome-ignore-all lint/style/useDestructuring: Test setup reads clearer undestructured.
//
// The data-connect case families, tested against a fake product (no network, no real server).
// The fake answers the routes the families call; what it records shows what the families sent.

import assert from "node:assert/strict";
import test from "node:test";
import { PreconditionFailed } from "../src/harness/adapter.ts";
import { MissingFamilyInput, runFamilyAssertions } from "../src/harness/runner.ts";
import { DataConnectFamilies, ownerChoiceGap, reviewTerms } from "../src/targets/data-connect-families.ts";
import { startAliasRelay } from "../src/targets/data-connect-relay.ts";
import { withDataConnectFamilies } from "../src/targets/data-connect-target.ts";
import { oauth, reviewFrom, selection } from "../src/tests/authorization-family-support.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { OWNER_ENDING_CASES } from "../src/tests/owner-lifecycle-ending.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { SELECTION_RESOLUTION_CASES } from "../src/tests/selection-resolution.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const AS = "http://as.test";
const RS = "http://rs.test";
const REAL_A = "inst_real_aaaaaaaa1";
const REAL_B = "inst_real_bbbbbbbb2";

interface Call {
  readonly body: string;
  readonly method: string;
  readonly url: string;
}

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fakeProduct(options: { refuse?: string } = {}) {
  const control = {
    refuse: options.refuse,
    introspectionStatus: 200,
    introspectionBody: { active: true } as unknown,
    introspectionRaw: undefined as string | undefined,
    ingestCount: undefined as unknown,
    rejectRecordKey: undefined as string | undefined,
  };
  const calls: Call[] = [];
  let drafts = 0;
  let clients = 0;
  const send: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = request.url;
    const body = request.method === "GET" ? "" : await request.text();
    calls.push({ body, method: request.method, url });
    const path = new URL(url).pathname;
    if (control.refuse && path === control.refuse) {
      return reply({ error: "no" }, 403);
    }
    if (path === "/introspect") {
      if (control.introspectionRaw !== undefined) {
        return new Response(control.introspectionRaw, { status: control.introspectionStatus });
      }
      return reply(control.introspectionBody, control.introspectionStatus);
    }
    if (path === "/oauth/register") {
      clients += 1;
      return reply({ client_id: `client_${clients}` }, 201);
    }
    if (path === "/oauth/device_authorization") {
      return reply({ device_code: "dev", user_code: "USER" });
    }
    if (path === "/device/approve") {
      return reply({ ok: true });
    }
    if (path === "/oauth/token") {
      return reply({ access_token: "owner-bearer" });
    }
    if (path === "/connectors") {
      return reply({ ok: true }, 201);
    }
    if (path.endsWith("/draft-connection")) {
      drafts += 1;
      return reply({ connector_instance_id: drafts === 1 ? REAL_A : REAL_B }, 201);
    }
    if (path.startsWith("/v1/ingest/")) {
      const entries = body.split("\n").map((line) => JSON.parse(line));
      if (control.rejectRecordKey && entries.some(({ key }) => key === control.rejectRecordKey)) {
        return reply({ records_accepted: 0, records_rejected: 1 }, 200);
      }
      return reply({ records_accepted: control.ingestCount ?? entries.length, records_rejected: 0 });
    }
    if (path === "/v1/blobs") {
      return reply({ blob_id: "blob_1", mime_type: "text/plain", size_bytes: 19, sha256: "ab" });
    }
    if (path === "/oauth/par") {
      return reply({ request_uri: "urn:par:1" }, 201);
    }
    if (path === "/consent/review") {
      return reply({ approval_review: { access_mode: "continuous" }, approval_review_revision: "rev1" });
    }
    if (path === "/consent/approve") {
      return reply({ token: "grant-token", grant_id: "grant_1" });
    }
    if (path.endsWith("/revoke")) {
      return reply({ ok: true });
    }
    return reply({ error: "unexpected route" }, 404);
  };
  return { calls, control, send };
}

const config = (send: typeof fetch) => ({
  asUrl: AS,
  rsUrl: RS,
  dcrInitialAccessToken: "dcr",
  fetch: send,
  introspectionCredentials: { clientId: "rs", clientSecret: "secret" },
  source: { id: "https://registry.pdpp.dev/connectors/github" },
  subjectId: "subject_x",
});

test("the families supply authorization, tokens and resources, and name no heldData or sourceArtifacts", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    assert.deepEqual(
      Object.keys(families).sort((a, b) => a.localeCompare(b)),
      ["authorization", "resources", "tokens"]
    );
    assert.equal(families.tokens?.client.authentication, "public");
  } finally {
    await supply.stop();
  }
});

test("ordinary authorization probes can use direct RAR while explicit PAR probes still see its refusal", async () => {
  const product = fakeProduct();
  const send: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      return reply({
        authorization_endpoint: `${AS}/oauth/authorize`,
        pushed_authorization_request_endpoint: `${AS}/oauth/par`,
      });
    }
    if (url.pathname === "/oauth/par") {
      return reply({ error: "invalid_request" }, 400);
    }
    if (url.pathname === "/oauth/authorize") {
      const details = JSON.parse(url.searchParams.get("authorization_details") ?? "[]");
      if (details[0]?.type !== "https://pdpp.dev/data-access") {
        return reply({ error: "invalid_authorization_details" }, 400);
      }
      return new Response(null, { status: 302, headers: { location: `${AS}/consent?request_uri=urn:par:1` } });
    }
    return product.send(request);
  };
  const supply = new DataConnectFamilies(config(send));
  try {
    const { authorization } = await supply.start();
    assert.ok(authorization);
    const client = await oauth(authorization);
    const ordinary = await client.stage([selection()]);
    assert.equal(ordinary.response.status, 201);
    assert.equal((await ordinary.open()).headers.get("location"), `${AS}/consent?request_uri=urn:par:1`);
    assert.equal((await client.submit([{ type: "unsupported" }])).status, 400);
    assert.equal(client.pushedRequests, true);
    assert.equal((await client.push([selection()])).status, 400);
  } finally {
    await supply.stop();
  }
});

test("token cases redeem the code after owner review even when the grant ID is only a separate wire member", async () => {
  const product = fakeProduct();
  const callback = "http://127.0.0.1/conformance-callback";
  let state: string | null = null;
  let reviewed = false;
  let redemptions = 0;
  const send: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    switch (url.pathname) {
      case "/.well-known/oauth-authorization-server":
        return reply({
          authorization_endpoint: `${AS}/oauth/authorize`,
          pushed_authorization_request_endpoint: `${AS}/oauth/par`,
          token_endpoint: `${AS}/oauth/token`,
        });
      case "/oauth/par":
        return reply({ error: "invalid_request" }, 400);
      case "/oauth/authorize":
        assert.equal(request.redirect, "manual");
        assert.equal(url.searchParams.get("redirect_uri"), callback);
        state = url.searchParams.get("state");
        assert.ok(state && url.searchParams.has("code_challenge"));
        return new Response(null, { status: 302, headers: { location: "/consent?request_uri=urn:par:1" } });
      case "/consent/review":
        reviewed = true;
        assert.deepEqual(await request.json(), { request_uri: "urn:par:1", subject_id: "subject_x" });
        return reply({ approval_review_revision: "reviewed-revision" });
      case "/consent/approve":
        assert.ok(reviewed);
        assert.deepEqual(await request.json(), {
          request_uri: "urn:par:1",
          approval_review_revision: "reviewed-revision",
        });
        return new Response(null, {
          status: 302,
          headers: { location: `${callback}?${new URLSearchParams({ code: "fixture-code", state: state ?? "" })}` },
        });
      case "/oauth/token": {
        const form = new URLSearchParams(await request.clone().text());
        if (form.get("grant_type") !== "authorization_code") {
          break;
        }
        assert.equal(form.get("code"), "fixture-code");
        assert.ok(form.get("code_verifier"));
        redemptions += 1;
        return redemptions === 1
          ? reply({ access_token: "fixture-access", grant_id: "fixture-grant" })
          : reply({ error: "invalid_grant" }, 400);
      }
      default:
        break;
    }
    return product.send(request);
  };
  const supply = new DataConnectFamilies(config(send));
  const originalFetch = globalThis.fetch;
  globalThis.fetch = send;
  try {
    const families = await supply.start();
    const replay = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.includes("token-family-code-replay-refused"));
    assert.ok(replay);
    const results = await runFamilyAssertions(replay, { families });
    assert.equal(redemptions, 2);
    assert.equal(results.find(({ caseId }) => caseId.endsWith("@S10-token-security-12"))?.outcome, "pass");
  } finally {
    globalThis.fetch = originalFetch;
    await supply.stop();
  }
});

test("the token family retains the HTTP status with the introspection body", async () => {
  const product = fakeProduct();
  product.control.introspectionStatus = 401;
  product.control.introspectionBody = { active: false };
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    assert.deepEqual(await families.tokens?.introspect("fake-token"), {
      status: 401,
      body: { active: false },
    });
  } finally {
    await supply.stop();
  }
});

test("introspection decoding keeps non-JSON credential echoes out of family results", async () => {
  const product = fakeProduct();
  product.control.introspectionStatus = 503;
  product.control.introspectionRaw = "probe opaque-fake-value";
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    const result = await families.tokens?.introspect("opaque-fake-value");
    const reportText = JSON.stringify(result);
    assert.deepEqual(result, { status: 503, body: undefined });
    assert.equal(reportText.includes("opaque-fake-value"), false);
  } finally {
    await supply.stop();
  }
});

test("authorization introspection keeps subject_id and grant at the old top level", async () => {
  const product = fakeProduct();
  product.control.introspectionBody = { subject_id: "subject-fake", grant: { grant_id: "grant-fake" } };
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    const authorization = families.authorization;
    const tokens = families.tokens;
    assert.ok(authorization?.introspect && tokens?.introspect);
    assert.deepEqual(await authorization.introspect("fake-token"), product.control.introspectionBody);
    assert.deepEqual(await tokens.introspect("fake-token"), {
      status: 200,
      body: product.control.introspectionBody,
    });
  } finally {
    await supply.stop();
  }
});

test("a resource grant seeds a fresh source with two connections, then asks the product for aliased handles' real ids", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    const grant = await families.resources?.grant([
      { name: "notes", fields: ["id", "title"], instanceIds: ["inst-a", "inst-b"] },
    ]);
    assert.deepEqual(grant, { grantId: "grant_1", token: "grant-token" });
    const registered = product.calls.filter((call) => call.url === `${AS}/connectors`);
    assert.equal(registered.length, 1);
    assert.equal(product.calls.filter((call) => call.url.endsWith("/draft-connection")).length, 2);
    const par = JSON.parse(product.calls.find((call) => call.url === `${AS}/oauth/par`)?.body ?? "{}");
    assert.deepEqual(par.authorization_details[0].streams[0].instance_ids, [REAL_A, REAL_B]);
    const ingested = product.calls.filter((call) => call.url.includes("/v1/ingest/notes"));
    assert.ok(ingested.every((call) => /connector_instance_id=inst_real_/u.test(call.url)));
  } finally {
    await supply.stop();
  }
});

test("the relay rewrites the resource metadata origin in WWW-Authenticate and preserves unrelated headers", async () => {
  const relay = await startAliasRelay(
    RS,
    async () =>
      new Response(null, {
        status: 401,
        headers: {
          "www-authenticate":
            'Bearer realm="http://rs.test", resource_metadata="http://rs.test/.well-known/oauth-protected-resource"',
          "content-location": "http://rs.test/v1/streams/notes",
          etag: '"unchanged"',
          "set-cookie": "session=untouched; HttpOnly",
        },
      })
  );
  try {
    const response = await fetch(`${relay.origin}/v1/streams`);
    assert.equal(response.status, 401);
    assert.match(response.headers.get("www-authenticate") ?? "", new RegExp(relay.origin.replaceAll(".", "\\."), "u"));
    assert.equal(response.headers.get("content-location"), `${relay.origin}/v1/streams/notes`);
    assert.equal(response.headers.get("etag"), '"unchanged"');
    assert.equal(response.headers.get("set-cookie"), "session=untouched; HttpOnly");
  } finally {
    await relay.stop();
  }
});

test("protected resource metadata names the same endpoint through the relay", async () => {
  const relay = await startAliasRelay(RS, async () =>
    Response.json({
      resource: RS,
      pdpp_core_query_base: `${RS}/v1`,
      authorization_servers: [AS],
    })
  );
  try {
    const metadata = await fetch(`${relay.origin}/.well-known/oauth-protected-resource`);
    assert.deepEqual(await metadata.json(), {
      resource: relay.origin,
      pdpp_core_query_base: `${relay.origin}/v1`,
      authorization_servers: [AS],
    });
  } finally {
    await relay.stop();
  }
});

test("resource probes cannot judge the other contract that DataConnect serves by default", async () => {
  const product = fakeProduct();
  const requestVersions: (string | null)[] = [];
  const send: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (new URL(request.url).pathname === "/v1/streams/notes/records") {
      const version = request.headers.get("PDPP-Version");
      requestVersions.push(version);
      return version === "0.1"
        ? Response.json({ error: { code: "unsupported_version" } }, { status: 400 })
        : Response.json({ data: [{ data: { title: "Legacy shape" } }] }, { headers: { "PDPP-Version": "2026-04-06" } });
    }
    return product.send(request);
  };
  const supply = new DataConnectFamilies(config(send));
  try {
    const families = await supply.start();
    const sparseRead = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/required-fields-survive-narrowing"));
    assert.ok(sparseRead);
    const [result] = await runFamilyAssertions(sparseRead, { families });
    assert.equal(result?.outcome, "not-verified");
    assert.ok(result.blockedBy?.includes("RS-11/http-contract-confirmation-on-read"));
    assert.deepEqual(requestVersions, ["0.1"]);
  } finally {
    await supply.stop();
  }
});

test("each ask for the resources family starts a new source, so one case's writes never reach the next", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    await families.resources?.grant([{ name: "notes", fields: ["id"], instanceIds: ["inst-a"] }]);
    await families.resources?.grant([{ name: "notes", fields: ["id"], instanceIds: ["inst-a"] }]);
    const keys = product.calls
      .filter((call) => call.url === `${AS}/connectors`)
      .map((call) => JSON.parse(call.body).connector_key);
    assert.equal(new Set(keys).size, 2);
  } finally {
    await supply.stop();
  }
});

test("a request through the relay builds the case's source first", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    const family = families.resources;
    await fetch(`${family?.queryBase}/streams/notes/records`);
    assert.equal(product.calls.filter((call) => call.url === `${AS}/connectors`).length, 1);
  } finally {
    await supply.stop();
  }
});

test("a case whose arrangement fails never has its reads forwarded under the previous case's routing", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    const first = families.resources;
    await first?.grant([{ name: "notes", fields: ["id"], instanceIds: ["inst-a"] }]);
    // The next case begins, and its registration is refused before it publishes its own routing.
    product.control.refuse = "/connectors";
    const second = families.resources;
    const reads = () => product.calls.filter((call) => call.url.startsWith(`${RS}/v1/streams/`));
    const before = reads().length;
    const response = await fetch(`${second?.queryBase}/streams/notes/records?instance=inst-a`, {
      headers: { authorization: "Bearer owner-bearer" },
    });
    assert.equal(reads().length - before, 0, "no read may reach the product under the earlier case's aliases");
    assert.equal(response.ok, false);
    assert.match(supply.lastArrangementError ?? "", /403/u);
  } finally {
    await supply.stop();
  }
});

test("the resource fixture preserves blob metadata that the product actually returned", async () => {
  const product = fakeProduct();
  const upload = product.send;
  product.send = (async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (new URL(request.url).pathname === "/v1/blobs") {
      await request.text();
      product.calls.push({ body: "", method: "POST", url: request.url });
      return reply({ blob_id: "blob_1" });
    }
    return upload(input, init);
  }) as typeof fetch;
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    await families.resources?.grant([{ name: "notes", fields: ["id"], instanceIds: ["inst-a"] }]);
    const ingest = product.calls.find((call) => call.url.includes("/v1/ingest/") && call.body.includes('"blob_ref"'));
    assert.ok(ingest, JSON.stringify(product.calls));
    const line = ingest.body
      .split("\n")
      .map((value) => JSON.parse(value))
      .find((value) => value.data?.blob_ref !== undefined);
    assert.deepEqual(line?.data.blob_ref, { blob_id: "blob_1" });
  } finally {
    await supply.stop();
  }
});

test("a new resource case clears the previous source and blob aliases", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    const resources = families.resources;
    await resources?.grant([{ name: "notes", fields: ["id"], instanceIds: ["inst-a"] }]);
    assert.notEqual(resources?.fixture.sourceId, "");
    const nextCase = families.resources;
    assert.equal(nextCase?.fixture.sourceId, "");
    assert.deepEqual(nextCase?.fixture.blobs, []);
  } finally {
    await supply.stop();
  }
});

test("a refused arrangement step is a precondition failure that names the step and status", async () => {
  const product = fakeProduct({ refuse: "/connectors" });
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    await assert.rejects(
      () => Promise.resolve(families.resources?.grant([{ name: "notes", fields: ["id"], instanceIds: ["inst-a"] }])),
      (error: unknown) => error instanceof PreconditionFailed && /registration.*403/u.test(error.message)
    );
    assert.match(supply.lastArrangementError ?? "", /403/u);
  } finally {
    await supply.stop();
  }
});

test("ending a grant with an erase disposition is a missing input; keeping it revokes as the owner", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    const controls = families.tokens?.controls;
    await assert.rejects(() => Promise.resolve(controls?.endGrant?.("g1", "delete")), MissingFamilyInput);
    await controls?.endGrant?.("g1", "keep");
    assert.ok(product.calls.some((call) => call.url === `${AS}/grants/g1/revoke` && call.method === "POST"));
  } finally {
    await supply.stop();
  }
});

test("introspection uses the caller credentials; without them it is a missing input", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies({ ...config(product.send), introspectionCredentials: undefined } as never);
  const families = await supply.start();
  try {
    await assert.rejects(() => Promise.resolve(families.tokens?.introspect("t")), MissingFamilyInput);
  } finally {
    await supply.stop();
  }
});

test("the review artifact maps onto review terms and leaves unobservable terms absent", () => {
  const terms = reviewTerms({
    access_mode: "single_use",
    client: { client_id: "c1" },
    expires_at: null,
    purpose_code: "https://pdpp.dev/purpose/personalization",
    resolved_streams: [{ name: "s", fields: ["a"], required_fields: ["a"], instance_ids: ["i"] }],
    retention: null,
    subject: { id: "owner_local" },
  });
  assert.equal(terms.accessMode, "single_use");
  assert.equal(terms.clientId, "c1");
  assert.equal(terms.subjectId, "owner_local");
  assert.equal(terms.expiresAt, null);
  assert.equal(terms.streams[0]?.name, "s");
  assert.equal("purposeDescription" in terms, false);
});

test("the relay maps aliases to real handles going in, and real handles and origins back to aliases going out", async () => {
  const seen: string[] = [];
  const send: typeof fetch = async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    seen.push(url);
    return new Response(
      JSON.stringify({ instance_id: REAL_A, next: `${RS}/v1/streams/notes/records?instance=${REAL_A}` }),
      {
        headers: { "content-type": "application/json", link: `<${RS}/x?i=${REAL_A}>; rel=next` },
      }
    );
  };
  const relay = await startAliasRelay(RS, send);
  try {
    relay.setAliases({ "inst-a": REAL_A });
    const response = await fetch(`${relay.origin}/v1/streams/notes/records?instance=inst-a`);
    const body = (await response.json()) as { instance_id: string; next: string };
    assert.equal(seen[0], `${RS}/v1/streams/notes/records?instance=${REAL_A}`);
    assert.equal(body.instance_id, "inst-a");
    assert.equal(body.next, `${relay.origin}/v1/streams/notes/records?instance=inst-a`);
    assert.match(response.headers.get("link") ?? "", /inst-a/u);
    assert.throws(() => relay.setAliases({ x: "short" }), /too short/u);
    relay.setOwnerDefaults("owner-t", { connector_id: "c1" });
    await fetch(`${relay.origin}/v1/streams/notes/records`, { headers: { authorization: "Bearer owner-t" } });
    await fetch(`${relay.origin}/v1/streams/notes/records`, { headers: { authorization: "Bearer client-t" } });
    assert.match(seen.at(-2) ?? "", /connector_id=c1/u);
    assert.doesNotMatch(seen.at(-1) ?? "", /connector_id/u);
  } finally {
    await relay.stop();
  }
});

test("the relay keeps blob bytes and ordinary record values intact, and rewrites only typed URL and handle fields", async () => {
  const BLOB = `see ${RS}/v1/streams/notes/records?instance=${REAL_A} for ${REAL_A}\n`;
  const NOTE = `copied from ${RS}/docs about ${REAL_A}`;
  const send: typeof fetch = async (input) => {
    const path = new URL(String(input instanceof Request ? input.url : input)).pathname;
    if (path.startsWith("/v1/blobs/")) {
      return new Response(BLOB, { headers: { "content-type": "text/plain" } });
    }
    return reply({
      data: [
        {
          id: "r1",
          instance_id: REAL_A,
          data: { note: NOTE, blob_ref: { fetch_url: `${RS}/v1/blobs/b1?instance_id=${REAL_A}` } },
        },
      ],
      next: `${RS}/v1/streams/notes/records?instance_id=${REAL_A}`,
    });
  };
  const relay = await startAliasRelay(RS, send);
  try {
    relay.setAliases({ "inst-a": REAL_A });
    const blob = await fetch(`${relay.origin}/v1/blobs/b1?instance_id=inst-a`);
    assert.equal(await blob.text(), BLOB, "blob bytes must pass through untouched");
    const record = (await (await fetch(`${relay.origin}/v1/streams/notes/records/r1`)).json()) as {
      data: { instance_id: string; data: { note: string; blob_ref: { fetch_url: string } } }[];
      next: string;
    };
    assert.equal(record.data[0]?.data.note, NOTE, "an ordinary record value must pass through untouched");
    assert.equal(record.data[0]?.instance_id, "inst-a");
    assert.equal(record.data[0]?.data.blob_ref.fetch_url, `${relay.origin}/v1/blobs/b1?instance_id=inst-a`);
    assert.equal(record.next, `${relay.origin}/v1/streams/notes/records?instance_id=inst-a`);
  } finally {
    await relay.stop();
  }
});

test("a patch rewrites the seeded record without reading it back from the product", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    await families.resources?.controls?.write?.({
      kind: "patch",
      instanceId: "inst-a",
      stream: "notes",
      id: "n1",
      data: { title: "Patched" },
    } as never);
    const last = product.calls.filter((call) => call.url.includes("/v1/ingest/notes")).at(-1);
    const line = JSON.parse(last?.body ?? "{}");
    assert.equal(line.key, "n1");
    assert.equal(line.data.title, "Patched");
    assert.equal(line.data.body, "body of Alpha");
    assert.ok(product.calls.every((call) => !(call.method === "GET" && call.url.includes("/records/n1"))));
  } finally {
    await supply.stop();
  }
});

test("a loaded target supplies the families after setup and stops them at teardown", async () => {
  const product = fakeProduct();
  const calls: string[] = [];
  const inner = {
    setup: async () => {
      calls.push("setup");
      return { streams: [] };
    },
    teardown: async () => {
      calls.push("teardown");
    },
  };
  const target = withDataConnectFamilies(inner as never, config(product.send) as never, product.send);
  const supplied = () => target.families;
  assert.equal(supplied(), undefined);
  await target.setup();
  assert.deepEqual(
    Object.keys(supplied() ?? {}).sort((a, b) => a.localeCompare(b)),
    ["authorization", "resources", "tokens"]
  );
  const origin = supplied()?.resources?.queryBase ?? "";
  await target.teardown();
  assert.deepEqual(calls, ["setup", "teardown"]);
  await assert.rejects(() => fetch(`${origin}/streams`));
});

test("wrapping and setting up the same target twice keeps one owned family lifecycle", async () => {
  const product = fakeProduct();
  let setupCalls = 0;
  let teardownCalls = 0;
  const inner = {
    setup: async () => {
      setupCalls += 1;
      return { streams: [] };
    },
    teardown: async () => {
      teardownCalls += 1;
    },
  };
  const target = withDataConnectFamilies(inner as never, config(product.send) as never, product.send);
  assert.equal(withDataConnectFamilies(target as never, config(product.send) as never, product.send), target);
  await target.setup();
  const firstFamilies = target.families;
  await target.setup();
  assert.equal(target.families, firstFamilies);
  assert.equal(setupCalls, 1);
  await target.teardown();
  assert.equal(target.families, undefined);
  assert.equal(teardownCalls, 1);
  await target.teardown();
  assert.equal(teardownCalls, 1);
});

test("a family startup failure stops partial resources and tears down the adapter", async () => {
  const product = fakeProduct();
  const calls: string[] = [];
  const failRegistration: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    if (new URL(request.url).pathname === "/oauth/register") {
      throw new Error("registration unavailable");
    }
    return product.send(input, init);
  };
  const inner = {
    setup: async () => {
      calls.push("setup");
      return { streams: [] };
    },
    teardown: async () => {
      calls.push("teardown");
    },
  };
  const target = withDataConnectFamilies(inner as never, config(failRegistration) as never, failRegistration);
  await assert.rejects(() => target.setup(), /the transport exchange did not complete/u);
  assert.deepEqual(calls, ["setup", "teardown"]);
  assert.equal(target.families, undefined);
  await target.teardown();
  assert.deepEqual(calls, ["setup", "teardown"]);
});

test("ingest refusal does not echo a server-controlled count string", async () => {
  const product = fakeProduct();
  product.control.ingestCount = "INJECTED-MARKER";
  const supply = new DataConnectFamilies(config(product.send));
  const families = await supply.start();
  try {
    const { resources } = families;
    assert.ok(resources);
    await assert.rejects(
      () => resources.grant([{ name: "notes", fields: ["id"], instanceIds: ["inst-a"] }]),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message.includes("INJECTED-MARKER"), false);
        return true;
      }
    );
  } finally {
    await supply.stop();
  }
});

test("the resource producer submits independent key and data fields to the real connection path", async () => {
  const product = fakeProduct();
  product.control.rejectRecordKey = "producer-mismatch";
  const supply = new DataConnectFamilies(config(product.send));
  try {
    const { resources } = await supply.start();
    assert.ok(resources?.submitRecord);
    const record = {
      stream: resources.fixture.cast.streams.primary,
      key: "producer-mismatch",
      emitted_at: "2026-03-04T00:00:00Z",
      data: { id: "different-key", title: "synthetic" },
    };
    const response = await resources.submitRecord(resources.fixture.cast.instances.first, record);
    assert.deepEqual(response.json, { records_accepted: 0, records_rejected: 1 });
    const submitted = product.calls.at(-1);
    assert.ok(submitted);
    assert.equal(submitted.method, "POST");
    assert.equal(new URL(submitted.url).searchParams.get("connector_instance_id"), REAL_A);
    assert.deepEqual(JSON.parse(submitted.body), { type: "RECORD", ...record });
  } finally {
    await supply.stop();
  }
});

test("publishing a revision keeps the fixture connector and connections while changing the next manifest", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  try {
    const { resources } = await supply.start();
    assert.ok(resources?.publishTimeRevision);
    await resources.publishTimeRevision({ version: "2", field: "body" });
    const manifests = product.calls
      .filter(({ url, method }) => method === "POST" && new URL(url).pathname === "/connectors")
      .map(({ body }) => JSON.parse(body));
    assert.equal(manifests.length, 2);
    const [before, after] = manifests;
    assert.deepEqual([before.connector_id, before.manifest_uri], [after.connector_id, after.manifest_uri]);
    assert.deepEqual([before.version, after.version], ["1", "2"]);
    const primary = resources.fixture.cast.streams.primary;
    const stream = (manifest: typeof before) => manifest.streams.find(({ name }: { name: string }) => name === primary);
    assert.deepEqual([stream(before).consent_time_field, stream(after).consent_time_field], ["created_at", "body"]);
    assert.equal(stream(after).cursor_field, "body");
    assert.equal(product.calls.filter(({ url }) => url.endsWith("/draft-connection")).length, 2);
  } finally {
    await supply.stop();
  }
});

test("the disposable owner resource advertises the normal producer fixture range operators", async () => {
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  try {
    const { resources } = await supply.start();
    assert.ok(resources?.ownerToken);
    const { streams, instances } = resources.fixture.cast;
    await resources.grant([{ name: streams.primary, fields: ["id"], instanceIds: [instances.first] }]);
    const registration = product.calls.find(
      ({ method, url }) => method === "POST" && new URL(url).pathname === "/connectors"
    );
    assert.ok(registration);
    const manifest = JSON.parse(registration.body);
    const stream = manifest.streams.find(({ name }: { name: string }) => name === streams.primary);
    assert.deepEqual(stream.query.range_filters, { created_at: ["gte", "lt"] });
  } finally {
    await supply.stop();
  }
});

test("an owner choice the consent review cannot take names the missing data-connect control", async () => {
  assert.equal(ownerChoiceGap(undefined), undefined);
  assert.equal(ownerChoiceGap({}), undefined);
  assert.match(ownerChoiceGap({ streams: { items: null } }) ?? "", /only on batch approvals/u);
  assert.match(ownerChoiceGap({ expiresAt: "2026-02-01T00:00:00Z" }) ?? "", /grant expiry/u);
  assert.match(ownerChoiceGap({ language: "fr" }) ?? "", /language/u);
  assert.match(ownerChoiceGap({ representativeSessions: ["s"] }) ?? "", /representative/u);
  const product = fakeProduct();
  const supply = new DataConnectFamilies(config(product.send));
  try {
    const { authorization } = await supply.start();
    assert.ok(authorization?.review);
    await assert.rejects(
      async () => authorization.review?.(`${AS}/consent?request_uri=urn:par:1`, { expiresAt: "2026-02-01T00:00:00Z" }),
      (error: unknown) => error instanceof MissingFamilyInput && /grant expiry/u.test(error.message)
    );
  } finally {
    await supply.stop();
  }
});

test("a request refused before owner review names the refusal rather than a missing location", async () => {
  const refused = reply({ error: "invalid_authorization_details", error_description: "Unknown member minimum" }, 400);
  const family = { review: async () => null } as never;
  await assert.rejects(
    () => reviewFrom(family, refused),
    (error: unknown) =>
      error instanceof MissingFamilyInput &&
      error.message.includes("refused it before owner interaction (HTTP 400 invalid_authorization_details)") &&
      error.message.includes('said "Unknown member minimum"')
  );
  await assert.rejects(
    () => reviewFrom(family, new Response(null, { status: 200 })),
    (error: unknown) => error instanceof MissingFamilyInput && error.message === "Owner interaction location"
  );
});

test("lifecycle and owner-ending cases name the hooks data-connect lacks", async () => {
  const product = fakeProduct();
  const target = withDataConnectFamilies(
    { setup: async () => ({ streams: [] }), teardown: async () => undefined } as never,
    config(product.send) as never,
    product.send
  );
  await target.setup();
  try {
    const [ending] = OWNER_ENDING_CASES;
    assert.ok(ending);
    const results = await runFamilyAssertions(ending, target);
    assert.ok(results.length > 0);
    for (const result of results) {
      assert.equal(result.outcome, "not-verified");
      assert.match(result.missingInput ?? "", /takes no disposition/u);
    }
    const [durability] = LIFECYCLE_DURABILITY_CASES;
    assert.ok(durability);
    const verdict = await durability.run({ adapter: target } as never);
    assert.equal(verdict.outcome, "not-verified");
    assert.match(JSON.stringify(verdict), /no controllable clock/u);
    const [selectionCase] = SELECTION_RESOLUTION_CASES;
    assert.ok(selectionCase);
    const selectionVerdict = await selectionCase.run({ adapter: target } as never);
    assert.equal(selectionVerdict.outcome, "not-verified");
    assert.match(JSON.stringify(selectionVerdict), /takes no owner stream or field choices/u);
    assert.match(target.families?.resources?.unavailable?.introspection ?? "", /rsIntrospectionEndpoint/u);
    assert.match(target.families?.authorization?.unavailable?.representativeSessions ?? "", /no representative/u);
    assert.match(
      target.families?.authorization?.unavailable?.setClientIdentityNames ?? "",
      /reads no operator-registered names or trust/u
    );
    const disposition = TOKEN_LIFECYCLE_CASES.find(({ caseId }) => caseId.includes("retired-refresh-disposition"));
    assert.ok(disposition);
    const dispositionResults = await runFamilyAssertions(disposition, target);
    assert.ok(dispositionResults.length > 0);
    for (const result of dispositionResults) {
      assert.equal(result.outcome, "not-verified");
      assert.match(result.missingInput ?? "", /registers only public clients/u);
    }
  } finally {
    await target.teardown();
  }
});

test("the rendered final review yields no disclosure statement, and unclassified prose withholds the observation", async () => {
  const page = (extra: string) =>
    `<main><p class="pdpp-body-lg">These are the exact facts your server saved when you completed review.</p><dl><dt>Client ID</dt><dd>cli_1</dd></dl>${extra}</main>`;
  let html = page("");
  const product = fakeProduct();
  const send: typeof fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    return new URL(request.url).pathname === "/consent"
      ? new Response(html, { status: 200, headers: { "content-type": "text/html" } })
      : product.send(request);
  };
  const supply = new DataConnectFamilies(config(send));
  try {
    const { authorization } = await supply.start();
    const location = `${AS}/consent?request_uri=urn:par:1`;
    const shown = await authorization?.review?.(location);
    assert.deepEqual(shown?.shown?.disclosureStatements, []);
    assert.equal(shown?.artifact?.disclosureStatements, undefined);
    html = page("<p>The app may keep using the data for the approved purpose.</p>");
    await assert.rejects(
      async () => authorization?.review?.(location),
      (error: unknown) => error instanceof MissingFamilyInput && /does not classify/u.test(error.message)
    );
  } finally {
    await supply.stop();
  }
});
