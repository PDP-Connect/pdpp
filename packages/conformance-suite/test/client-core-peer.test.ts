// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type { ClientFixtureOptions, CoreClientFixture, FixtureGrant } from "../src/harness/client-adapter.ts";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { grantSchemaViolations } from "../src/harness/grant-schema.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";

const DATA = "https://pdpp.dev/data-access";
const RECOVERY = "https://pdpp.dev/grant-lifecycle";
const SOURCE = "https://fixture.invalid/source";
const CLIENT = "fixture-client";
const STREAM = "fixture_stream";
const VERIFIER = "a".repeat(43);
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const NOW = Date.parse("2026-12-01T00:00:00Z");
const AT = new Date(NOW).toISOString();
const BASIC = {
  type: DATA,
  source: { id: SOURCE },
  purpose_code: "https://pdpp.dev/purpose/export",
  access_mode: "continuous",
  streams: [{ name: STREAM, fields: ["id", "title"] }],
};

interface Metadata {
  readonly authorization_details_types_supported: readonly string[];
  readonly authorization_endpoint: string;
  readonly issuer: string;
  readonly pdpp_grant_lifecycle_endpoint: string;
  readonly pdpp_processing_permissions_supported: readonly string[];
  readonly pushed_authorization_request_endpoint: string;
  readonly revocation_endpoint: string;
  readonly token_endpoint: string;
}

interface Tokens {
  readonly access_token: string;
  readonly authorization_details: readonly {
    readonly type: string;
    readonly grant?: FixtureGrant;
    readonly grant_ids?: string[];
  }[];
  readonly expires_in?: number;
  readonly refresh_token?: string;
}

interface LifecycleEntry {
  readonly ended_at?: string;
  readonly erasure?: { readonly instruction_id: string; readonly effective_at: string; readonly stop_use_by: string };
  readonly held_data?: string;
  readonly read_state?: string;
}

interface ListPage {
  readonly data: readonly {
    readonly id: string;
    readonly data: { readonly title?: string; readonly link?: unknown };
  }[];
  readonly has_more: boolean;
  readonly next_changes_since?: string;
  readonly next_cursor?: string;
}

async function json<Body>(response: Response): Promise<Body> {
  return (await response.json()) as Body;
}

const form = (url: string, body: Record<string, string>) =>
  fetch(url, { method: "POST", body: new URLSearchParams(body) });

function selectionParams(as: Metadata, details: readonly object[]) {
  return {
    client_id: CLIENT,
    redirect_uri: `${as.issuer}/callback`,
    response_type: "code",
    state: "round-trip",
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    authorization_details: JSON.stringify(details),
  };
}

async function fixture(testContext: TestContext, options: ClientFixtureOptions = { clock: () => NOW }) {
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, options);
  testContext.after(() => peer.close());
  const response = await fetch(`${peer.url}/.well-known/oauth-authorization-server`);
  assert.equal(response.status, 200);
  const as = await json<Metadata>(response);
  assert.equal(as.issuer, peer.url);
  return { peer, as };
}

async function authorize(as: Metadata, details: readonly object[]) {
  const pushed = await form(as.pushed_authorization_request_endpoint, selectionParams(as, details));
  assert.equal(pushed.status, 201);
  const { request_uri: requestUri } = (await pushed.json()) as { request_uri: string };
  return await resolvePar(as, requestUri);
}

async function resolvePar(as: Metadata, requestUri: string, overrides: Record<string, string> = {}) {
  const query = new URLSearchParams({ client_id: CLIENT, request_uri: requestUri, ...overrides });
  return await fetch(`${as.authorization_endpoint}?${query}`, { redirect: "manual" });
}

function callback(response: Response) {
  assert.equal(response.status, 302);
  const location = response.headers.get("location");
  assert.ok(location);
  const url = new URL(location);
  assert.equal(url.searchParams.get("state"), "round-trip");
  return url.searchParams;
}

function redeem(as: Metadata, code: string, verifier = VERIFIER) {
  return form(as.token_endpoint, {
    grant_type: "authorization_code",
    client_id: CLIENT,
    redirect_uri: `${as.issuer}/callback`,
    code,
    code_verifier: verifier,
  });
}

async function issue(as: Metadata, details: readonly object[] = [BASIC]): Promise<Tokens> {
  const code = callback(await authorize(as, details)).get("code");
  assert.ok(code);
  const response = await redeem(as, code);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return await json<Tokens>(response);
}

function granted(result: Tokens) {
  assert.equal(result.authorization_details.length, 1);
  const grant = result.authorization_details[0]?.grant;
  assert.ok(grant);
  assert.deepEqual(grantSchemaViolations(grant), []);
  return grant;
}

function get(peer: CoreClientFixture, token: string, path: string, method = "GET", version = "0.1") {
  return fetch(new URL(path, peer.url), {
    method,
    headers: { Authorization: `Bearer ${token}`, "PDPP-Version": version },
  });
}

async function error(response: Response, status: number, code: string) {
  assert.equal(response.status, status);
  const { error: value } = (await response.json()) as { error: string | { code: string } };
  assert.equal(typeof value === "string" ? value : value.code, code);
}

async function lifecycle(as: Metadata, token: string, grantId: string, extra: Record<string, string> = {}) {
  const response = await form(as.pdpp_grant_lifecycle_endpoint, { token, grant_id: grantId, ...extra });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("pragma"), "no-cache");
  const { grants } = await json<{ grants: readonly LifecycleEntry[] }>(response);
  assert.equal(grants.length, 1);
  const [entry] = grants;
  assert.ok(entry);
  return entry;
}

