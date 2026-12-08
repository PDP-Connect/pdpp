// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The resources family for the Vana Personal Server, built from the server's own routes.
//
// The fixture is the stand-in's cast (`resourceData`) seeded through the owner-authenticated
// ingest and blob routes, and read back through ordinary client grants issued by the real
// authorization journey (authorize, review, approve, PKCE exchange). Nothing here reaches the
// server's database. docs/targets/vana-personal-server.md lists what this family supplies and
// what it cannot.
//
// This server derives one instance handle per source (`singleInstanceInventory` in
// packages/server/src/pdpp/deployment.ts), so the cast's second instance cannot exist. A grant
// that names it is refused by the server's own eligibility check and reads Not verified.

import type { ClientFixtureRecord } from "../harness/client-resources.ts";
import type {
  ResourceCast,
  ResourceGrant,
  ResourceStreamFixture,
  ResourceStreamSelection,
  ResourcesFamily,
  ResourceWrite,
} from "../harness/families/resources.ts";
import { capturedExchanges } from "../harness/http.ts";
import { ObservedConformanceFailure } from "../harness/observed-conformance-failure.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import { DEFAULT_NAMES, resourceData } from "../harness/standins/resources-data.ts";
import { mintOwnerToken, writeQuery } from "./vana-ps-owner.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

/** The source the resource cases read. The boot script declares it and holds a scope row per stream. */
export const VANA_RESOURCES_SOURCE_ID = "https://registry.pdpp.dev/connectors/conformance-notes";

export interface VanaResourcesConfig {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly ownerBootstrapToken: string;
  readonly purposeCode: string;
  readonly redirectUri: string;
  readonly sourceId?: string;
}

const TRAILING_SLASH = /\/$/u;
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";
const PKCE_VERIFIER = "pdpp-conformance-verifier-0000000000000000000000000000";

export const VANA_RESOURCES_LIMITS: readonly string[] = [
  "This server derives one instance handle per source, so a grant that names a second instance is refused and the cases that need one read Not verified.",
  "The family seeds its own fixture through the owner ingest and blob routes and restores it before each case.",
  "Sampled: every blob's media type is one the run uploaded (text/plain for the family blob, image/jpeg for the configured blob), so a pass on 4.10-1 or 8.L2367a shows the server returns a well-formed type it was given, not that it refuses an invalid one.",
  "Sampled: the fixture's frozen field floor is its primary key id alone, so a pass on 4.3-1, 8.L2223b or RS-30c shows the floor kept for a key field only.",
];

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

/** The declaration property for one fixture field. The cases fix these names. */
function property(stream: ResourceStreamFixture, field: string): Json {
  if (field === "blob_ref" || field === "folder") {
    return { type: "object" };
  }
  if (stream.consentTime?.field === field) {
    // The fixture holds a record whose time is null (the cases read how a null time is treated), and the
    // server checks every written record against this schema, so the schema states that the time may be null.
    return { type: ["string", "null"], format: stream.consentTime.type };
  }
  return { type: "string" };
}

/** The source declaration the server boots with, derived from the cast's stream fixtures. */
export function vanaResourcesDeclaration(sourceId: string = VANA_RESOURCES_SOURCE_ID): Json {
  const { streamFixtures, sources } = resourceData();
  const cursors = new Map((sources[0]?.streams ?? []).map((stream) => [stream.name, stream.cursorField]));
  return {
    protocol_version: "0.1.0",
    source: { kind: "connector", id: sourceId },
    declaration_version: "2026-12-04",
    publisher: { id: "https://pdpp.dev/conformance-suite" },
    display: { name: "Conformance notes" },
    streams: streamFixtures.map((stream) => ({
      name: stream.name,
      description: `Seeded ${stream.name} for the resource cases.`,
      display: { label: stream.name },
      semantics: "mutable_state",
      schema: {
        $schema: SCHEMA_DIALECT,
        type: "object",
        properties: Object.fromEntries(stream.fields.map((field) => [field, property(stream, field)])),
        required: [...stream.requiredFields],
        additionalProperties: false,
      },
      primary_key: ["id"],
      ...(cursors.get(stream.name) ? { cursor_field: cursors.get(stream.name) } : {}),
      ...(stream.consentTime ? { consent_time_field: stream.consentTime.field } : {}),
      selection: { fields: true, resources: stream.name === DEFAULT_NAMES.streams.primary },
    })),
    extensions: {},
  };
}

