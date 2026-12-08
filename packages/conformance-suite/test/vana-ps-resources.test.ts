// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { ObservedConformanceFailure } from "../src/harness/observed-conformance-failure.ts";
import { MissingFamilyInput, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { assessFamilies } from "../src/suite.ts";
import type { VanaFamilyConfig } from "../src/targets/vana-ps-families.ts";
import { vanaFamilies, vanaFamiliesWithSetup } from "../src/targets/vana-ps-families.ts";
import {
  VANA_RESOURCES_SOURCE_ID,
  vanaResources,
  vanaResourcesDeclaration,
  vanaResourcesScopes,
} from "../src/targets/vana-ps-resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";

const TEST_ROUTE_INGEST = /^\/v1\/streams\/(?<stream>[^/]+)\/records\/ingest$/u;
const TEST_ROUTE_RECORD = /^\/v1\/streams\/(?<stream>[^/]+)\/records\/(?<id>[^/]+)$/u;
const SERVER_BLOB = /^token-/u;
const REVIEW_SENTINEL = /review-sentinel-fx24/u;
const IRRELEVANT_REVIEW_FIELD = /irrelevant-review-field/u;
interface DeclaredStream {
  readonly consent_time_field: string;
  readonly cursor_field: string;
  readonly schema: { readonly properties: Record<string, { readonly format?: string }> };
  readonly selection: unknown;
}

const OWNER = "owner-bearer";
const HANDLE = "conformance-notes:0xowner";
const config = {
  baseUrl: "http://ps.test",
  clientId: "music_recommendations",
  redirectUri: "https://app.example.com/callback",
  ownerBootstrapToken: "boot-secret",
  purposeCode: "https://pdpp.dev/purpose/personalization",
};

interface Call {
  readonly body: string;
  readonly headers: Headers;
  readonly method: string;
  readonly path: string;
}

/** A fake Personal Server: one instance handle, an owner ingest route, an authorization journey. */
function fakeServer() {
  const calls: Call[] = [];
  const store = new Map<string, Record<string, unknown>>();
  const sessions: { streams: Record<string, unknown>[] }[] = [];
  let refuse = (_streams: readonly Record<string, unknown>[]): boolean => false;
  let reviewDrift: Record<string, unknown> = {};
  let reviewStatus = 200;
  const http = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    return request.text().then((body) => {
      const url = new URL(request.url);
      const call = { path: url.pathname + url.search, method: request.method, headers: request.headers, body };
      calls.push(call);
      const path = url.pathname;
      if (path === "/pdpp/v1/owner/token") {
        return Response.json({ access_token: OWNER });
      }
      if (path === "/pdpp/v1/authorize") {
        const [detail] = JSON.parse(body).authorization_details;
        if (refuse(detail.streams)) {
          return Response.json({ error: "invalid_request" }, { status: 400 });
        }
        sessions.push({ streams: detail.streams });
        return Response.json({ session_id: `s${sessions.length}` }, { status: 201 });
      }
      if (path.endsWith("/review")) {
        if (reviewStatus !== 200) {
          return Response.json({ marker: "irrelevant-review-field" }, { status: reviewStatus });
        }
        const session = sessions[Number(path.split("/").at(-2)?.slice(1)) - 1];
        const streams = (session?.streams ?? []).map((stream) => ({
          name: stream.name,
          fields: stream.fields,
          instance_ids: stream.instance_ids ?? [HANDLE],
          ...reviewDrift,
        }));
        return Response.json({ review: { review_digest: "digest", data: { streams } } });
      }
      if (path.endsWith("/approve")) {
        return Response.json({ redirect_uri: "https://app.example.com/callback?code=the-code", grant_id: "g1" });
      }
      if (path === "/pdpp/v1/token") {
        return Response.json({ access_token: `token-${sessions.length}` });
      }
      if (path === "/v1/blobs/ingest") {
        return Response.json({ blob_id: "blob_server_minted" });
      }
      const ingest = TEST_ROUTE_INGEST.exec(path);
      if (ingest?.groups) {
        const envelopes = JSON.parse(body) as { instance: string; key: string; op?: string; data?: object }[];
        for (const envelope of envelopes) {
          const key = `${ingest.groups.stream}/${envelope.instance}/${envelope.key}`;
          if (envelope.op === "delete") {
            store.delete(key);
          } else {
            store.set(key, envelope.data as Record<string, unknown>);
          }
        }
        return Response.json({ accepted: envelopes.length, rejected: [] });
      }
      const record = TEST_ROUTE_RECORD.exec(path);
      if (record?.groups) {
        // The pinned server's single-record read takes no `instance_id` (KNOWN_QUERY_PARAMS.getRecord is ["fields"]).
        if (url.searchParams.has("instance_id")) {
          return Response.json({ error: { code: "invalid_request" } }, { status: 400 });
        }
        const data = store.get(`${record.groups.stream}/${HANDLE}/${record.groups.id}`);
        return data ? Response.json({ data }) : Response.json({ error: { code: "not_found" } }, { status: 404 });
      }
      return Response.json({}, { status: 404 });
    });
  }) as typeof fetch;
  return {
    calls,
    http,
    store,
    refuseWhen: (rule: typeof refuse) => {
      refuse = rule;
    },
    reviewShows: (drift: Record<string, unknown>) => {
      reviewDrift = drift;
    },
    reviewStatus: (status: number) => {
      reviewStatus = status;
    },
  };
}