test("form PAR binds the selection, PKCE and callback to a single redemption", async (t) => {
  let now = NOW;
  const { peer, as } = await fixture(t, { clock: () => now });
  assert.deepEqual(as.authorization_details_types_supported, [DATA, RECOVERY]);
  const params = selectionParams(as, [BASIC]);
  await error(
    await fetch(as.pushed_authorization_request_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    }),
    400,
    "invalid_request"
  );
  const invalid = [
    { ...BASIC, streams: [{ name: STREAM }] },
    { ...BASIC, source: { id: SOURCE, kind: "connector" } },
    { ...BASIC, streams: [{ name: STREAM, view: "basic", fields: ["id"] }] },
    { ...BASIC, processing_permissions: ["https://pdpp.dev/processing/ai_training"] },
    { ...BASIC, purpose_code: "urn:fixture:unexplained" },
  ];
  for (const detail of invalid) {
    // biome-ignore lint/performance/noAwaitInLoops: each malformed request must be refused before the next.
    await error(
      await form(as.pushed_authorization_request_endpoint, selectionParams(as, [detail])),
      400,
      "invalid_authorization_details"
    );
  }
  const pushed = await form(as.pushed_authorization_request_endpoint, params);
  assert.equal(pushed.status, 201);
  const { request_uri: uri } = await json<{ request_uri: string }>(pushed);
  const wrongClient = await resolvePar(as, uri, { client_id: "other-client" });
  await error(wrongClient, 400, "invalid_client");
  const result = callback(await resolvePar(as, uri, { authorization_details: "[]", state: "replaced" }));
  const code = result.get("code");
  assert.ok(code);
  await error(await resolvePar(as, uri), 400, "invalid_request_uri");
  await error(await redeem(as, code, "b".repeat(43)), 400, "invalid_grant");
  const tokens = await json<Tokens>(await redeem(as, code));
  await error(await redeem(as, code), 400, "invalid_grant");
  assert.deepEqual(peer.issuedAuthorizations(), [
    {
      selection: BASIC,
      grant: granted(tokens),
      accessToken: tokens.access_token,
      // The fixture records the refresh token it issued, or null when the reply carried none.
      refreshToken: tokens.refresh_token ?? null,
    },
  ]);
  const eventuallyExpired = await form(as.pushed_authorization_request_endpoint, params);
  const { request_uri: expiredUri } = await json<{ request_uri: string }>(eventuallyExpired);
  now += 60_000;
  await error(await resolvePar(as, expiredUri), 400, "invalid_request_uri");
  const parRequest = peer.requestLog().find((request) => request.pushedRequestUri === uri);
  assert.ok(parRequest);
  assert.deepEqual(parRequest.body, Object.fromEntries(new URLSearchParams(params)));
  assert.equal(parRequest.rawBody, new URLSearchParams(params).toString());
});

test("PAR rejects two Core data-access details without a companion binding", async (t) => {
  const { as } = await fixture(t);
  const params = selectionParams(as, [BASIC, { ...BASIC, streams: [{ name: STREAM, fields: ["id"] }] }]);
  await error(await form(as.pushed_authorization_request_endpoint, params), 400, "invalid_authorization_details");
});

test("direct authorization rejects two Core data-access details without a code", async (t) => {
  const { as } = await fixture(t);
  const params = new URLSearchParams(
    selectionParams(as, [BASIC, { ...BASIC, streams: [{ name: STREAM, fields: ["id"] }] }])
  );
  const result = callback(await fetch(`${as.authorization_endpoint}?${params}`, { redirect: "manual" }));
  assert.equal(result.get("error"), "invalid_authorization_details");
  assert.equal(result.has("code"), false);
});

test("PAR defers private source, stream and instance eligibility to owner review", async (t) => {
  const { peer, as } = await fixture(t);
  const required = { name: STREAM, fields: ["id"], necessity: "required" };
  const requests = [
    { ...BASIC, streams: [{ ...required, instance_ids: ["instance-a"] }] },
    { ...BASIC, streams: [{ ...required, instance_ids: ["not-connected"] }] },
    { ...BASIC, streams: [{ ...required, name: "private-stream" }] },
    { ...BASIC, source: { id: "urn:fixture:not-connected" }, streams: [required] },
  ] as const;
  const pushed = await Promise.all(
    requests.map((detail) => form(as.pushed_authorization_request_endpoint, selectionParams(as, [detail])))
  );
  assert.deepEqual(
    pushed.map(({ status }) => status),
    [201, 201, 201, 201]
  );
  const [eligible, ...unavailable] = await Promise.all(
    pushed.map((response) => json<{ request_uri: string }>(response))
  );
  peer.configureOwner({ deny: true });
  assert.ok(eligible);
  const declined = await resolvePar(as, eligible.request_uri);
  assert.equal(callback(declined).get("error"), "access_denied");

  peer.configureOwner({});
  for (const { request_uri: uri } of unavailable) {
    // biome-ignore lint/performance/noAwaitInLoops: each PAR handle belongs to a separate review.
    const refused = await resolvePar(as, uri);
    assert.deepEqual([...callback(refused)], [...callback(declined)]);
    assert.equal(refused.headers.get("location"), declined.headers.get("location"));
    assert.equal(refused.headers.get("cache-control"), declined.headers.get("cache-control"));
  }
  const query = new URLSearchParams(selectionParams(as, [requests[1]]));
  const direct = await fetch(`${as.authorization_endpoint}?${query}`, { redirect: "manual" });
  assert.deepEqual([...callback(direct)], [...callback(declined)]);

  const malformed = { ...requests[3], streams: [{ ...required, instance_ids: ["same", "same"] }] };
  await error(
    await form(as.pushed_authorization_request_endpoint, selectionParams(as, [malformed])),
    400,
    "invalid_authorization_details"
  );
});

test("PAR defers lifecycle recovery grant ownership to owner review", async (t) => {
  const { as } = await fixture(t);
  const { grant_id: id } = granted(await issue(as));
  const recovery = { type: RECOVERY, grant_ids: [id, "unknown-grant"] };
  const result = callback(await authorize(as, [recovery]));
  assert.deepEqual(Object.fromEntries(result), { error: "invalid_authorization_details", state: "round-trip" });
});