/** The scope rows the server needs to serve the declaration: one per stream, `<connector>.<stream>`. */
export function vanaResourcesScopes(sourceId: string = VANA_RESOURCES_SOURCE_ID): string[] {
  const connector = sourceId.split("/").filter(Boolean).pop() ?? sourceId;
  return resourceData().streamFixtures.map((stream) => `${connector}.${stream.name}`);
}

/**
 * Why the server's review does not show exactly the requested streams, or `undefined` when it does.
 * The review is the artifact the owner approves (Core 7.2: stream names, fields, resolved instance handles),
 * so a grant is issued for what it shows; a review that cannot be read cannot vouch for the grant.
 */
type ReviewMismatch = "missing-streams" | "stream-count" | "missing-stream" | "fields" | "instances";

function reviewShowsSelection(reviewed: Json, requested: readonly Json[]): ReviewMismatch | undefined {
  const shown = object(reviewed.data).streams;
  if (!Array.isArray(shown)) {
    return "missing-streams";
  }
  if (shown.length !== requested.length) {
    return "stream-count";
  }
  const same = (a: unknown, b: unknown) =>
    Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    [...a].sort((x, y) => String(x).localeCompare(String(y))).join("\n") ===
      [...b].sort((x, y) => String(x).localeCompare(String(y))).join("\n");
  for (const want of requested) {
    const got = shown.map(object).find((stream) => stream.name === want.name);
    if (!got) {
      return "missing-stream";
    }
    const required = Array.isArray(got.required_fields) ? got.required_fields : [];
    const wantFields = [...new Set([...(want.fields as unknown[]), ...required])];
    if (!(same(got.fields, wantFields) || same(got.fields, want.fields))) {
      return "fields";
    }
    if (!same(got.instance_ids, want.instance_ids)) {
      return "instances";
    }
  }
  return undefined;
}

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

export interface VanaResources {
  readonly family: ResourcesFamily;
  /** Learn the instance handle, mint the owner bearer and seed the fixture. Run once, before the cases. */
  readonly prepare: () => Promise<void>;
}