const seeded = async () => {
  const server = fakeServer();
  const { family, prepare } = vanaResources(config, server.http);
  await prepare();
  return { family, server };
};

test("the declaration declares every stream the cast names, with a scope row each", () => {
  const declaration = vanaResourcesDeclaration() as {
    source: { id: string };
    streams: (DeclaredStream & { name: string })[];
  };
  assert.equal(declaration.source.id, VANA_RESOURCES_SOURCE_ID);
  const names = declaration.streams.map(({ name }) => name);
  assert.deepEqual(
    names.sort((a, b) => String(a).localeCompare(String(b))),
    ["days", "folders", "moments", "notes", "tags"]
  );
  const alphabetical = (a: string, b: string) => a.localeCompare(b);
  assert.deepEqual(
    vanaResourcesScopes().sort(alphabetical),
    names.map((name) => `conformance-notes.${name}`).sort(alphabetical)
  );
  const notes = declaration.streams.find(({ name }) => name === "notes");
  assert.deepEqual(Object.keys(notes?.schema.properties ?? {}), [
    "id",
    "title",
    "body",
    "created_at",
    "blob_ref",
    "folder",
  ]);
  assert.equal(notes?.consent_time_field, "created_at");
  assert.equal(notes?.cursor_field, "created_at");
  assert.deepEqual(notes?.selection, { fields: true, resources: true });
  const days = declaration.streams.find(({ name }) => name === "days");
  assert.equal(days?.schema.properties.day?.format, "date", "a date stream declares a date, not a date-time");
});

test("preparing learns the server's instance handle and seeds the cast under it", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  assert.equal(cast.instances.first, HANDLE);
  assert.notEqual(cast.instances.second, HANDLE);
  assert.ok(server.store.has(`notes/${HANDLE}/${cast.records.shared}`));
  assert.ok(server.store.has(`days/${HANDLE}/d1`));
  assert.equal(
    [...server.store.keys()].some((key) => key.includes(cast.instances.second)),
    false,
    "no record is written under an instance the server cannot serve"
  );
  assert.equal(family.ownerToken, OWNER);
});

test("the fixture blob is uploaded and the record that references it carries the server's blob id", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  const blobbed = server.store.get(`notes/${HANDLE}/${cast.records.blobbed}`) as { blob_ref: { blob_id: string } };
  assert.equal(blobbed.blob_ref.blob_id, "blob_server_minted");
  const [blob, ...more] = family.fixture.blobs;
  assert.equal(more.length, 0);
  const { bytes, ...named } = blob ?? {};
  assert.deepEqual(named, {
    id: "blob_server_minted",
    instanceId: HANDLE,
    recordId: cast.records.blobbed,
    contentType: "text/plain",
  });
  // The witness a blob fetch is compared with is the bytes the family uploaded, never a read-back.
  const uploaded = server.calls.find(({ path }) => path.startsWith("/v1/blobs/ingest"));
  assert.equal(Buffer.from(bytes ?? []).toString(), uploaded?.body);
});