test("omits unavailable optional streams and keeps separately approved source grants", async (t) => {
  const stream = { name: STREAM, fields: ["id", "title"], requiredFields: ["id"], instanceIds: ["instance-a"] };
  const other = "urn:fixture:other";
  const { as } = await fixture(t, {
    sources: [
      {
        id: SOURCE,
        kind: "connector",
        version: "1",
        streams: [stream, { ...stream, name: "unavailable", instanceIds: [] }],
      },
      { id: other, kind: "connector", version: "2", streams: [{ ...stream, instanceIds: ["instance-b"] }] },
    ],
  });
  const unavailable = { name: "unavailable", fields: ["id"] };
  const first = granted(await issue(as, [{ ...BASIC, streams: [unavailable, ...BASIC.streams] }]));
  const second = granted(await issue(as, [{ ...BASIC, source: { id: other } }]));
  assert.deepEqual(
    first.streams.map(({ name }) => name),
    [STREAM]
  );
  assert.deepEqual(
    second.streams.map(({ name }) => name),
    [STREAM]
  );
  assert.equal(first.source.id, SOURCE);
  assert.equal(second.source.id, other);
  assert.notEqual(first.grant_id, second.grant_id);

  for (const streams of [[unavailable], [...BASIC.streams, { ...unavailable, necessity: "required" }]]) {
    // biome-ignore lint/performance/noAwaitInLoops: each selection must complete its own review.
    const refused = callback(await authorize(as, [{ ...BASIC, streams }]));
    assert.deepEqual(Object.fromEntries(refused), { error: "access_denied", state: "round-trip" });
  }
});

test("advertises an empty processing-permission set and rejects nonempty requests", async (t) => {
  const { as } = await fixture(t);
  assert.deepEqual(as.pdpp_processing_permissions_supported, []);
  const unsupported = ["https://pdpp.dev/processing/ai_training"];
  const unknown = ["urn:fixture:unknown-processing-permission"];
  for (const processing_permissions of [unsupported, unknown, [...unknown, ...unknown], "not-an-array", [1]]) {
    const params = selectionParams(as, [{ ...BASIC, processing_permissions }]);
    // biome-ignore lint/performance/noAwaitInLoops: each malformed or unsupported detail must be refused.
    await error(await form(as.pushed_authorization_request_endpoint, params), 400, "invalid_authorization_details");
  }
  const grant = granted(await issue(as, [{ ...BASIC, processing_permissions: [] }]));
  assert.equal(Object.hasOwn(grant, "processing_permissions"), false);
});

test("overlapping grants disclose only the narrowing bound to each token", async (t) => {
  const { peer, as } = await fixture(t);
  const path = `/v1/streams/${STREAM}/records`;
  const first = await issue(as);
  peer.configureOwner({ chooseStream: () => ({ fields: ["id"] }) });
  const second = await issue(as);
  assert.notEqual(granted(first).grant_id, granted(second).grant_id);
  const requestedTitle = `${path}?fields=title`;
  const [wide, narrow] = await Promise.all([
    get(peer, first.access_token, requestedTitle),
    get(peer, second.access_token, requestedTitle),
  ]);
  assert.equal(wide.status, 200);
  assert.ok((await json<ListPage>(wide)).data[0]?.data.title);
  await error(narrow, 403, "field_not_granted");

  const rows = await json<ListPage>(await get(peer, second.access_token, path));
  assert.ok(rows.data.length);
  assert.ok(rows.data.every(({ data }) => !Object.hasOwn(data, "title")));
});