/** The resources family the server can supply, with the fixture it seeds. Call `prepare` before the cases. */
export function vanaResources(config: VanaResourcesConfig, http: Fetch = fetch): VanaResources {
  const sourceId = config.sourceId ?? VANA_RESOURCES_SOURCE_ID;
  const base = config.baseUrl.replace(TRAILING_SLASH, "");
  const connector = sourceId.split("/").filter(Boolean).pop() ?? sourceId;
  let owner: string | undefined;
  let data: ReturnType<typeof resourceData> | undefined;
  let blobId: string | undefined;
  // Keys (stream, instance, id) a case wrote that the seeded fixture does not hold; a reseed deletes them.
  const strayWrites = new Map<string, { stream: string; instance: string; key: string }>();
  const blobs: { bytes: Uint8Array; id: string; instanceId: string; recordId: string; contentType: string }[] = [];

  const need = <T>(value: T | undefined, name: string): T => {
    if (value === undefined) {
      throw new MissingFamilyInput(name);
    }
    return value;
  };

  const ownerBearer = async (): Promise<string> => {
    const token = await mintOwnerToken(base, config.ownerBootstrapToken, sourceId, http);
    if (token === null) {
      throw new MissingFamilyInput("An owner credential the server accepts at /pdpp/v1/owner/token");
    }
    return token;
  };

  const authorize = async (
    streams: readonly Json[],
    bearer: string
  ): Promise<{ readonly sessionId: string; readonly failed?: undefined } | { readonly failed: string }> => {
    const response = await http(`${base}/pdpp/v1/authorize`, {
      method: "POST",
      headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
      body: JSON.stringify({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        code_challenge: await s256(PKCE_VERIFIER),
        code_challenge_method: "S256",
        client_display: { name: "pdpp-conformance-suite" },
        authorization_details: [
          {
            type: DATA_ACCESS_TYPE,
            source: { id: sourceId },
            purpose_code: config.purposeCode,
            access_mode: "continuous",
            streams,
          },
        ],
      }),
    });
    const body = object(await response.json().catch(() => undefined));
    return typeof body.session_id === "string" && response.status === 201
      ? { sessionId: body.session_id }
      : { failed: `authorize ${response.status}` };
  };

  const review = async (sessionId: string, bearer: string): Promise<{ status: number; artifact?: Json }> => {
    const response = await http(`${base}/pdpp/v1/authorize/${encodeURIComponent(sessionId)}/review`, {
      headers: { authorization: `Bearer ${bearer}` },
    });
    // A refused review carries no handle or digest the run may use, whatever JSON it holds.
    if (!response.ok) {
      return { status: response.status };
    }
    const payload = await response.json().catch(() => undefined);
    const artifact =
      typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>).review : undefined;
    return typeof artifact === "object" && artifact !== null && !Array.isArray(artifact)
      ? { status: response.status, artifact: artifact as Json }
      : { status: response.status };
  };

  /** The one instance handle the server's review publishes for the source. */
  const learnInstance = async (bearer: string): Promise<string> => {
    const { primary } = DEFAULT_NAMES.streams;
    const session = await authorize([{ name: primary, fields: ["id"] }], bearer);
    if (session.failed !== undefined) {
      throw new MissingFamilyInput(`The server's instance handle for ${sourceId} (${session.failed})`);
    }
    const reviewed = await review(session.sessionId, bearer);
    if (!reviewed.artifact) {
      throw new MissingFamilyInput(`The server's instance handle for ${sourceId} (review answered ${reviewed.status})`);
    }
    const [stream] = Array.isArray(object(reviewed.artifact.data).streams)
      ? (object(reviewed.artifact.data).streams as unknown[])
      : [];
    const [handle] = Array.isArray(object(stream).instance_ids) ? (object(stream).instance_ids as unknown[]) : [];
    if (typeof handle !== "string") {
      throw new MissingFamilyInput(`The server's instance handle for ${sourceId} (the review named none)`);
    }
    return handle;
  };

  const ingest = async (stream: string, envelopes: readonly Json[]): Promise<void> => {
    const response = await http(
      `${base}/v1/streams/${encodeURIComponent(stream)}/records/ingest?${writeQuery(sourceId)}`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${need(owner, "An owner bearer")}`, "content-type": "application/json" },
        body: JSON.stringify(envelopes),
      }
    );
    const body = object(await response.json().catch(() => undefined));
    // The seed counts only on a decoded reply that rejects none and covers exactly the records sent. A record the
    // store already holds with identical data is reported as unchanged, not accepted, and is still seeded.
    const rejected = Array.isArray(body.rejected) ? body.rejected.length : undefined;
    const unchanged = body.unchanged === undefined ? 0 : body.unchanged;
    const covered =
      typeof body.accepted === "number" && typeof unchanged === "number" ? body.accepted + unchanged : undefined;
    if (!response.ok || rejected !== 0 || covered !== envelopes.length) {
      if (process.env.VANA_TRACE) {
        process.stderr.write(`  ingest ${stream} -> ${response.status} ${JSON.stringify(body).slice(0, 600)}\n`);
      }
      throw new MissingFamilyInput(
        `A store write the server accepts: ${stream} ingest answered ${response.status} without accepting or already holding exactly the ${envelopes.length} records sent`
      );
    }
  };

  const now = () => new Date().toISOString();
  const strayKey = (stream: string, instance: string, id: string) => JSON.stringify([stream, instance, id]);

  const upsertEnvelope = (record: ClientFixtureRecord): Json => ({
    instance: record.instance_id,
    key: record.id,
    emitted_at: now(),
    data: withBlob(record.data),
  });

  /** Fixture records name the stand-in's blob; the server mints its own id on upload. */
  function withBlob(record: Json): Json {
    const ref = object(record.blob_ref);
    return blobId && typeof ref.blob_id === "string" ? { ...record, blob_ref: { ...ref, blob_id: blobId } } : record;
  }

  /** Put the fixture back as the cases expect to find it. */
  const reseed = async (): Promise<void> => {
    const seeded = need(data, "The fixture seeded");
    // Only the instance the server serves. The cast's second instance has no store here.
    const fixture = seeded.initialRecords().filter(({ instance_id }) => instance_id === seeded.cast.instances.first);
    const byStream = Map.groupBy(fixture, ({ stream }) => stream);
    for (const [stream, records] of byStream) {
      // biome-ignore lint/performance/noAwaitInLoops: one ingest at a time keeps the store's write order stable
      await ingest(stream, records.map(upsertEnvelope));
    }
    const heldByFixture = new Set(fixture.map(({ stream, instance_id, id }) => strayKey(stream, instance_id, id)));
    for (const [key, stray] of [...strayWrites]) {
      if (!heldByFixture.has(key)) {
        // biome-ignore lint/performance/noAwaitInLoops: one delete at a time keeps the store's write order stable
        await ingest(stray.stream, [{ instance: stray.instance, key: stray.key, emitted_at: now(), op: "delete" }]);
      }
      strayWrites.delete(key);
    }
  };

  const uploadBlob = async (): Promise<void> => {
    const fixture = need(data, "The fixture seeded").blob;
    const response = await http(`${base}/v1/blobs/ingest?${writeQuery(sourceId, { instance: fixture.instanceId })}`, {
      method: "POST",
      headers: { authorization: `Bearer ${need(owner, "An owner bearer")}`, "content-type": fixture.contentType },
      body: Uint8Array.from(fixture.bytes),
    });
    const body = object(await response.json().catch(() => undefined));
    if (!(response.ok && typeof body.blob_id === "string")) {
      throw new MissingFamilyInput(`A blob upload the server accepts (/v1/blobs/ingest answered ${response.status})`);
    }
    blobId = body.blob_id;
    blobs.push({
      // The bytes the family sent, never read back from the server: the witness a blob fetch is compared with.
      bytes: Uint8Array.from(fixture.bytes),
      id: body.blob_id,
      instanceId: fixture.instanceId,
      recordId: need(data, "The fixture seeded").cast.records.blobbed,
      contentType: fixture.contentType,
    });
  };

  const prepare = async (): Promise<void> => {
    owner = await ownerBearer();
    family.ownerToken = owner;
    const first = await learnInstance(owner);
    // A second and an absent handle in the server's own form. The server serves neither.
    const [, subject = ""] = first.split(":");
    data = resourceData({
      ...DEFAULT_NAMES,
      instances: { first, second: `${connector}-second:${subject}`, absent: `${connector}-absent:${subject}` },
    });
    blobs.length = 0;
    await uploadBlob();
    await reseed();
  };

  /** The selection as the authorize request carries it. The cast's second instance has no store to grant. */
  const requestedStreams = (selections: readonly ResourceStreamSelection[]) => {
    const { second } = need(data, "The fixture seeded").cast.instances;
    if (selections.some(({ instanceIds }) => instanceIds.includes(second))) {
      throw new MissingFamilyInput(
        "A second stored instance of the source (this server keeps one instance per source, and the selection names the case's second instance)"
      );
    }
    return selections.map((selection) => ({
      name: selection.name,
      fields: [...selection.fields],
      instance_ids: [...selection.instanceIds],
      ...(selection.resources ? { resources: [...selection.resources] } : {}),
      ...(selection.timeRange ? { time_range: { ...selection.timeRange } } : {}),
    }));
  };

  /** Redeem an approved code as the pre-registered client, with the PKCE verifier. */
  const redeem = async (code: string): Promise<string> => {
    const exchanged = await http(`${base}/pdpp/v1/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        code_verifier: PKCE_VERIFIER,
      }).toString(),
    });
    const token = object(await exchanged.json().catch(() => undefined));
    if (!(exchanged.ok && typeof token.access_token === "string")) {
      throw new MissingFamilyInput(`A token for the approved grant (token ${exchanged.status})`);
    }
    return token.access_token;
  };

  const grant = async (selections: readonly ResourceStreamSelection[]): Promise<ResourceGrant> => {
    const bearer = need(owner, "An owner bearer");
    const streams = requestedStreams(selections);
    const session = await authorize(streams, bearer);
    if (session.failed !== undefined) {
      throw new MissingFamilyInput(`A client grant the server issues for this selection (${session.failed})`);
    }
    const reviewResult = await review(session.sessionId, bearer);
    if (!reviewResult.artifact) {
      throw new MissingFamilyInput(`An owner review for this selection (review answered ${reviewResult.status})`);
    }
    const reviewed = reviewResult.artifact;
    const mismatch = reviewShowsSelection(reviewed, streams);
    if (mismatch !== undefined) {
      const reviewedStreams = object(reviewed.data).streams;
      throw new ObservedConformanceFailure(
        `The decoded owner review did not preserve the requested selection (${mismatch}).`,
        // The review GET the adapter made, shape-only. The suite's URL redaction decides what of the
        // session path is published; when it publishes nothing the failure carries no exchange.
        capturedExchanges({
          request: {
            method: "GET",
            url: `${base}/pdpp/v1/authorize/${encodeURIComponent(session.sessionId)}/review`,
            headerNames: ["authorization"],
          },
          status: reviewResult.status,
          body: {
            requestedStreamCount: streams.length,
            reviewedStreamCount: Array.isArray(reviewedStreams) ? reviewedStreams.length : null,
          },
        })
      );
    }
    const approved = await http(`${base}/pdpp/v1/authorize/${encodeURIComponent(session.sessionId)}/approve`, {
      method: "POST",
      headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
      body: JSON.stringify(typeof reviewed.review_digest === "string" ? { review_digest: reviewed.review_digest } : {}),
    });
    const approval = object(await approved.json().catch(() => undefined));
    const code =
      typeof approval.redirect_uri === "string" ? new URL(approval.redirect_uri).searchParams.get("code") : null;
    if (!(approved.ok && code && typeof approval.grant_id === "string")) {
      throw new MissingFamilyInput(
        `A client grant the server approves for this selection (approve ${approved.status})`
      );
    }
    const token = await redeem(code);
    const handles = await servedHandles(token);
    return {
      grantId: approval.grant_id,
      token,
      ...(Object.keys(handles).length > 0 ? { handles } : {}),
    };
  };

  /**
   * The handle the client is served for each cast instance. The server gives a client pairwise handles (Core
   * 1429), so a client read carries a handle the cast does not name. Its co-located introspection, called with
   * the owner bearer as the RS would, reports in `pdpp_instance_bindings` the stored instance each handle names
   * (`rs_instance`, Core 2002). This server names a stored instance by the owner's handle, which is the cast's
   * own, so a binding maps a cast instance only when its `rs_instance` is exactly that handle, and only when
   * every binding for it names one handle. Nothing is mapped by position.
   */
  const servedHandles = async (clientToken: string): Promise<Record<string, string>> => {
    const response = await http(`${base}/pdpp/v1/introspect`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${need(owner, "An owner bearer")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ token: clientToken }).toString(),
    });
    const body = object(await response.json().catch(() => undefined));
    const bindings = response.ok && Array.isArray(body.pdpp_instance_bindings) ? body.pdpp_instance_bindings : [];
    const cast = new Set(Object.values(need(data, "The fixture seeded").cast.instances));
    const served = new Map<string, Set<string>>();
    for (const entry of bindings) {
      const { instance_id: handle, rs_instance: stored } = object(entry);
      if (typeof handle === "string" && typeof stored === "string" && cast.has(stored)) {
        served.set(stored, (served.get(stored) ?? new Set()).add(handle));
      }
    }
    return Object.fromEntries(
      [...served].flatMap(([instance, handles]) =>
        handles.size === 1 && !handles.has(instance) ? [[instance, [...handles][0] as string]] : []
      )
    );
  };

  const write = async (change: ResourceWrite): Promise<void> => {
    need(data, "The fixture seeded");
    if (change.kind !== "remove") {
      strayWrites.set(strayKey(change.stream, change.instanceId, change.id), {
        stream: change.stream,
        instance: change.instanceId,
        key: change.id,
      });
    }
    if (change.kind === "remove") {
      await ingest(change.stream, [{ instance: change.instanceId, key: change.id, emitted_at: now(), op: "delete" }]);
      return;
    }
    let existing: Json = {};
    if (change.kind === "patch") {
      // The server serves one instance, so the read needs no `instance_id` (Core 2336 makes it optional
      // then); this server's record read refuses the parameter, and a refused read would patch over nothing.
      const read = await http(
        `${base}/v1/streams/${encodeURIComponent(change.stream)}/records/${encodeURIComponent(change.id)}`,
        { headers: { authorization: `Bearer ${need(owner, "An owner bearer")}` } }
      );
      if (!read.ok) {
        throw new MissingFamilyInput(
          `The current record to patch (${change.stream}/${change.id} read answered ${read.status})`
        );
      }
      existing = object(object(await read.json().catch(() => undefined)).data);
    }
    await ingest(change.stream, [
      {
        instance: change.instanceId,
        key: change.id,
        emitted_at: now(),
        data: { ...existing, ...change.data, id: change.id },
      },
    ]);
  };

  const family: { -readonly [K in keyof ResourcesFamily]: ResourcesFamily[K] } = {
    kind: "resources",
    limits: VANA_RESOURCES_LIMITS,
    // The server's store lives across cases, so each case starts from the seeded fixture. A grant never reseeds:
    // a case that writes and then asks for a grant reads its own writes.
    beforeCase: reseed,
    controls: { write },
    get fixture() {
      const seeded = need(data, "The fixture seeded");
      return {
        blobs,
        cast: seeded.cast as ResourceCast,
        sourceId,
        storedInstances: [seeded.cast.instances.first],
        streams: seeded.streamFixtures,
      };
    },
    grant,
    protectedUrl: `${base}/v1/streams`,
    queryBase: `${base}/v1`,
    requireCoreVersion: true,
    resource: base,
  };
  return { prepare, family };
}