test("a grant goes through the real journey and returns the bearer the token route issued", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  const granted = await family.grant([
    {
      name: cast.streams.primary,
      fields: ["id", "title"],
      instanceIds: [cast.instances.first],
      resources: [cast.records.shared],
      timeRange: { since: "2026-01-01T00:00:00Z", until: "2027-01-01T00:00:00Z" },
    },
  ]);
  assert.equal(granted.grantId, "g1");
  assert.match(granted.token, SERVER_BLOB);
  const authorize = server.calls.filter(({ path }) => path === "/pdpp/v1/authorize").at(-1);
  const [detail] = JSON.parse(authorize?.body ?? "{}").authorization_details;
  assert.deepEqual(detail.streams, [
    {
      name: "notes",
      fields: ["id", "title"],
      instance_ids: [HANDLE],
      resources: [cast.records.shared],
      time_range: { since: "2026-01-01T00:00:00Z", until: "2027-01-01T00:00:00Z" },
    },
  ]);
  assert.equal(detail.source.id, VANA_RESOURCES_SOURCE_ID);
});

test("a grant the server refuses is a named missing input, not a pass or a fail", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  server.refuseWhen((streams) => JSON.stringify(streams).includes(cast.instances.second));
  await assert.rejects(
    family.grant([
      { name: cast.streams.primary, fields: ["id"], instanceIds: [cast.instances.first, cast.instances.second] },
    ]),
    MissingFamilyInput
  );
});

test("writes go through the owner ingest route, and a patch keeps the fields it does not name", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  const write = family.controls?.write;
  assert.ok(write);
  await write({
    kind: "patch",
    stream: cast.streams.primary,
    instanceId: HANDLE,
    id: cast.records.shared,
    data: { title: "Alpha again" },
  });
  const patched = server.store.get(`notes/${HANDLE}/${cast.records.shared}`);
  assert.equal(patched?.title, "Alpha again");
  assert.equal(patched?.body, "body of Alpha", "an untouched field survives the patch");
  assert.deepEqual(
    family.fixture.storedInstances,
    [HANDLE],
    "the family declares the one instance the server stores, so cases omit the optional instance_id"
  );
  assert.equal(patched?.id, cast.records.shared);
  await write({ kind: "remove", stream: cast.streams.primary, instanceId: HANDLE, id: cast.records.deletable });
  assert.equal(server.store.has(`notes/${HANDLE}/${cast.records.deletable}`), false);
  const ingests = server.calls.filter(({ path }) => path.endsWith("/records/ingest"));
  assert.ok(ingests.every(({ headers }) => headers.get("authorization") === `Bearer ${OWNER}`));
});

test("each case starts from the seeded store: a removed record returns and an added one is gone", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  const write = family.controls?.write;
  assert.ok(write);
  await write({ kind: "remove", stream: cast.streams.primary, instanceId: HANDLE, id: cast.records.deletable });
  await write({
    kind: "upsert",
    stream: cast.streams.primary,
    instanceId: HANDLE,
    id: cast.records.added,
    data: { title: "Seventh", created_at: "2026-04-01T00:00:00Z" },
  });
  assert.ok(server.store.has(`notes/${HANDLE}/${cast.records.added}`));
  await family.beforeCase?.();
  assert.ok(server.store.has(`notes/${HANDLE}/${cast.records.deletable}`));
  assert.equal(server.store.has(`notes/${HANDLE}/${cast.records.added}`), false);
});

test("a grant keeps the records its case wrote before asking for it", async () => {
  // A case that seeds its own records and then asks for a grant (4.6-5b) reads those records under the grant.
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  const write = family.controls?.write;
  assert.ok(write);
  await write({ kind: "remove", stream: cast.streams.primary, instanceId: HANDLE, id: cast.records.deletable });
  await write({
    kind: "upsert",
    stream: cast.streams.primary,
    instanceId: HANDLE,
    id: "Probe-Key",
    data: { title: "Probe-Key" },
  });
  await family.grant([{ name: cast.streams.primary, fields: ["id"], instanceIds: [HANDLE] }]);
  assert.ok(server.store.has(`notes/${HANDLE}/Probe-Key`));
  assert.equal(server.store.has(`notes/${HANDLE}/${cast.records.deletable}`), false);
});