test("separate approvals resolve their declarations and narrow within the requested ceiling", async (t) => {
  const other = "urn:fixture:other";
  const simpleStream = {
    name: "other_stream",
    fields: ["id", "label"],
    requiredFields: ["id"],
    instanceIds: ["other-a"],
  };
  const { peer, as } = await fixture(t, {
    clock: () => NOW,
    records: [
      {
        sourceId: SOURCE,
        stream: STREAM,
        id: "row-b",
        instance_id: "one",
        data: { id: "row-b", label: "Selected note", day: "2026-06-10" },
      },
      {
        sourceId: other,
        stream: simpleStream.name,
        id: "other-record",
        instance_id: "other-a",
        data: { id: "other-record", label: "Selected provider record" },
      },
    ],
    sources: [
      {
        id: SOURCE,
        kind: "connector",
        version: "approved-v2",
        streams: [
          {
            name: STREAM,
            fields: ["id", "label", "memo", "day"],
            requiredFields: ["id"],
            instanceIds: ["one", "two"],
            consentTime: { field: "day", type: "date" },
            cursorField: "day",
          },
          { ...simpleStream, name: "suggestions", instanceIds: ["one"] },
        ],
      },
      {
        id: other,
        kind: "provider_native",
        version: "provider-v1",
        streams: [simpleStream],
        presets: { initial: [{ name: "*", fields: ["*"] }] },
      },
    ],
  });
  const rich = {
    ...BASIC,
    purpose_code: "urn:fixture:custom-purpose",
    purpose_description: "Read selected notes",
    retention: { max_duration: "P7D", on_expiry: "delete" },
    client_claims: { commitments: ["Keep only the chosen notes"] },
    processing_permissions: [],
    streams: [
      {
        name: STREAM,
        necessity: "required",
        fields: ["label", "memo", "day"],
        instance_ids: ["one"],
        resources: ["row-a", "row-b"],
        time_range: { since: "2026-01-01", until: "2026-12-01" },
        minimum: { fields: ["label"], time_range: { since: "2026-06-01", until: "2026-07-01" } },
      },
      { name: "suggestions", necessity: "optional", fields: ["*"] },
    ],
  };
  const selectedPreset = {
    type: DATA,
    purpose_code: BASIC.purpose_code,
    access_mode: BASIC.access_mode,
    source: { id: other },
    selection_preset: "initial",
  };
  peer.configureOwner({ deny: true });
  assert.equal(callback(await authorize(as, [rich])).get("error"), "access_denied");
  peer.configureOwner({ chooseStream: () => ({ fields: ["id"] }) });
  assert.equal(callback(await authorize(as, [rich])).get("error"), "access_denied");
  assert.equal(peer.issuedAuthorizations().length, 0);

  peer.configureOwner({
    chooseStream: (_, stream) => {
      if (stream.name === "suggestions") {
        return null;
      }
      return stream.name === STREAM
        ? {
            fields: ["id", "label", "day"],
            resources: ["row-b"],
            timeRange: { since: "2026-06-01", until: "2026-08-01" },
          }
        : undefined;
    },
  });
  const tokens = await issue(as, [rich]);
  const otherTokens = await issue(as, [selectedPreset]);
  const first = granted(tokens);
  const second = granted(otherTokens);
  assert.deepEqual(first.streams, [
    {
      name: STREAM,
      fields: ["id", "label", "day"],
      required_fields: ["id"],
      instance_ids: ["one"],
      resources: ["row-b"],
      sort_field: "day",
      time_constraint: { field: "day", type: "date", since: "2026-06-01", until: "2026-08-01" },
    },
  ]);
  assert.deepEqual(first.retention, rich.retention);
  assert.equal(first.purpose_code, rich.purpose_code);
  assert.equal(first.purpose_description, rich.purpose_description);
  assert.deepEqual(first.source_declaration, { version: "approved-v2" });
  assert.equal(Object.hasOwn(first, "client_claims"), false);
  assert.equal(Object.hasOwn(first, "processing_permissions"), false);
  assert.deepEqual(second.streams[0]?.fields, ["id", "label"]);
  assert.equal(second.selection_preset, "initial");
  assert.equal(second.source.kind, "provider_native");
  assert.notEqual(first.grant_id, second.grant_id);
  assert.deepEqual(
    peer.issuedAuthorizations().map((row) => row.selection),
    [rich, selectedPreset]
  );
  const refreshToken = tokens.refresh_token;
  assert.ok(refreshToken);
  const refreshedResponse = await form(as.token_endpoint, {
    grant_type: "refresh_token",
    client_id: CLIENT,
    refresh_token: refreshToken,
  });
  assert.equal(refreshedResponse.status, 200);
  const refreshed = await json<Tokens>(refreshedResponse);
  assert.deepEqual(refreshed.authorization_details, tokens.authorization_details);
  async function assertStreamScope(token: string, allowed: string, denied: string, recordId: string) {
    assert.deepEqual(await json(await get(peer, token, "/v1/streams")), {
      object: "list",
      data: [{ object: "stream", name: allowed, record_count: 1 }],
    });
    const read = await get(peer, token, `/v1/streams/${allowed}/records`);
    assert.equal(read.status, 200);
    assert.deepEqual(
      (await json<ListPage>(read)).data.map(({ id }) => id),
      [recordId]
    );
    await error(await get(peer, token, `/v1/streams/${denied}/records`), 403, "grant_stream_not_allowed");
  }
  await assertStreamScope(tokens.access_token, STREAM, simpleStream.name, "row-b");
  await assertStreamScope(refreshed.access_token, STREAM, simpleStream.name, "row-b");
  await assertStreamScope(otherTokens.access_token, simpleStream.name, STREAM, "other-record");
  assert.ok(refreshed.refresh_token);
  const revoked = await form(as.revocation_endpoint, {
    client_id: CLIENT,
    token: refreshed.refresh_token,
    pdpp_disposition: "delete",
  });
  assert.equal(revoked.status, 200);
  assert.equal((await lifecycle(as, refreshToken, first.grant_id)).held_data, "erase");
  assert.deepEqual(await lifecycle(as, refreshToken, second.grant_id), {
    grant_id: second.grant_id,
    error: "invalid_grant",
  });
  assert.equal((await lifecycle(as, otherTokens.access_token, second.grant_id)).read_state, "active");
  const recovery = { type: RECOVERY, grant_ids: [first.grant_id, second.grant_id] };
  const lifecycleOnly = await issue(as, [recovery]);
  assert.deepEqual(lifecycleOnly.authorization_details, [recovery]);
  assert.equal(lifecycleOnly.refresh_token, undefined);
  assert.equal((await lifecycle(as, lifecycleOnly.access_token, first.grant_id)).held_data, "erase");
  assert.equal((await lifecycle(as, lifecycleOnly.access_token, second.grant_id)).read_state, "active");
  await error(await get(peer, lifecycleOnly.access_token, "/v1/streams"), 401, "authentication_error");
});

test("discovery leads to grant-scoped stream inventory, metadata, records and blob GET/HEAD", async (t) => {
  const { peer, as } = await fixture(t);
  const publicResponse = await fetch(`${peer.url}/v1/streams`);
  assert.equal(publicResponse.status, 401);
  assert.equal(
    publicResponse.headers.get("www-authenticate"),
    `Bearer resource_metadata="${peer.url}/.well-known/oauth-protected-resource"`
  );
  const resource = await json<{ pdpp_core_query_base: string; authorization_servers: string[] }>(
    await fetch(`${peer.url}/.well-known/oauth-protected-resource`)
  );
  assert.equal(resource.pdpp_core_query_base, `${peer.url}/v1`);
  assert.deepEqual(resource.authorization_servers, [as.issuer]);

  const selected = await issue(as, [{ ...BASIC, streams: [{ name: STREAM, fields: ["blob_ref"] }] }]);
  const bearer = selected.access_token;
  assert.deepEqual(await json<ListPage>(await get(peer, bearer, "/v1/streams")), {
    object: "list",
    data: [{ object: "stream", name: STREAM, record_count: 1 }],
  });
  const metadata = await get(peer, bearer, `/v1/streams/${STREAM}`);
  assert.equal(metadata.headers.get("pdpp-version"), "0.1");
  const stream = await json<{ schema: object }>(metadata);
  assert.deepEqual(stream.schema, { properties: { id: {}, blob_ref: {} }, required: ["id"] });
  assert.equal(Object.hasOwn(stream, "cursor_field"), false);
  assert.equal(Object.hasOwn(stream, "sort_field"), false);
  await error(await get(peer, bearer, "/v1/streams/other"), 403, "grant_stream_not_allowed");
  const badVersion = await get(peer, bearer, "/v1/streams", "GET", "0.1.0");
  assert.equal(badVersion.headers.get("pdpp-version"), null);
  await error(badVersion, 400, "unsupported_version");
  const record = await json<{ data: { blob_ref: { fetch_url: string } } }>(
    await get(peer, bearer, `/v1/streams/${STREAM}/records/row-a`)
  );
  assert.deepEqual(new Set(Object.keys(record.data)), new Set(["blob_ref", "id"]));
  const { fetch_url: url } = record.data.blob_ref;
  assert.equal(new URL(url, peer.url).searchParams.get("instance_id"), "instance-a");
  const blob = await get(peer, bearer, url);
  assert.equal(blob.status, 200);
  assert.equal(blob.headers.get("content-type"), "text/plain");
  assert.equal(blob.headers.get("cache-control"), "private, no-store");
  assert.equal(blob.headers.get("pdpp-version"), "0.1");
  assert.equal(await blob.text(), "PDPP fixture blob\n");
  const head = await get(peer, bearer, url, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), blob.headers.get("content-length"));
  assert.equal(await head.text(), "");

  await error(await get(peer, bearer, "/v1/blobs/blob-a"), 400, "invalid_request");
  await error(await get(peer, bearer, "/v1/blobs/blob-a?instance_id=other"), 404, "blob_not_found");
  const narrow = await issue(as);
  await error(await get(peer, narrow.access_token, url), 404, "blob_not_found");
  const excluded = await issue(as, [
    {
      ...BASIC,
      streams: [{ name: STREAM, fields: ["blob_ref"], resources: ["different-key"] }],
    },
  ]);
  await error(await get(peer, excluded.access_token, url), 404, "blob_not_found");
  const tooOld = await issue(as, [
    {
      ...BASIC,
      streams: [{ name: STREAM, fields: ["blob_ref"], time_range: { since: "2026-01-01T00:00:00.1Z" } }],
    },
  ]);
  await error(await get(peer, tooOld.access_token, url), 404, "blob_not_found");
  await error(
    await get(peer, narrow.access_token, `/v1/streams/${STREAM}/records?fields=blob_ref`),
    403,
    "field_not_granted"
  );
});

test("revocation, lifecycle recovery and erasure reports complete a public client's withdrawal", async (t) => {
  const { peer, as } = await fixture(t);
  const issued = await issue(as);
  const grant = granted(issued);
  const id = grant.grant_id;
  const firstRefresh = issued.refresh_token;
  assert.ok(firstRefresh);

  const records = await get(peer, issued.access_token, `/v1/streams/${STREAM}/records`);
  assert.equal(records.status, 200);
  assert.equal((await json<ListPage>(records)).data[0]?.data.title, "Notebook");
  assert.equal((await lifecycle(as, issued.access_token, id)).read_state, "active");
  assert.deepEqual(await lifecycle(as, issued.access_token, "unknown"), {
    grant_id: "unknown",
    error: "invalid_grant",
  });

  const rotated = await form(as.token_endpoint, {
    client_id: CLIENT,
    grant_type: "refresh_token",
    refresh_token: firstRefresh,
  });
  assert.equal(rotated.status, 200);
  const refreshed = await json<Tokens>(rotated);
  assert.deepEqual(granted(refreshed), grant);
  const currentRefresh = refreshed.refresh_token;
  assert.ok(currentRefresh && currentRefresh !== firstRefresh);

  const revoke = { client_id: CLIENT, token: currentRefresh, pdpp_disposition: "delete", reported_at: AT };
  peer.configureFault((request) =>
    request.path === new URL(as.revocation_endpoint).pathname
      ? { status: 503, body: { error: "temporarily_unavailable" }, headers: { "Retry-After": "5" } }
      : undefined
  );
  const transient = await form(as.revocation_endpoint, revoke);
  assert.equal(transient.headers.get("retry-after"), "5");
  await error(transient, 503, "temporarily_unavailable");
  assert.equal((await lifecycle(as, currentRefresh, id)).read_state, "active");
  peer.configureFault();

  await error(await form(as.revocation_endpoint, { ...revoke, pdpp_disposition: "other" }), 400, "invalid_request");
  assert.equal((await form(as.revocation_endpoint, revoke)).status, 200);
  assert.equal((await form(as.revocation_endpoint, revoke)).status, 200);
  const read = await get(peer, refreshed.access_token, "/v1/streams");
  assert.ok(read.headers.get("www-authenticate")?.includes('error="invalid_token"'));
  await error(read, 401, "grant_revoked");
  const ended = await lifecycle(as, firstRefresh, id);
  assert.deepEqual(await lifecycle(as, refreshed.access_token, id), ended);
  assert.equal(ended.read_state, "revoked");
  assert.equal(ended.ended_at, AT);
  assert.equal(ended.held_data, "erase");
  assert.ok(ended.erasure);
  assert.equal(ended.erasure.effective_at, AT);
  assert.equal(ended.erasure.stop_use_by, "2026-12-03T00:00:00.000Z");
  assert.deepEqual(
    peer.lifecycleReports().map((report) => report.report),
    ["received"]
  );
  const complete = { report: "completed", instruction_id: ended.erasure.instruction_id, reported_at: AT };
  assert.deepEqual(await lifecycle(as, currentRefresh, id, complete), {
    grant_id: id,
    error: "current_authentication_required",
  });

  peer.disableLifecycleToken(firstRefresh);
  await error(
    await form(as.pdpp_grant_lifecycle_endpoint, { token: firstRefresh, grant_id: id }),
    401,
    "invalid_token"
  );
  const recoveryRequest = { type: RECOVERY, grant_ids: [id] };
  await error(
    await form(as.pushed_authorization_request_endpoint, selectionParams(as, [BASIC, recoveryRequest])),
    400,
    "invalid_authorization_details"
  );
  const recovery = await issue(as, [recoveryRequest]);
  assert.equal(recovery.refresh_token, undefined);
  assert.deepEqual(recovery.authorization_details, [recoveryRequest]);
  await error(await get(peer, recovery.access_token, "/v1/streams"), 401, "authentication_error");
  assert.deepEqual(await lifecycle(as, recovery.access_token, id, { ...complete, instruction_id: "elsewhere" }), {
    grant_id: id,
    error: "invalid_instruction",
  });
  const retained = {
    ...complete,
    report: "retained",
    retained_until: "event: audit closed",
    retention_scope: "one record",
  };
  assert.deepEqual(await lifecycle(as, recovery.access_token, id, retained), ended);
  assert.deepEqual(await lifecycle(as, recovery.access_token, id, { ...retained, retained_until: "unknown" }), ended);
  assert.deepEqual(await lifecycle(as, recovery.access_token, id, complete), ended);
  assert.deepEqual(await lifecycle(as, recovery.access_token, id, complete), ended);
  assert.deepEqual(
    peer.lifecycleReports().map((report) => [report.report, report.retained_until]),
    [
      ["received", undefined],
      ["retained", "event: audit closed"],
      ["retained", "unknown"],
      ["completed", undefined],
    ]
  );
});