test("a family used before it is prepared names the missing input rather than guessing identities", () => {
  const { family } = vanaResources(config, fakeServer().http);
  assert.throws(() => family.fixture, MissingFamilyInput);
});

test("the server's families now include resources, and preparing them is part of setup", async () => {
  const server = fakeServer();
  const full = {
    ...config,
    sourceId: "https://registry.pdpp.dev/connectors/spotify",
    stream: { name: "top_artists", fields: ["id"] },
  } satisfies VanaFamilyConfig;
  assert.ok(vanaFamilies(full, server.http).resources);
  const { families, prepare } = vanaFamiliesWithSetup(full, server.http);
  await prepare();
  assert.equal(families.resources?.fixture.cast.instances.first, HANDLE);
});

test("a case runs against a prepared fake server and reads the cast the server was seeded with", async () => {
  const { family } = await seeded();
  const probe = RESOURCE_CASES.find(({ caseId }) => caseId.startsWith("RS-16a/metadata-names-issuer-and-query-base"));
  assert.ok(probe);
  const outcome = await runFamilyCase(probe, { families: { resources: family } });
  assert.notEqual(outcome.outcome, undefined);
});

test("an ordinary resource probe requires Core 0.1 before judging the record projection", async (t) => {
  const { family } = await seeded();
  const versions: (string | null)[] = [];
  const send: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    const version = request.headers.get("PDPP-Version");
    versions.push(version);
    const headers = { "PDPP-Version": "2026-04-06" };
    return Promise.resolve(
      version === "0.1"
        ? Response.json({ error: { code: "unsupported_version" } }, { status: 400, headers })
        : Response.json({ data: [{ data: { id: "n1", title: "Synthetic title" } }] }, { headers })
    );
  };
  t.mock.method(globalThis, "fetch", send);
  const read = RESOURCE_CASES.find(({ caseId }) => caseId.endsWith("/required-fields-survive-narrowing"));
  assert.ok(read);

  const [result] = await runFamilyAssertions(read, { families: { resources: family } });

  assert.equal(result?.outcome, "not-verified");
  assert.ok(result.blockedBy?.includes("RS-11/http-contract-confirmation-on-read"));
  assert.deepEqual(versions, ["0.1"]);
});

test("every resource case without a prepared family reads Not verified, none passes or fails", async () => {
  const unprepared = vanaResources(config, fakeServer().http).family;
  const report = await assessFamilies({ families: { resources: unprepared }, targetId: "t", targetVersion: "1" }, [
    "resource-server",
  ]);
  const resourceCases = report.required.filter(({ caseId }) => caseId.startsWith("RS-"));
  assert.ok(resourceCases.length > 0);
  assert.ok(resourceCases.every(({ outcome }) => outcome === "not-verified"));
});

test("a reseed removes every record an earlier case wrote that the fixture does not hold", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  const write = family.controls?.write;
  assert.ok(write);
  await write({
    kind: "upsert",
    stream: cast.streams.primary,
    instanceId: HANDLE,
    id: "stray-record",
    data: { title: "Stray", created_at: "2026-04-01T00:00:00Z" },
  });
  assert.ok(server.store.has(`notes/${HANDLE}/stray-record`));
  await family.beforeCase?.();
  assert.equal(server.store.has(`notes/${HANDLE}/stray-record`), false);
});

test("a decoded review that shows a broader selection than requested is a conformance failure", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  server.reviewShows({ fields: ["id", "title", "body"] });
  await assert.rejects(
    family.grant([{ name: cast.streams.primary, fields: ["id"], instanceIds: [HANDLE] }]),
    ObservedConformanceFailure
  );
  server.reviewShows({ instance_ids: [HANDLE, `${HANDLE}-other`] });
  await assert.rejects(
    family.grant([{ name: cast.streams.primary, fields: ["id"], instanceIds: [HANDLE] }]),
    ObservedConformanceFailure
  );
  server.reviewShows({ name: "other_stream" });
  await assert.rejects(
    family.grant([{ name: cast.streams.primary, fields: ["id"], instanceIds: [HANDLE] }]),
    ObservedConformanceFailure
  );
});