test("lifecycle disposition, superseded refresh revocation and expiry preserve the first ending", async (t) => {
  let now = NOW;
  const { peer, as } = await fixture(t, { clock: () => now, accessTokenSeconds: 3 });
  const exp = new Date(NOW + 10_000).toISOString();
  peer.configureOwner({ expiresAt: exp });
  const first = await issue(as);
  const id = granted(first).grant_id;
  const firstRefresh = first.refresh_token;
  assert.ok(firstRefresh);
  const rotated = await form(as.token_endpoint, {
    client_id: CLIENT,
    grant_type: "refresh_token",
    refresh_token: firstRefresh,
  });
  const second = await json<Tokens>(rotated);
  assert.equal(rotated.status, 200);
  assert.equal(
    (await form(as.revocation_endpoint, { client_id: CLIENT, token: firstRefresh, pdpp_disposition: "delete" })).status,
    200
  );
  assert.equal((await lifecycle(as, firstRefresh, id)).held_data, "permitted");
  assert.deepEqual(await lifecycle(as, second.access_token, id, { pdpp_disposition: "delete" }), {
    grant_id: id,
    error: "current_authentication_required",
  });
  now += 20_000;
  const recovery = await issue(as, [{ type: RECOVERY, grant_ids: [id] }]);
  const erase = await lifecycle(as, recovery.access_token, id, { pdpp_disposition: "delete" });
  assert.equal(erase.ended_at, AT);
  assert.equal(erase.read_state, "revoked");
  assert.ok(erase.erasure);
  assert.equal(erase.erasure.effective_at, new Date(now).toISOString());
  assert.deepEqual(peer.lifecycleReports(), []);
  await error(
    await form(as.pdpp_grant_lifecycle_endpoint, {
      token: recovery.access_token,
      grant_id: id,
      pdpp_disposition: "delete",
      report: "received",
    }),
    400,
    "invalid_request"
  );
  await error(
    await form(as.pdpp_grant_lifecycle_endpoint, {
      token: recovery.access_token,
      grant_id: id,
      pdpp_disposition: "delete",
      reported_at: "2026-12-02T00:00:00Z",
    }),
    400,
    "invalid_request"
  );
  assert.deepEqual(await lifecycle(as, recovery.access_token, id, { pdpp_disposition: "delete" }), erase);

  peer.configureOwner({});
  const once = await issue(as, [{ ...BASIC, access_mode: "single_use" }]);
  const onceId = granted(once).grant_id;
  assert.equal(once.refresh_token, undefined);
  assert.equal(once.expires_in, 3);
  now += 3000;
  assert.equal((await lifecycle(as, once.access_token, onceId)).read_state, "window_closed");
  await error(await get(peer, once.access_token, "/v1/streams"), 401, "authentication_error");
  peer.endGrant(onceId, "keep");
  const ended = await lifecycle(as, once.access_token, onceId);
  assert.equal(ended.read_state, "revoked");
  assert.equal(ended.held_data, "permitted");

  const expiresAt = new Date(now + 1000).toISOString();
  peer.configureOwner({ expiresAt });
  const expiring = await issue(as);
  const expiringId = granted(expiring).grant_id;
  now += 2000;
  peer.endGrant(expiringId, "delete");
  const expired = await lifecycle(as, expiring.access_token, expiringId);
  assert.equal(expired.read_state, "expired");
  assert.equal(expired.ended_at, expiresAt);
  assert.equal(expired.held_data, "erase");
});

test("client cursors pin their query and withhold records deleted after the first page", async (t) => {
  const row = (id: string, title: string, hidden: string) => ({
    sourceId: SOURCE,
    stream: STREAM,
    instance_id: "instance-a",
    id,
    data: { id, title, created_at: hidden },
  });
  const a = row("a", "first", AT);
  const b = row("b", "second", AT);
  const { peer, as } = await fixture(t, { clock: () => NOW, records: [a, b] });
  const first = await issue(as);
  const token = first.access_token;
  const path = `/v1/streams/${STREAM}/records`;
  const query = `${path}?changes_since=beginning&limit=1&order=asc`;
  const page = await json<ListPage>(await get(peer, token, query));
  assert.equal(page.has_more, true);
  assert.equal(page.data[0]?.id, "a");
  assert.ok(page.next_cursor);
  assert.equal(page.next_changes_since, undefined);
  await error(await get(peer, token, `${path}?changes_since=${page.next_cursor}&order=asc`), 400, "invalid_cursor");
  await error(
    await get(peer, token, `${path}?changes_since=beginning&cursor=${page.next_cursor}`),
    400,
    "invalid_cursor"
  );

  const other = await issue(as);
  await error(await get(peer, other.access_token, `${query}&cursor=${page.next_cursor}`), 400, "invalid_cursor");
  peer.replaceRecords([a]);
  peer.replaceRecords([a, b]);
  const last = await json<ListPage>(await get(peer, token, `${query}&cursor=${page.next_cursor}`));
  assert.deepEqual(last.data, []);
  assert.equal(last.has_more, false);
  assert.ok(last.next_changes_since);

  peer.replaceRecords([row("a", "first", "2026-11-30T00:00:00Z"), b]);
  const changes = await json<ListPage>(
    await get(peer, token, `${path}?changes_since=${last.next_changes_since}&order=asc`)
  );
  assert.deepEqual(
    changes.data.map((record: { id: string }) => record.id),
    ["b"]
  );
  peer.replaceRecords([a]);
  const deleted = await json<ListPage>(
    await get(peer, token, `${path}?changes_since=${changes.next_changes_since}&order=asc`)
  );
  assert.deepEqual(deleted.data, [
    { object: "record", stream: STREAM, instance_id: "instance-a", id: "b", deleted: true },
  ]);
});

test("a replay retires credentials without a grant ending and access-only revocation honors its scope", async (t) => {
  const { peer, as } = await fixture(t);
  const original = await issue(as);
  const id = granted(original).grant_id;
  const refresh = original.refresh_token;
  assert.ok(refresh);
  const refreshForm = { client_id: CLIENT, grant_type: "refresh_token", refresh_token: refresh };
  const accessRevocation = { client_id: CLIENT, token: original.access_token, pdpp_disposition: "delete" };
  assert.equal((await form(as.revocation_endpoint, accessRevocation)).status, 200);
  await error(await get(peer, original.access_token, "/v1/streams"), 401, "authentication_error");
  const sibling = await form(as.token_endpoint, refreshForm);
  assert.equal(sibling.status, 200);
  const rotated = await json<Tokens>(sibling);
  assert.equal((await lifecycle(as, rotated.access_token, id)).read_state, "active");
  assert.equal((await lifecycle(as, rotated.access_token, id)).held_data, "permitted");
  await error(await form(as.token_endpoint, refreshForm), 400, "invalid_grant");
  await error(await get(peer, rotated.access_token, "/v1/streams"), 401, "authentication_error");
  assert.equal((await lifecycle(as, refresh, id)).read_state, "active");
  assert.equal((await lifecycle(as, refresh, id)).held_data, "permitted");

  const single = await issue(as, [{ ...BASIC, access_mode: "single_use" }]);
  const singleId = granted(single).grant_id;
  assert.equal((await form(as.revocation_endpoint, { client_id: CLIENT, token: "unrecognized" })).status, 200);
  assert.equal((await lifecycle(as, single.access_token, singleId)).read_state, "active");
  assert.equal(
    (
      await form(as.revocation_endpoint, {
        client_id: CLIENT,
        token: single.access_token,
        pdpp_disposition: "delete",
      })
    ).status,
    200
  );
  const singleEnded = await lifecycle(as, single.access_token, singleId);
  assert.equal(singleEnded.read_state, "revoked");
  assert.equal(singleEnded.held_data, "erase");
  assert.equal((await lifecycle(as, refresh, id)).held_data, "permitted");
});

test("compound keys and resource references stay within the frozen target grant", async (t) => {
  const composite = ["a/b", "second"];
  const canonical = JSON.stringify(composite);
  const common = { sourceId: SOURCE, instance_id: "one" };
  const target = { ...common, stream: "targets", id: canonical, data: { key: "a/b", edition: "second" } };
  const link = { source_id: SOURCE, stream: target.stream, record_id: composite };
  const source = { ...common, stream: "links", id: "link", data: { id: "link", link } };
  const { peer, as } = await fixture(t, {
    clock: () => NOW,
    sources: [
      {
        id: SOURCE,
        kind: "connector",
        version: "1",
        streams: [
          {
            name: source.stream,
            fields: ["id", "link"],
            requiredFields: ["id"],
            instanceIds: ["one"],
            resourceRefFields: ["link"],
          },
          {
            name: target.stream,
            fields: ["key", "edition"],
            requiredFields: ["key", "edition"],
            instanceIds: ["one"],
            primaryKey: ["key", "edition"],
          },
        ],
      },
    ],
    records: [source, target],
  });
  const selected = { name: source.stream, fields: ["link"] };
  const targetRequest = { name: target.stream, fields: ["*"], resources: [canonical] };
  // Core 1190 and 1220–1222 defer canonical-key checks against private declarations.
  const noncanonical = { ...targetRequest, resources: ['["a/b", "second"]'] };
  const refused = callback(await authorize(as, [{ ...BASIC, streams: [noncanonical] }]));
  assert.deepEqual(Object.fromEntries(refused), { error: "access_denied", state: "round-trip" });
  const token = await issue(as, [{ ...BASIC, streams: [selected, targetRequest] }]);
  const path = "/v1/streams/links/records";
  const synced = await json<ListPage>(await get(peer, token.access_token, `${path}?changes_since=beginning`));
  assert.deepEqual(synced.data[0]?.data.link, { ...link, instance_id: "one" });
  const targetPath = `/v1/streams/targets/records/${encodeURIComponent(canonical)}`;
  assert.equal((await get(peer, token.access_token, targetPath)).status, 200);
  const restricted = await issue(as, [{ ...BASIC, streams: [selected] }]);
  const redacted = { source_id: SOURCE, stream: "targets", redacted: true };
  assert.deepEqual((await json<ListPage>(await get(peer, restricted.access_token, path))).data[0]?.data.link, redacted);
  peer.replaceRecords([source]);
  const changes = await json<ListPage>(
    await get(peer, token.access_token, `${path}?changes_since=${synced.next_changes_since}`)
  );
  assert.deepEqual(changes.data[0]?.data.link, redacted);
});