test("review mismatch evidence excludes irrelevant server-controlled fields", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  server.reviewShows({ fields: ["id", "title", "body"], inert_marker: "review-sentinel-fx24" });
  await assert.rejects(
    family.grant([{ name: cast.streams.primary, fields: ["id"], instanceIds: [HANDLE] }]),
    (error: unknown) => {
      assert.ok(error instanceof ObservedConformanceFailure);
      assert.doesNotMatch(JSON.stringify(error.evidence), REVIEW_SENTINEL);
      return true;
    }
  );
});

test("a decoded review that names no streams is a conformance failure", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  server.reviewShows({ fields: undefined });
  await assert.rejects(
    family.grant([{ name: cast.streams.primary, fields: ["id"], instanceIds: [HANDLE] }]),
    ObservedConformanceFailure
  );
});

test("a review 503 is missing input and its body does not enter failure evidence", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  server.reviewStatus(503);
  await assert.rejects(
    family.grant([{ name: cast.streams.primary, fields: ["id"], instanceIds: [HANDLE] }]),
    (error: unknown) => {
      assert.ok(error instanceof MissingFamilyInput);
      assert.doesNotMatch(error.message, IRRELEVANT_REVIEW_FIELD);
      return true;
    }
  );
});

test("a patch whose current record could not be read is a missing input, not a patch over nothing", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  const write = family.controls?.write;
  assert.ok(write);
  server.store.delete(`notes/${HANDLE}/${cast.records.shared}`);
  await assert.rejects(
    write({
      kind: "patch",
      stream: cast.streams.primary,
      instanceId: HANDLE,
      id: cast.records.shared,
      data: { title: "x" },
    }),
    MissingFamilyInput
  );
});

/** The fake server, with its co-located introspection answering the RS-side bindings given. */
async function seededWithBindings(bindings: (token: string) => readonly Record<string, unknown>[]) {
  const server = fakeServer();
  const http = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    if (new URL(request.url).pathname !== "/pdpp/v1/introspect") {
      return server.http(request);
    }
    return request.text().then((body) => {
      const token = new URLSearchParams(body).get("token") ?? "";
      return request.headers.get("authorization") === `Bearer ${OWNER}`
        ? Response.json({ active: true, pdpp_instance_bindings: bindings(token) })
        : Response.json({ error: "invalid_client" }, { status: 401 });
    });
  }) as typeof fetch;
  const { family, prepare } = vanaResources(config, http);
  await prepare();
  return { family, server };
}

const notes = (family: { fixture: { cast: { streams: { primary: string }; instances: { first: string } } } }) => [
  { name: family.fixture.cast.streams.primary, fields: ["id"], instanceIds: [family.fixture.cast.instances.first] },
];

test("a grant names the pairwise handle its client is served, from the server's own RS-side binding", async () => {
  const { family } = await seededWithBindings(() => [
    { source_id: VANA_RESOURCES_SOURCE_ID, stream: "notes", instance_id: "pwi_client", rs_instance: HANDLE },
  ]);
  const granted = await family.grant(notes(family));
  assert.deepEqual(granted.handles, { [HANDLE]: "pwi_client" });
});

test("a grant names no client handle when the binding is not the cast's instance, or is ambiguous", async () => {
  for (const bindings of [
    [{ stream: "notes", instance_id: "pwi_client", rs_instance: "some-other-store" }],
    [
      { stream: "notes", instance_id: "pwi_a", rs_instance: HANDLE },
      { stream: "tags", instance_id: "pwi_b", rs_instance: HANDLE },
    ],
    [{ stream: "notes", instance_id: HANDLE, rs_instance: HANDLE }],
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: one fake server per binding set, in order
    const { family } = await seededWithBindings(() => bindings);
    const granted = await family.grant(notes(family));
    assert.equal(granted.handles, undefined, JSON.stringify(bindings));
  }
});

test("a selection that names the cast's second instance names the target's one-instance store, and asks nothing", async () => {
  const { family, server } = await seeded();
  const { cast } = family.fixture;
  const before = server.calls.length;
  await assert.rejects(
    family.grant([{ name: cast.streams.primary, fields: ["id"], instanceIds: [cast.instances.second] }]),
    (error: unknown) => error instanceof MissingFamilyInput && error.message.includes("second stored instance")
  );
  assert.equal(server.calls.length, before);
});