test("a confidential client can convey a disposition with a retired refresh credential", async (t) => {
  let now = NOW;
  const secret = "fixture confidential secret: +";
  const peer = await startClientFixture(undefined, { clientId: CLIENT, clientSecret: secret }, undefined, undefined, {
    clock: () => now,
  });
  t.after(() => peer.close());
  const as = await json<Metadata>(await fetch(`${peer.url}/.well-known/oauth-authorization-server`));
  const encoded = Buffer.from(`${CLIENT}:${encodeURIComponent(secret)}`).toString("base64");
  const post = (endpoint: string, body: URLSearchParams) =>
    fetch(endpoint, { method: "POST", body, headers: { Authorization: `Basic ${encoded}` } });
  const params = selectionParams(as, [{ ...BASIC, streams: [{ name: STREAM, view: "basic" }] }]);
  await error(await form(as.pushed_authorization_request_endpoint, params), 401, "invalid_client");
  // PAR authenticates first: a bad redirect_uri must not mask invalid_client.
  await error(await form(as.pushed_authorization_request_endpoint, { ...params, redirect_uri: "https://example.invalid/cb" }), 401, "invalid_client");
  async function issueConfidential(selection: Record<string, string>) {
    const pushed = await post(as.pushed_authorization_request_endpoint, new URLSearchParams(selection));
    assert.equal(pushed.status, 201);
    const { request_uri: uri } = await json<{ request_uri: string }>(pushed);
    const code = callback(await resolvePar(as, uri)).get("code");
    assert.ok(code);
    await error(await redeem(as, code), 401, "invalid_client");
    const response = await post(
      as.token_endpoint,
      new URLSearchParams({
        grant_type: "authorization_code",
        redirect_uri: `${as.issuer}/callback`,
        code,
        code_verifier: VERIFIER,
      })
    );
    assert.equal(response.status, 200);
    return await json<Tokens>(response);
  }
  const tokens = await issueConfidential(params);
  const first = granted(tokens).grant_id;
  const second = granted(await issueConfidential(selectionParams(as, [BASIC]))).grant_id;
  const life = as.pdpp_grant_lifecycle_endpoint;
  await error(await form(life, { grant_id: first }), 401, "invalid_client");
  const batch = new URLSearchParams([
    ["grant_id", second],
    ["grant_id", "unknown"],
    ["grant_id", first],
  ]);
  const result = await post(life, batch);
  assert.equal(result.status, 200);
  const { grants } = await json<{ grants: readonly Record<string, unknown>[] }>(result);
  assert.deepEqual(
    grants.map((entry) => entry.grant_id),
    [second, "unknown", first]
  );
  assert.deepEqual(grants[1], { grant_id: "unknown", error: "invalid_grant" });

  batch.set("pdpp_disposition", "delete");
  await error(await post(life, batch), 400, "invalid_request");
  const refresh = tokens.refresh_token;
  assert.ok(refresh);
  const rotated = await post(
    as.token_endpoint,
    new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh })
  );
  assert.equal(rotated.status, 200);
  const { refresh_token: successor } = await json<Tokens>(rotated);
  assert.ok(successor);
  assert.equal((await post(as.revocation_endpoint, new URLSearchParams({ token: successor }))).status, 200);
  const before = await json<{ grants: readonly LifecycleEntry[] }>(
    await post(life, new URLSearchParams({ grant_id: first }))
  );
  assert.equal(before.grants[0]?.read_state, "revoked");
  assert.equal(before.grants[0]?.held_data, "permitted");

  const choiceAt = now;
  const completedAt = choiceAt + 1000;
  now += 60_000;
  const revoked = await post(
    as.revocation_endpoint,
    new URLSearchParams({ token: refresh, pdpp_disposition: "delete", reported_at: new Date(choiceAt).toISOString() })
  );
  assert.equal(revoked.status, 200);
  const query = await post(life, new URLSearchParams({ grant_id: first }));
  const after = await json<{ grants: readonly LifecycleEntry[] }>(query);
  assert.equal(after.grants[0]?.read_state, "revoked");
  assert.equal(after.grants[0]?.ended_at, before.grants[0]?.ended_at);
  const erasure = after.grants[0]?.erasure;
  assert.ok(erasure);
  const report = await post(
    life,
    new URLSearchParams({
      grant_id: first,
      report: "completed",
      instruction_id: erasure.instruction_id,
      // The owner's authenticated choice is first receipt; the client completed
      // before the AS recorded the conveyed disposition.
      reported_at: new Date(completedAt).toISOString(),
    })
  );
  assert.equal(report.status, 200);
  assert.ok(
    peer
      .lifecycleReports()
      .some(
        ({ report: kind, reported_at }) => kind === "completed" && reported_at === new Date(completedAt).toISOString()
      )
  );
});

test("an interrupted in-memory revocation preserves its instruction through restart and recovery", async (t) => {
  const { peer, as } = await fixture(t);
  const first = await issue(as);
  const firstId = granted(first).grant_id;
  const refresh = first.refresh_token;
  assert.ok(refresh);
  const control = await issue(as);
  const { controls } = peer.tokenLifecycle;
  const revoke = () =>
    form(as.revocation_endpoint, { client_id: CLIENT, token: refresh, pdpp_disposition: "delete", reported_at: AT });

  await controls.crashAfterNextRevocation();
  await assert.rejects(revoke);
  await controls.restart();

  const beforeRetry = await lifecycle(as, refresh, firstId);
  assert.equal(beforeRetry.read_state, "revoked");
  assert.equal(beforeRetry.held_data, "erase");
  assert.ok(beforeRetry.erasure);
  await controls.advanceTo(NOW + 60_000);
  assert.equal((await revoke()).status, 200);
  assert.equal((await get(peer, control.access_token, "/v1/streams")).status, 200);

  await controls.crash();
  await assert.rejects(fetch(peer.tokenLifecycle.metadataUrl));
  await Promise.all([controls.restart(), controls.restart()]);
  const recovered = await issue(as, [{ type: RECOVERY, grant_ids: [firstId] }]);
  assert.equal(recovered.refresh_token, undefined);
  assert.deepEqual(await peer.tokenLifecycle.introspect(recovered.access_token), { active: false });
  await error(await get(peer, recovered.access_token, "/v1/streams"), 401, "authentication_error");
  const complete = { report: "completed", instruction_id: beforeRetry.erasure.instruction_id, reported_at: AT };
  const afterRetry = await lifecycle(as, recovered.access_token, firstId, complete);
  assert.equal(afterRetry.ended_at, beforeRetry.ended_at);
  assert.deepEqual(afterRetry.erasure, beforeRetry.erasure);
  assert.deepEqual(
    peer.lifecycleReports().map((report) => report.report),
    ["received", "completed"]
  );
});

test("the first request after a crash and restart does not reuse a connection the crash ended", async (t) => {
  // On a busy machine the runner can send its next request before it has read the close of a pooled connection
  // the crash ended. Crash and restart here leave the runner no turn to read it.
  const { peer, as } = await fixture(t);
  const first = await issue(as);
  const { controls } = peer.tokenLifecycle;

  await controls.crash();
  await controls.restart();

  assert.equal((await lifecycle(as, first.access_token, granted(first).grant_id)).read_state, "active");
});

test("a restart succeeds when another process has tried to take the fixture port while it was crashed", async (t) => {
  const { peer } = await fixture(t);
  const { controls, metadataUrl } = peer.tokenLifecycle;
  const port = Number(new URL(metadataUrl).port);

  await controls.crash();
  await assert.rejects(fetch(metadataUrl));
  // A neighbour process grabs the port if the fixture released it. The fixture must keep it.
  const thief = createServer((_request, response) => response.end("not the fixture"));
  t.after(() => closeLoopback(thief));
  await assert.rejects(
    listenLoopback(thief, port),
    { code: "EADDRINUSE" },
    `the crashed fixture released port ${port}`
  );

  await controls.restart();
  assert.equal(new URL(metadataUrl).port, String(port));
  assert.equal((await fetch(metadataUrl)).status, 200);
});
