// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The resources family for the Vana Personal Server, built from the server's own routes.
//
// The fixture is the stand-in's cast (`resourceData`) seeded through the owner-authenticated
// ingest and blob routes, and read back through ordinary client grants issued by the real
// authorization journey (authorize, review, approve, PKCE exchange). Nothing here reaches the
// server's database. docs/vana-personal-server.md lists what this family supplies and
// what it cannot.
//
// The source holds two connections (the owner's own and a second one registered below), so the cast's second
// instance exists. The server refuses a client grant that names both for one stream (approval.ts
// `unsupported_instance_fan_in`), so the cases that grant both read Not verified with that refusal as the cause.

import { readFileSync } from "node:fs";
import type {
  ClientFixtureRecord,
  FixtureRecordWrite,
  PdppResponse,
  ResourceCast,
  ResourceGrant,
  ResourceStreamFixture,
  ResourceStreamSelection,
  ResourcesFamily,
  ResourceWrite,
} from "@pdpp/conformance-suite";
import {
  adapterStep,
  capturedExchanges,
  DEFAULT_NAMES,
  ObservedConformanceFailure,
  pdppRequest,
  ProductAnswer,
  resourceData,
  stop,
} from "@pdpp/conformance-suite";
import { submitDeclarationDocumentTo } from "./vana-s-held6.ts";
import { grantThroughAccount, inAccountEntry } from "./vana-account-routes.ts";
import { vanaStreamWithdrawal, vanaTimeRevision } from "./vana-ps-decl-ops.ts";
import { type DisposableResources, mintNarrowOwner, WRVA_EQUIVALENT_VIEW } from "./vana-wrva.ts";
import { W4_OWNER_VIEW, vanaViewRevision, w4OwnerViews } from "./vana-w4-build-a.ts";
import { vanaOwnerOrder, vanaOwnerQueryViews } from "./vana-ps-owner-query.ts";
import { type OwnerBlobScope, vanaOwnerBlobScope } from "./vana-s-rsread.ts";
import { type OwnerQueryScope, vanaOwnerQueryScope } from "./vana-ps-owner-scope.ts";
import { type CrossSourceReference, vanaCrossSourceReference } from "./vana-s-secsrc.ts";
import { vanaOpenFailureProbe } from "./vana-ps-failure-probes.ts";
import { vanaLocalLifetime } from "./vana-ps-local-lifetime.ts";
import { disposableAt } from "./vana-ps-operator-log.ts";
import { wholeStoreAt } from "./vana-ps-whole-store.ts";
import { vanaResourceIntrospection } from "./vana-ps-resources-b6.ts";
import { vanaSubjectIdForGrant } from "./vana-ps-subject-binding.ts";
import { captureBlobRange } from "./vana-ps-blob-range.ts";
import { type ClientFanInAnswer, captureFieldLookupOrder, captureFirstLookupOrder } from "./vana-ps-lookup-capture.ts";
import { recordReplies } from "./vana-ps-lookup-observer.ts";
import { observeOwnerRemoval } from "./vana-ps-owner-removal-observe.ts";
import { captureSessionComparison } from "./vana-ps-session-comparison.ts";
import { captureContractInventory, readListedSelections, withRouting } from "./vana-ps-contract-capture.ts";
import { VANA_SEED_EXPANSION_CHILD } from "./vana-ps-seed-fixtures.ts";
import { requireOwnerToken, writeQuery } from "./vana-ps-owner.ts";
import type { OwnerInventory } from "./vana-ps-owner-inventory.ts";
import { ownerInventory } from "./vana-ps-owner-inventory.ts";
import { seededKey, vanaInternalSubjectId, vanaOwnerExportRecords } from "./vana-ps-subject-fixtures.ts";
import {
  VANA_PROFILE_TOKEN_KIND_PROBES,
  vanaAuthorizationServerInventory,
  vanaOpenExtensionDeployment,
} from "./vana-ps-resource-probes.ts";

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
  /** The operator credential for POST /pdpp/declarations; the family can publish a time revision only with it. */
  readonly operatorToken?: string;
  /** Set only for the disposable server: inputs that need its own source, connections and arranged views. */
  readonly disposable?: DisposableResources;
}

const TRAILING_SLASH = /\/$/u;
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";
const PKCE_VERIFIER = "pdpp-conformance-verifier-0000000000000000000000000000";
/** The second connection's id. The server takes a connection id of this shape (a version 4 UUID after `conn_`) from the owner. */
export const VANA_SECOND_CONNECTION_ID = "conn_5f0d3c1e-8a47-4b6e-9c2d-7e1a4b9f3d60";

export const VANA_RESOURCES_LIMITS: readonly string[] = [
  "The family's source holds two connections: the owner's own and a second one the family registers through the owner connection route (PUT /pdpp/connections/{id}). Each holds its own seeded records, so a grant can name either instance or both.",
  "The family seeds its own fixture through the owner ingest and blob routes and restores it before each case.",
  "submitRecord sends the exact RECORD envelope to the owner ingest route (POST /v1/streams/{stream}/records/ingest) and returns that exchange. The route answers {accepted, unchanged, rejected[]}; the returned body adds records_accepted (the product's accepted) and records_rejected (the length of its rejected list); unchanged is not counted, so a re-delivery that stored nothing reads as neither.",
  "openRecordReads returns this family itself, reseeded before it opens and again when it closes. The records are the server's one store, so the isolation is that the cases run one at a time and each restores the fixture; no second store or second credential set exists.",
  "Sampled: every blob's media type is one the run uploaded (text/plain for the family blob, image/jpeg for the configured blob), so a pass on 4.10-1 or 8.L2367a shows the server returns a well-formed type it was given, not that it refuses an invalid one.",
  "Two configurations for owner expansion and owner range filters. First, the cast streams declare range filters on their time fields and no expansion, and no source Vana ships today declares expansion (the upstream GitHub profile does for user -> user_stats; Account's port does not retain user_stats). Second, two kit streams (expansion_parents, expansion_children) declare expansion the way the upstream profile does, with seeded rows in two connections. A pass on 8.L2243a, 8.L2243b, 8.L2243c or 8.L2259b shows the product expands a declared relation correctly; it does not show any shipped source offers expansion. 8.L2259c is decided on the same two streams: the kit seeds a related row in a second connection and in another source and gives each an owner token (vana-ps-owner-scope.ts), so the case reads whether an expansion crosses them.",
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

const RANGE_OPERATORS = ["gte", "gt", "lte", "lt"] as const;

/**
 * The query capability a stream declares: a range filter on its consent-time field, in the shape the shipped
 * connector profiles use (`query.range_filters`: field -> operators; see github.collection-profile.json). The primary
 * stream omits `lte` so the cases can check that an operator its field does not list is refused. Core 795 and 2241.
 */
function declaredQuery(stream: ResourceStreamFixture): Json {
  const field = stream.consentTime?.field;
  if (!field) return {};
  const operators = stream.name === DEFAULT_NAMES.streams.primary ? RANGE_OPERATORS.filter((op) => op !== "lte") : RANGE_OPERATORS;
  return { range_filters: { [field]: [...operators] } };
}

/**
 * The second configuration for owner expansion (Core 2239, 2243, 2259). No source Vana ships declares expansion today:
 * the upstream GitHub profile declares `user` -> `user_stats` under `query.expand` and `relationships`
 * (github.collection-profile.json), and Account's port of that profile does not retain `user_stats`
 * (unity-surfaces packages/app-runtime/src/sources/pdpp-source-declarations.ts). The product implements expansion for
 * a source that declares it, so these two streams declare it the way the profile does (a has-many relation with
 * `default_limit` and `max_limit`), plus one has-one relation, one relation listed under `relationships` only, and
 * seeded rows in the first and second connection. The streams of the cast declare none (first configuration).
 */
export const VANA_EXPANSION = {
  parentStream: "expansion_parents",
  childStream: "expansion_children",
  parent: "parent",
  many: "children",
  one: "single",
  structuralOnly: "structural",
  undeclared: "undeclared",
  sameInstance: ["child-first", "child-second"],
  otherInstance: "child-other-instance",
} as const;

function expansionStreams(): Json[] {
  const base = { semantics: "mutable_state", primary_key: ["id"], selection: { fields: true, resources: false } };
  const object_ = (properties: Json) => ({
    $schema: SCHEMA_DIALECT,
    type: "object",
    properties,
    required: ["id"],
    additionalProperties: false,
  });
  return [
    {
      ...base,
      name: VANA_EXPANSION.parentStream,
      description: "Parents whose children the owner can expand (second configuration for owner expansion).",
      display: { label: VANA_EXPANSION.parentStream },
      schema: object_({ id: { type: "string" }, label: { type: "string" } }),
      query: {
        expand: [{ name: VANA_EXPANSION.many, default_limit: 10, max_limit: 20 }, { name: VANA_EXPANSION.one }],
      },
      relationships: [
        { name: VANA_EXPANSION.many, stream: VANA_EXPANSION.childStream, foreign_key: "parent", cardinality: "has_many" },
        { name: VANA_EXPANSION.one, stream: VANA_EXPANSION.childStream, foreign_key: "single_parent", cardinality: "has_one" },
        { name: VANA_EXPANSION.structuralOnly, stream: VANA_EXPANSION.childStream, foreign_key: "parent", cardinality: "has_many" },
      ],
    },
    {
      ...base,
      name: VANA_EXPANSION.childStream,
      description: "Children of the expansion parents.",
      display: { label: VANA_EXPANSION.childStream },
      schema: object_({ id: { type: "string" }, parent: { type: "string" }, single_parent: { type: "string" } }),
    },
  ];
}

/** The rows of the expansion fixture, written in the first and second connection the cast already holds. */
function expansionRows(instances: { readonly first: string; readonly second: string }, sourceId: string): ClientFixtureRecord[] {
  const row = (stream: string, instance_id: string, id: string, data: Json): ClientFixtureRecord => ({
    stream,
    instance_id,
    id,
    sourceId,
    data: { id, ...data },
  });
  const { parent, parentStream, childStream, sameInstance, otherInstance } = VANA_EXPANSION;
  return [
    row(parentStream, instances.first, parent, { label: "in scope" }),
    row(childStream, instances.first, sameInstance[0], { parent, single_parent: parent }),
    row(childStream, instances.first, sameInstance[1], { parent }),
    row(childStream, instances.second, otherInstance, { parent }),
  ];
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
      ...(stream.consentTime ? { query: declaredQuery(stream) } : {}),
    })).concat(expansionStreams() as never),
    // The owner-query view and the titles view; the server applies each to every stream that declares its fields.
    views: [...vanaOwnerQueryViews(), ...w4OwnerViews()],
    extensions: {},
  };
}

/**
 * The owner metadata the resources source's published declaration arranges for one stream, written from what the kit
 * publishes and not from any answer the product gave: the boot declaration declares no relationship on any stream
 * (the product answers `relationships: []`, as Core's "absent means none declared"), a range filter on each stream's
 * consent-time field (`declaredQuery`), and two source-level views. The product applies a source-level view to a
 * stream through the fields the stream declares and shows it when at least one of them is declared
 * (packages/core/src/pdpp-http/stream-declarations.ts). Owner stream metadata returns the whole declared `query`
 * (Core 2108). The views and the range filters are the only populated capabilities the kit arranges here; the
 * report says so.
 */
function withExpectedOwnerMetadata(stream: ResourceStreamFixture, sourceId: string): ResourceStreamFixture {
  const declared = new Set(stream.fields);
  const views = (vanaResourcesDeclaration(sourceId).views as { name: string; fields: string[] }[])
    .map((view) => ({ id: view.name, fields: view.fields.filter((field) => declared.has(field)) }))
    .filter((view) => view.fields.length > 0);
  return { ...stream, expectedOwnerMetadata: { query: declaredQuery(stream), views, relationships: [] } };
}

/** The scope rows the server needs to serve the declaration: one per stream, `<connector>.<stream>`. */
export function vanaResourcesScopes(sourceId: string = VANA_RESOURCES_SOURCE_ID): string[] {
  const connector = sourceId.split("/").filter(Boolean).pop() ?? sourceId;
  return [...resourceData().streamFixtures.map(({ name }) => name), VANA_EXPANSION.parentStream, VANA_EXPANSION.childStream].map(
    (name) => `${connector}.${name}`
  );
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

/** A client token response: the bearer, the whole decoded body and its status. */
interface Issued {
  readonly response: Json;
  readonly status: number;
  readonly token: string;
}

/** Instance handles per stream name. */
type HandlesByStream = Map<string, Set<string>>;

function addHandles(into: HandlesByStream, stream: unknown, handles: readonly unknown[]): void {
  const set = into.get(String(stream)) ?? new Set<string>();
  for (const handle of handles) {
    set.add(String(handle));
  }
  into.set(String(stream), set);
}

/** The handles each stream of the token response's PDPP grants gives the client (Core 1398). */
function tokenResponseHandles(response: Json): HandlesByStream {
  const handles: HandlesByStream = new Map();
  const details = Array.isArray(response.authorization_details) ? response.authorization_details.map(object) : [];
  for (const detail of details.filter(({ type }) => type === DATA_ACCESS_TYPE)) {
    const { streams } = object(detail.grant);
    for (const stream of Array.isArray(streams) ? streams.map(object) : []) {
      addHandles(handles, stream.name, Array.isArray(stream.instance_ids) ? stream.instance_ids : []);
    }
  }
  return handles;
}

/**
 * The frozen grant the token response itself carries (`authorization_details[].grant`, Core 1415) for the grant the owner
 * approved. Read as the client receives it, never rebuilt from the request: the cases compare it with what the server
 * serves. Absent when the response carries no grant with that id.
 */
function issuedGrantOf(response: Json, grantId: string): Json | undefined {
  const details = Array.isArray(response.authorization_details) ? response.authorization_details.map(object) : [];
  return details.map(({ grant }) => object(grant)).find((frozen) => frozen.grant_id === grantId);
}

/** The handles each stream's RS-side bindings name (Core 2002). */
function boundHandles(bindings: readonly Json[]): HandlesByStream {
  const handles: HandlesByStream = new Map();
  for (const { stream, instance_id: handle } of bindings) {
    addHandles(handles, stream, [handle]);
  }
  return handles;
}

/** Counts for the first stream whose handles differ between the two, or undefined when every stream agrees. */
function handleDisagreement(
  told: HandlesByStream,
  bound: HandlesByStream
): { readonly bound: number; readonly same: number; readonly told: number } | undefined {
  return [...new Set([...told.keys(), ...bound.keys()])]
    .map((stream) => {
      const said = told.get(stream) ?? new Set<string>();
      const kept = bound.get(stream) ?? new Set<string>();
      return { told: said.size, bound: kept.size, same: [...said].filter((handle) => kept.has(handle)).length };
    })
    .find(({ told: said, bound: kept, same }) => same !== said || same !== kept);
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
  // Owner-side stream and instance inventory, confirmed against the owner's connection list in `prepare`.
  let inventory: OwnerInventory | undefined;
  // The stored instance (`rs_instance`) each owner handle names, from the owner token's own bindings; undefined
  // when the server's owner introspection carries none.
  let ownerStored: Map<string, string> | undefined;
  // Disposable server only: an owner token narrowed to the first connection, and one for the other source.
  let narrowOwner: string | undefined;
  let foreignOwner: string | undefined;
  // Keys (stream, instance, id) a case wrote that the seeded fixture does not hold; a reseed deletes them.
  const strayWrites = new Map<string, { stream: string; instance: string; key: string }>();
  const blobs: { bytes: Uint8Array; id: string; instanceId: string; recordId: string; contentType: string }[] = [];
  // Owner credentials restricted by connection and by source, for the owner blob scope case; minted again as they near expiry.
  const blobScopes = vanaOwnerBlobScope(config, http);
  let blobScope: OwnerBlobScope | undefined;
  const ownerScopes = vanaOwnerQueryScope(config, http);
  let ownerScope: OwnerQueryScope | undefined;
  // A target in the seed source, the second independently identified source, for the cross-source reference case.
  const crossSources = vanaCrossSourceReference(config, http);
  let crossSource: CrossSourceReference | undefined;

  /** A value the family's `prepare` step sets; absent when that step did not complete. */
  const need = <T>(value: T | undefined, name: string): T => {
    if (value === undefined) {
      throw stop.fixture(
        name.toLowerCase().replace(/[^a-z0-9]+/gu, "-"),
        `${name} (the resources family's prepare step did not complete)`
      );
    }
    return value;
  };

  const ownerBearer = (): Promise<string> => requireOwnerToken(base, config.ownerBootstrapToken, sourceId, http);

  // The server's owner token lives 15 minutes (OWNER_TOKEN_TTL_SECONDS, packages/core/src/pdpp-http/pdpp-auth.ts),
  // and a run can reach this family's cases after that. Mint a new one before it can lapse.
  const OWNER_TOKEN_REFRESH_MS = 5 * 60 * 1000;
  let ownerMintedAt = 0;
  const mintOwner = async (): Promise<string> => {
    owner = await ownerBearer();
    ownerMintedAt = Date.now();
    family.ownerToken = owner;
    return owner;
  };
  const freshOwner = async (): Promise<void> => {
    if (owner === undefined || Date.now() - ownerMintedAt >= OWNER_TOKEN_REFRESH_MS) {
      await mintOwner();
    }
  };

  const authorize = async (
    streams: readonly Json[],
    bearer: string,
    selectionPreset?: string
  ): Promise<{ readonly sessionId: string }> => {
    const request = { method: "POST", url: `${base}/pdpp/v1/authorize` };
    const code_challenge = await s256(PKCE_VERIFIER);
    const response = await adapterStep(
      "authorization.submit",
      () =>
        http(request.url, {
          method: "POST",
          headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
          body: JSON.stringify({
            client_id: config.clientId,
            redirect_uri: config.redirectUri,
            code_challenge,
            code_challenge_method: "S256",
            client_display: { name: "pdpp-conformance-suite" },
            authorization_details: [
              {
                type: DATA_ACCESS_TYPE,
                source: { id: sourceId },
                purpose_code: config.purposeCode,
                access_mode: "continuous",
                ...(selectionPreset === undefined ? { streams } : { selection_preset: selectionPreset }),
              },
            ],
          }),
        }),
      { request, accept: (status) => status === 201 }
    );
    const body = object(await response.json().catch(() => undefined));
    if (typeof body.session_id !== "string") {
      throw new ProductAnswer("authorization.submit", { status: response.status, request });
    }
    return { sessionId: body.session_id };
  };

  /** The server's review of a session. A refusal is the server's answer (`authorization.review`), passed through. */
  const review = async (sessionId: string, bearer: string): Promise<{ status: number; artifact: Json }> => {
    const request = { method: "GET", url: `${base}/pdpp/v1/authorize/{session}/review` };
    const response = await adapterStep(
      "authorization.review",
      () =>
        http(`${base}/pdpp/v1/authorize/${encodeURIComponent(sessionId)}/review`, {
          headers: { authorization: `Bearer ${bearer}` },
        }),
      { request }
    );
    const payload = await response.json().catch(() => undefined);
    const artifact =
      typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>).review : undefined;
    traceRefusal(response, payload);
    if (typeof artifact !== "object" || artifact === null || Array.isArray(artifact)) {
      throw new ProductAnswer("authorization.review", { status: response.status, body: payload, request });
    }
    return { status: response.status, artifact: artifact as Json };
  };

  /**
   * The owner handle for each stored instance, from the owner token's own `pdpp_instance_bindings` (Core 2002:
   * one `{ source_id, instance_id, rs_instance }` per instance in the owner's scope). Undefined when the
   * introspection carries none. A stored instance two owner handles claim maps to neither.
   */
  const ownerBindings = async (bearer: string): Promise<Map<string, string> | undefined> => {
    const { bindings } = await bindingsOf(bearer);
    if (bindings === undefined || bindings.length === 0) {
      return undefined;
    }
    const claims = new Map<string, Set<string>>();
    for (const { source_id: source, instance_id: handle, rs_instance: stored } of bindings) {
      if (typeof handle === "string" && typeof stored === "string" && (source === undefined || source === sourceId)) {
        claims.set(stored, (claims.get(stored) ?? new Set()).add(handle));
      }
    }
    return new Map(
      [...claims].flatMap(([stored, handles]) => (handles.size === 1 ? [[stored, [...handles][0] as string]] : []))
    );
  };

  /**
   * The owner's own connection to the source: the one the server registered at boot, which is not the second connection
   * this family registers. Read from the owner's connection list; null when the server lists none.
   */
  const listedFirst = async (bearer: string): Promise<string | null> => {
    // A plain read: a server that lists no connections leaves the handle to be learned from its review.
    const response = await http(`${base}/pdpp/connections?${new URLSearchParams({ source_id: sourceId })}`, {
      headers: { authorization: `Bearer ${bearer}` },
    });
    if (!response.ok) {
      return null;
    }
    const listed = object(await response.json().catch(() => undefined)).connections;
    const own = (Array.isArray(listed) ? listed.map(object) : []).filter(
      ({ connection_id: id }) => typeof id === "string" && id !== VANA_SECOND_CONNECTION_ID
    );
    return own.length === 1 && typeof own[0]?.connection_id === "string" ? own[0].connection_id : null;
  };

  /** Register the second connection (idempotent: the same id, source, method and label answer 200 again). */
  const registerSecond = async (bearer: string): Promise<void> => {
    const request = { method: "PUT", url: `${base}/pdpp/connections/${VANA_SECOND_CONNECTION_ID}` };
    const response = await adapterStep(
      "connection.register",
      () =>
        http(request.url, {
          method: "PUT",
          headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
          body: JSON.stringify({ source_id: sourceId, method_id: connector, label: "Second connection" }),
        }),
      { request }
    );
    if (!response.ok) {
      throw new ProductAnswer("connection.register", { status: response.status, request });
    }
  };

  /** The one instance handle the server's review publishes for the source. */
  const learnInstance = async (bearer: string): Promise<string> => {
    if (inAccountEntry()) {
      // In Account entry the kit opens no owner session of its own, not even one left undecided to read a handle from: the
      // owner's connection list names the connection the server registered at boot.
      const listed = await listedFirst(bearer);
      if (listed === null) {
        throw stop.fixture("owner-connection-list", "The owner's connection list naming the source's own connection (Account entry opens no session to read it from)");
      }
      return listed;
    }
    const { primary } = DEFAULT_NAMES.streams;
    const session = await authorize([{ name: primary, fields: ["id"] }], bearer);
    const reviewed = await review(session.sessionId, bearer);
    const [stream] = Array.isArray(object(reviewed.artifact.data).streams)
      ? (object(reviewed.artifact.data).streams as unknown[])
      : [];
    const [handle] = Array.isArray(object(stream).instance_ids) ? (object(stream).instance_ids as unknown[]) : [];
    if (typeof handle !== "string") {
      // The review answered but named no instance handle: its answer, for the suite to attribute.
      throw new ProductAnswer("authorization.review", {
        status: reviewed.status,
        request: { method: "GET", url: `${base}/pdpp/v1/authorize/{session}/review` },
      });
    }
    return handle;
  };

  const ingest = async (stream: string, envelopes: readonly Json[]): Promise<void> => {
    const request = { method: "POST", url: `${base}/v1/streams/${stream}/records/ingest` };
    const response = await adapterStep(
      "store.ingest",
      async () => {
        const answered = await http(`${base}/v1/streams/${encodeURIComponent(stream)}/records/ingest?${writeQuery(sourceId)}`, {
          method: "POST",
          headers: { authorization: `Bearer ${need(owner, "An owner bearer")}`, "content-type": "application/json" },
          body: JSON.stringify(envelopes),
        });
        if (!answered.ok && process.env.VANA_TRACE) {
          process.stderr.write(`  INGEST ${stream} -> ${answered.status} ${(await answered.clone().text()).slice(0, 500)} sent=${JSON.stringify(envelopes).slice(0, 300)}\n`);
        }
        return answered;
      },
      { request }
    );
    const body = object(await response.json().catch(() => undefined));
    // The seed counts only on a decoded reply that rejects none and covers exactly the records sent. A record the
    // store already holds with identical data is reported as unchanged, not accepted, and is still seeded.
    const rejected = Array.isArray(body.rejected) ? body.rejected.length : undefined;
    const unchanged = body.unchanged === undefined ? 0 : body.unchanged;
    const covered =
      typeof body.accepted === "number" && typeof unchanged === "number" ? body.accepted + unchanged : undefined;
    if (rejected !== 0 || covered !== envelopes.length) {
      if (process.env.VANA_TRACE) {
        process.stderr.write(`  ingest ${stream} -> ${response.status} ${JSON.stringify(body).slice(0, 600)}\n`);
      }
      // A 2xx that did not accept or already hold exactly the records sent: the answer, for the suite to attribute.
      throw new ProductAnswer("store.ingest", { status: response.status, body, request });
    }
  };

  const now = () => new Date().toISOString();
  const strayKey = (stream: string, instance: string, id: string) => JSON.stringify([stream, instance, id]);

  /** A delete names the record by its primary key (`id`) in `data`, as Core's RECORD envelope requires; the server refuses one without it. */
  const deleteEnvelope = (instance: string, key: string): Json => ({
    instance,
    key,
    emitted_at: now(),
    op: "delete",
    data: { id: key },
  });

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
  const timeRevision = config.operatorToken
    ? vanaTimeRevision(
        { baseUrl: base, http, operatorToken: config.operatorToken },
        () => vanaResourcesDeclaration(sourceId)
      )
    : undefined;

  const presetSelections = new Map<string, readonly ResourceStreamSelection[]>();
  const viewRevision = config.operatorToken
    ? vanaViewRevision(
        { baseUrl: base, http, operatorToken: config.operatorToken },
        () => vanaResourcesDeclaration(sourceId)
      )
    : undefined;

  const streamWithdrawal = config.operatorToken
    ? vanaStreamWithdrawal(
        { baseUrl: base, http, operatorToken: config.operatorToken },
        () => vanaResourcesDeclaration(sourceId)
      )
    : undefined;

  // Records the product acknowledged (accepted, or already held; none rejected) in the latest reseed.
  const acknowledgedSeed = new Set<string>();
  const reseed = async (): Promise<void> => {
    acknowledgedSeed.clear();
    // A time revision the previous case published is undone first, so this case reads the boot declaration.
    await timeRevision?.restore();
    presetSelections.clear();
    await viewRevision?.restore();
    await streamWithdrawal?.restore();
    await freshOwner();
    const seeded = need(data, "The fixture seeded");
    const secondRecord = seeded
      .initialRecords()
      .find(({ instance_id, stream }) => instance_id === seeded.cast.instances.second && stream === seeded.cast.streams.primary);
    const [, subject = ""] = seeded.cast.instances.first.split(":");
    blobScope = secondRecord
      ? await blobScopes.fixture({
          first: seeded.cast.instances.first,
          second: seeded.cast.instances.second,
          secondRecord: { stream: secondRecord.stream, id: secondRecord.id },
          sourceId,
          subject,
        })
      : undefined;
    // A record only the first connection holds in the primary stream is the in-scope witness; the second connection's
    // control record (above) must be absent from it, or the exclusion could not be told from a shared id.
    const primaryRows = seeded.initialRecords().filter(({ stream }) => stream === seeded.cast.streams.primary);
    const idsOf = (instance: string) => new Set(primaryRows.filter(({ instance_id }) => instance_id === instance).map(({ id }) => id));
    const secondIds = idsOf(seeded.cast.instances.second);
    const insideId = [...idsOf(seeded.cast.instances.first)].find((id) => !secondIds.has(id));
    const outsideId = seeded.cast.records.secondOnly;
    ownerScope =
      insideId && secondIds.has(outsideId) && !idsOf(seeded.cast.instances.first).has(outsideId)
        ? await ownerScopes({
            blob: blobScope,
            sourceId,
            stream: seeded.cast.streams.primary,
            first: seeded.cast.instances.first,
            inside: insideId,
            connectionOnly: outsideId,
            subject,
            expansion: { connection: VANA_EXPANSION.otherInstance, source: VANA_SEED_EXPANSION_CHILD },
          })
        : undefined;
    const localTarget = seeded
      .initialRecords()
      .find(({ instance_id, stream }) => instance_id === seeded.cast.instances.first && stream === seeded.cast.streams.related);
    crossSource = localTarget ? await crossSources.fixture({ stream: localTarget.stream, id: localTarget.id }) : undefined;
    // The two instances the server stores: the owner's and the registered second one.
    const stored = [seeded.cast.instances.first, seeded.cast.instances.second];
    const fixture = [
      ...seeded.initialRecords().filter(({ instance_id }) => stored.includes(instance_id)),
      ...expansionRows(seeded.cast.instances, sourceId),
    ];
    const byStream = Map.groupBy(fixture, ({ stream }) => stream);
    for (const [stream, records] of byStream) {
      // One request per instance: the server takes a write for one connection at a time.
      for (const [, ofInstance] of Map.groupBy(records, ({ instance_id }) => instance_id)) {
        // biome-ignore lint/performance/noAwaitInLoops: one ingest at a time keeps the store's write order stable
        await ingest(stream, ofInstance.map(upsertEnvelope));
        // `ingest` throws unless the product covered exactly the records sent, so reaching here is the acknowledgement.
        for (const record of ofInstance) acknowledgedSeed.add(seededKey(record));
      }
    }
    const heldByFixture = new Set(fixture.map(({ stream, instance_id, id }) => strayKey(stream, instance_id, id)));
    for (const [key, stray] of [...strayWrites]) {
      if (!heldByFixture.has(key)) {
        // biome-ignore lint/performance/noAwaitInLoops: one delete at a time keeps the store's write order stable
        await ingest(stray.stream, [deleteEnvelope(stray.instance, stray.key)]);
      }
      strayWrites.delete(key);
    }
  };

  const uploadBlob = async (): Promise<void> => {
    const fixture = need(data, "The fixture seeded").blob;
    const request = { method: "POST", url: `${base}/v1/blobs/ingest` };
    const response = await adapterStep(
      "blob.ingest",
      () =>
        http(`${base}/v1/blobs/ingest?${writeQuery(sourceId, { instance: fixture.instanceId })}`, {
          method: "POST",
          headers: { authorization: `Bearer ${need(owner, "An owner bearer")}`, "content-type": fixture.contentType },
          body: Uint8Array.from(fixture.bytes),
        }),
      { request }
    );
    const body = object(await response.json().catch(() => undefined));
    if (typeof body.blob_id !== "string") {
      throw new ProductAnswer("blob.ingest", { status: response.status, request });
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

  // Independently captured receipts the suite judges; each is read once, after the fixture is seeded, and a capture
  // that cannot be completed is left out so the suite keeps that rule Not run.
  const receipts: Record<string, unknown> = {};
  /**
   * The captures that change records run only on the throwaway server the launcher opened for the one case that reads them
   * (vana-ps-disposable.ts registers the case id with the server). A capture that cannot be completed is left out.
   */
  const captureDisposableObservation = async (commit: string, clientToken: string, clientHandle: string): Promise<void> => {
    const handle = disposableAt(base);
    const seeded = need(data, "The fixture seeded");
    const { cast } = seeded;
    const primary = cast.streams.primary;
    if (!handle) return;
    try {
      if (handle.caseId === "RS-20d/captured-owner-removal-reasons") {
        const removal = await observeOwnerRemoval({
          base, http, ownerToken: need(owner, "An owner bearer"), handle, buildCommit: commit, sourceId, stream: primary,
          instance: cast.instances.first, recordId: cast.records.deletable, controlId: cast.records.shared,
        });
        if (removal) receipts.ownerRemoval = removal;
      } else if (handle.caseId === "4.4-2/same-scope-session-comparison-receipts") {
        const narrow = await mintNarrowOwner(base, config.ownerBootstrapToken, sourceId, cast.instances.first, http);
        const comparison = await captureSessionComparison({
          base, http, stream: primary, write: (change) => write(change), fullOwnerToken: need(owner, "An owner bearer"),
          actors: { "client-grant": { token: clientToken }, "owner-session": { token: narrow, fields: "id,title" } },
          firstInstance: cast.instances.first, secondInstance: cast.instances.second,
          sharedId: cast.records.shared, secondOnlyId: cast.records.secondOnly,
        });
        void clientHandle;
        if (comparison) receipts.sessionComparison = comparison;
      }
    } catch {
      // Left out: the receipt is absent, never partial.
    }
  };
  const captureReceipts = async (): Promise<void> => {
    if (!(config.operatorToken && data && owner)) return;
    const { cast } = data;
    const primary = cast.streams.primary;
    try {
      const health = object(await (await http(`${base}/health`)).json().catch(() => undefined));
      const commit = object(health.build).commit;
      if (typeof commit !== "string") return;
      const single = await grant([{ name: primary, fields: ["id", "title"], instanceIds: [cast.instances.first] }]);
      // The product's refusal of a two-instance client selection is kept, typed, for the 8.13-3 client selector leg.
      let fanInAnswer: ClientFanInAnswer | undefined;
      const both = await grant([
        { name: primary, fields: ["id", "title"], instanceIds: [cast.instances.first, cast.instances.second] },
      ]).catch((error: unknown) => {
        if (error instanceof ProductAnswer && error.errorCode !== undefined) {
          fanInAnswer = { provenance: "typed-product-answer", status: error.status, code: error.errorCode };
        }
        return undefined;
      });
      // Observer-only comparison (vana-ps-lookup-observer.ts): the same requests, replies written to a file for the
      // trace-on and trace-off runs. Off unless the launch names a file.
      if (process.env.PDPP_LOOKUP_REPLIES_OUT) {
        await recordReplies(
          {
            base, http, operatorToken: config.operatorToken, ownerToken: owner, clientToken: single.token,
            ...(both ? { twoInstanceClientToken: both.token } : {}),
            stream: primary, recordId: cast.records.shared, sharedRecordId: cast.records.shared,
            clientInstance: single.handles?.[cast.instances.first] ?? cast.instances.first,
            ownerInstance: cast.instances.first, buildCommit: commit, fixtureAlias: `fixture:${sourceId}`,
            deniedField: "ungranted_field_probe", grantedField: "id",
          },
          process.env.PDPP_LOOKUP_REPLIES_OUT
        ).catch(() => undefined);
      }
      const lookupOrder = await captureFirstLookupOrder({
        base,
        http,
        operatorToken: config.operatorToken,
        ownerToken: owner,
        clientToken: single.token,
        ...(both ? { twoInstanceClientToken: both.token } : {}),
        ...(fanInAnswer ? { clientFanInAnswer: fanInAnswer } : {}),
        stream: primary,
        recordId: cast.records.shared,
        sharedRecordId: cast.records.shared,
        clientInstance: single.handles?.[cast.instances.first] ?? cast.instances.first,
        ownerInstance: cast.instances.first,
        buildCommit: commit,
        fixtureAlias: `fixture:${sourceId}`,
      });
      if (lookupOrder) receipts.firstLookupOrder = lookupOrder;
      const fieldOrder = await captureFieldLookupOrder({
        base,
        http,
        operatorToken: config.operatorToken,
        clientToken: single.token,
        stream: primary,
        buildCommit: commit,
        fixtureAlias: `fixture:${sourceId}`,
        deniedField: "ungranted_field_probe",
        grantedField: "id",
      });
      if (fieldOrder) receipts.fieldLookupOrder = fieldOrder;
      // The file read whole and then by byte range with an ordinary client's grant (Core 2364-2378, 8.L2370a).
      const uploaded = blobs.find(({ recordId, instanceId }) => recordId === cast.records.blobbed && instanceId === cast.instances.first);
      if (uploaded) {
        const blobGrant = await grant([{ name: primary, fields: ["id", "blob_ref"], instanceIds: [cast.instances.first] }]);
        const handle = blobGrant.handles?.[cast.instances.first] ?? cast.instances.first;
        const record = new URL(`${base}/v1/streams/${encodeURIComponent(primary)}/records/${encodeURIComponent(cast.records.blobbed)}`);
        record.searchParams.set("instance_id", handle);
        const answered = object(await (await http(record, { headers: { authorization: `Bearer ${blobGrant.token}` } })).json().catch(() => undefined));
        const fetchUrl = object(object(answered.data).blob_ref).fetch_url;
        if (typeof fetchUrl === "string") {
          const blobRange = await captureBlobRange({
            base, http, clientToken: blobGrant.token, fetchUrl: new URL(fetchUrl, record).href, knownBytes: uploaded.bytes, buildCommit: commit,
            instance: handle, blobId: uploaded.id,
          });
          if (blobRange) receipts.blobRange = blobRange;
        }
      }
      // The lookup-order cases are receipt-only, so the runner hands them the measured server's family and never opens a
      // disposable one: their receipts are captured here on either server. The inventory below names this server's own
      // source, which only the disposable server seeds, so its case runs there (DISPOSABLE_OBSERVATION_CASES).
      if (!config.disposable) return;
      await captureDisposableObservation(commit, single.token, single.handles?.[cast.instances.first] ?? cast.instances.first);
      // The owner's packet of approved descriptors; until the owner marks it approved the receipt is left out.
      const packet: unknown = JSON.parse(readFileSync(new URL("../expected/contract-inventory.json", import.meta.url), "utf8"));
      const inventory = await captureContractInventory({ base, http, packet });
      if (inventory) receipts.contractInventory = inventory;
    } catch {
      // Left out: the receipt is absent, never partial.
    }
  };

  const prepare = async (): Promise<void> => {
    const bearer = await mintOwner();
    const first = (await listedFirst(bearer)) ?? (await learnInstance(bearer));
    await registerSecond(bearer);
    // After the second connection exists, so the owner's bindings name both stored instances.
    ownerStored = await ownerBindings(bearer);
    // The second is the connection registered above, in the id the owner gave it; the absent handle is one the server
    // does not serve, in its own form.
    const [, subject = ""] = first.split(":");
    data = resourceData(
      {
        ...DEFAULT_NAMES,
        instances: { first, second: VANA_SECOND_CONNECTION_ID, absent: `${connector}-absent:${subject}` },
      },
      // On the disposable server the seeded references name this server's own source, so a same-source reference is one
      // the product could resolve; the measured server keeps the cast's own fixture source.
      ...(config.disposable ? [sourceId] : [])
    );
    inventory = await ownerInventory(
      base,
      bearer,
      sourceId,
      http,
      [
        ...data.streamFixtures,
        // The owner's store also holds the two expansion streams, so its listing names them (Core 2071).
        { name: VANA_EXPANSION.parentStream, instanceIds: [data.cast.instances.first] },
        { name: VANA_EXPANSION.childStream, instanceIds: [data.cast.instances.first, data.cast.instances.second] },
      ],
      [data.cast.instances.first, data.cast.instances.second]
    );
    blobs.length = 0;
    await uploadBlob();
    await reseed();
    await captureReceipts();
  };

  /** The selection as the authorize request carries it. */
  const requestedStreams = (selections: readonly ResourceStreamSelection[]) => {
    return selections.map((selection) => ({
      name: selection.name,
      fields: [...selection.fields],
      instance_ids: [...selection.instanceIds],
      ...(selection.resources ? { resources: [...selection.resources] } : {}),
      ...(selection.timeRange ? { time_range: { ...selection.timeRange } } : {}),
    }));
  };

  /** Redeem an approved code as the pre-registered client, with the PKCE verifier. The whole token response. */
  const redeem = async (code: string): Promise<Issued> => {
    const request = { method: "POST", url: `${base}/pdpp/v1/token` };
    const exchanged = await adapterStep(
      "authorization.exchange",
      () =>
        http(request.url, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "authorization_code",
            code,
            client_id: config.clientId,
            redirect_uri: config.redirectUri,
            code_verifier: PKCE_VERIFIER,
          }).toString(),
        }),
      { request }
    );
    const response = object(await exchanged.json().catch(() => undefined));
    if (typeof response.access_token !== "string") {
      throw new ProductAnswer("authorization.exchange", { status: exchanged.status, request });
    }
    return { token: response.access_token, response, status: exchanged.status };
  };

  const grant = async (
    selections: readonly ResourceStreamSelection[],
    selectionPreset?: string
  ): Promise<ResourceGrant> => {
    const bearer = need(owner, "An owner bearer");
    const streams = requestedStreams(selections);
    if (inAccountEntry()) {
      // The app pushes this request to Account, the owner approves on Account's page, and the app redeems the code.
      const issuedByAccount = await grantThroughAccount(
        base,
        http,
        {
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
              ...(selectionPreset === undefined ? { streams } : { selection_preset: selectionPreset }),
            },
          ],
        },
        PKCE_VERIFIER,
        "resources grant",
        {
          // Account's review route names every refusal of the server's with its own few codes (a request listing two
          // instances of one stream, which the server refuses as `unsupported_instance_fan_in`, reaches the page as
          // `invalid_request`). The cases tell a refused fan-in from any other refusal by the server's own code, so the
          // server is asked for the review of the same session: its answer, typed, is what the case judges.
          onRefusal: async (refusal) => {
            const sessionId = /\/api\/pdpp-consent\/([^/]+)\/review$/u.exec(new URL(refusal.url).pathname)?.[1];
            if (refusal.member === "authorization.review" && sessionId !== undefined) {
              await review(decodeURIComponent(sessionId), bearer);
            }
          },
        }
      );
      const issued: Issued = { token: issuedByAccount.token, response: issuedByAccount.response, status: issuedByAccount.status };
      const grantedId =
        issuedByAccount.grantId ??
        (Array.isArray(issued.response.authorization_details) ? issued.response.authorization_details.map(object) : [])
          .map(({ grant }) => object(grant).grant_id)
          .find((id): id is string => typeof id === "string");
      if (grantedId === undefined) {
        throw new ProductAnswer("authorization.exchange", { status: issued.status, request: { method: "POST", url: `${base}/pdpp/v1/token` } });
      }
      const handles = await servedHandles(issued.token, issued);
      const frozen = issuedGrantOf(issued.response, grantedId);
      return {
        grantId: grantedId,
        token: issued.token,
        ...(frozen === undefined ? {} : { issuedGrant: frozen }),
        ...(Object.keys(handles).length > 0 ? { handles } : {}),
      };
    }
    const session = await authorize(streams, bearer, selectionPreset);
    const reviewResult = await review(session.sessionId, bearer);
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
    const approveRequest = { method: "POST", url: `${base}/pdpp/v1/authorize/{session}/approve` };
    const approved = await adapterStep(
      "authorization.approve",
      () =>
        http(`${base}/pdpp/v1/authorize/${encodeURIComponent(session.sessionId)}/approve`, {
          method: "POST",
          headers: { authorization: `Bearer ${bearer}`, "content-type": "application/json" },
          body: JSON.stringify(
            typeof reviewed.review_digest === "string" ? { review_digest: reviewed.review_digest } : {}
          ),
        }),
      { request: approveRequest }
    );
    const approval = object(await approved.json().catch(() => undefined));
    const code =
      typeof approval.redirect_uri === "string" ? new URL(approval.redirect_uri).searchParams.get("code") : null;
    if (!(code && typeof approval.grant_id === "string")) {
      throw new ProductAnswer("authorization.approve", { status: approved.status, body: approval, request: approveRequest });
    }
    const issued = await redeem(code);
    const { token } = issued;
    const handles = await servedHandles(token, issued);
    const frozen = issuedGrantOf(issued.response, approval.grant_id);
    return {
      grantId: approval.grant_id,
      token,
      ...(frozen === undefined ? {} : { issuedGrant: frozen }),
      ...(Object.keys(handles).length > 0 ? { handles } : {}),
    };
  };

  /** The RS-side bindings the co-located introspection reports for a token, read with the owner bearer as the RS would. */
  const bindingsOf = async (token: string): Promise<{ readonly status: number; readonly bindings?: Json[] }> => {
    const response = await http(`${base}/pdpp/v1/introspect`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${need(owner, "An owner bearer")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ token }).toString(),
    });
    const body = object(await response.json().catch(() => undefined));
    return response.ok && Array.isArray(body.pdpp_instance_bindings)
      ? { status: response.status, bindings: body.pdpp_instance_bindings.map(object) }
      : { status: response.status };
  };

  /**
   * The handle the client is served for each cast instance. The server gives a client pairwise handles (Core
   * 1429), and the client learns them from the grant in its token response (`authorization_details[].grant.
   * streams[].instance_ids`, Core 1398). The co-located introspection, called with the owner bearer as the RS
   * would, reports in `pdpp_instance_bindings` the stored instance each of the client's handles names
   * (`rs_instance`, Core 2002). Every stream must list the same handles in both; a difference is the server
   * telling the client one thing and its RS another, and is a failure.
   *
   * A handle maps to a cast instance through the stored instance its binding names. The owner token's own
   * bindings say which owner handle (the cast's) names that stored instance. Where the owner introspection
   * carries no bindings (Core requires them only of a separated RS), a stored instance maps to a cast instance
   * only when `rs_instance` is exactly that handle. A cast instance maps only when every binding for it names one
   * handle. Nothing is mapped by position.
   */
  const servedHandles = async (clientToken: string, issued: Issued): Promise<Record<string, string>> => {
    const { status, bindings } = await bindingsOf(clientToken);
    if (bindings === undefined) {
      return {};
    }
    const disagreement = handleDisagreement(tokenResponseHandles(issued.response), boundHandles(bindings));
    if (disagreement !== undefined) {
      throw new ObservedConformanceFailure(
        "The instance handles the token response gave the client for a stream differ from the handles the server's own introspection binds for that grant.",
        // Shape and counts only: the handles are the client's identifiers and are not published.
        capturedExchanges(
          {
            request: { method: "POST", url: `${base}/pdpp/v1/token`, headerNames: ["content-type"] },
            status: issued.status,
            body: { tokenResponseHandleCount: disagreement.told },
          },
          {
            request: {
              method: "POST",
              url: `${base}/pdpp/v1/introspect`,
              headerNames: ["authorization", "content-type"],
            },
            status,
            body: { bindingHandleCount: disagreement.bound, sameHandles: disagreement.same },
          }
        )
      );
    }
    const cast = new Set(Object.values(need(data, "The fixture seeded").cast.instances));
    const castInstanceOf = (stored: string): string | undefined => {
      if (ownerStored !== undefined) {
        return ownerStored.get(stored);
      }
      return cast.has(stored) ? stored : undefined;
    };
    const served = new Map<string, Set<string>>();
    for (const { instance_id: handle, rs_instance: stored } of bindings) {
      const instance = typeof stored === "string" ? castInstanceOf(stored) : undefined;
      if (typeof handle === "string" && instance !== undefined && cast.has(instance)) {
        served.set(instance, (served.get(instance) ?? new Set()).add(handle));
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
      await ingest(change.stream, [deleteEnvelope(change.instanceId, change.id)]);
      return;
    }
    let existing: Json = {};
    if (change.kind === "patch") {
      // The owner's scope covers two instances, so the read names the one it patches (Core 2336).
      const read = await adapterStep(
        "record.read",
        () =>
          http(`${base}/v1/streams/${encodeURIComponent(change.stream)}/records/${encodeURIComponent(change.id)}?${new URLSearchParams({ instance_id: change.instanceId })}`, {
            headers: { authorization: `Bearer ${need(owner, "An owner bearer")}` },
          }),
        { request: { method: "GET", url: `${base}/v1/streams/${change.stream}/records/{id}` } }
      );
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

  /**
   * Submit one exact RECORD envelope through the owner ingest route, the producer path this server has. The reply is
   * the product's own exchange; only the receipt counts the cases read are added to its body, from what the product
   * answered. A key the product did not accept is recorded as a stray so the next reseed removes it.
   */
  const submitRecord = async (instanceId: string, record: FixtureRecordWrite): Promise<PdppResponse> => {
    await freshOwner();
    if (typeof record.key === "string" && record.op !== "delete") {
      strayWrites.set(strayKey(record.stream, instanceId, record.key), {
        stream: record.stream,
        instance: instanceId,
        key: record.key,
      });
    }
    const reply = await pdppRequest(base, `/v1/streams/${encodeURIComponent(record.stream)}/records/ingest`, {
      method: "POST",
      token: need(owner, "An owner bearer"),
      headers: { "content-type": "application/json" },
      query: { method: connector, binding_generation: "1" },
      body: JSON.stringify([
        {
          instance: instanceId,
          key: record.key,
          emitted_at: record.emitted_at,
          ...(record.op === "delete" ? { op: "delete" } : {}),
          data: record.data,
        },
      ]),
      fetch: http,
    });
    const answered = object(reply.json);
    if (reply.status < 200 || reply.status >= 300 || !Array.isArray(answered.rejected)) {
      return reply;
    }
    // The suite reads `records_accepted` and `records_rejected` (tests/resource-family-producer.ts, `counts`). The
    // product's `accepted` and `rejected[]` mean the same, so they are reported under those names. `unchanged` (a
    // re-delivery that stored nothing) is neither, so it is left in the body as the product gave it and not counted.
    return {
      ...reply,
      json: { ...answered, records_accepted: answered.accepted, records_rejected: answered.rejected.length },
    };
  };

  const openRecordReads = async () => {
    await reseed();
    return { family, close: reseed };
  };

  // The owner-query witnesses: the titles view and its change through build-a's operator route (restored at each
  // reseed), and the owner list order derived from the cast the kit wrote. The expansion fixture is the second configuration (VANA_EXPANSION).
  const ownerQuery = (seeded: ReturnType<typeof resourceData>) => {
    const stored = new Set([seeded.cast.instances.first, seeded.cast.instances.second]);
    const { primary, related } = seeded.cast.streams;
    const declaredStreams = vanaResourcesDeclaration(sourceId).streams;
    const declaredCursorField = Array.isArray(declaredStreams)
      ? object(declaredStreams.find((stream) => object(stream).name === primary)).cursor_field
      : undefined;
    const order = vanaOwnerOrder({
      records: seeded.initialRecords().filter(({ instance_id }) => stored.has(instance_id)),
      primary,
      keyOnly: related,
      cursorField: seeded.sources[0]?.streams.find(({ name }) => name === primary)?.cursorField,
      declaredCursorField,
    });
    const { disposable } = config;
    return {
      view: W4_OWNER_VIEW.name,
      ownerSubjectExchange: async () => void (await ownerBearer()),
      ...(viewRevision ? { changeView: viewRevision.change } : {}),
      ...(order ? { order } : {}),
      ...(blobScope ? { blobScope } : {}),
      ...(ownerScope ? { scope: ownerScope } : {}),
      expansion: {
        stream: VANA_EXPANSION.parentStream,
        parent: VANA_EXPANSION.parent,
        many: VANA_EXPANSION.many,
        one: VANA_EXPANSION.one,
        structuralOnly: VANA_EXPANSION.structuralOnly,
        undeclared: VANA_EXPANSION.undeclared,
        sameInstance: VANA_EXPANSION.sameInstance,
        otherInstance: VANA_EXPANSION.otherInstance,
        // The related rows in other scopes: the second connection's child (also the other-instance witness) and the
        // seed source's child. The second subject does not exist: the server mints one owner subject.
        outsideScope: [VANA_EXPANSION.otherInstance, VANA_SEED_EXPANSION_CHILD],
      },
      ...(disposable && narrowOwner
        ? {
            pageCursor: {
              equivalentView: WRVA_EQUIVALENT_VIEW,
              narrowerScope: { token: narrowOwner, excludedInstance: seeded.cast.instances.second },
            },
          }
        : {}),
      ...(disposable && foreignOwner
        ? {
            crossSourceReference: {
              ownerToken: foreignOwner,
              source: disposable.foreign.sourceId,
              stream: disposable.foreign.stream,
              id: disposable.foreign.recordId,
              instanceId: disposable.foreign.instance,
              localTarget: { stream: seeded.cast.streams.related, id: "f1" },
            },
          }
        : crossSource
          ? { crossSourceReference: crossSource }
          : {}),
    };
  };

  /** The owner ends one of its connections through the owner route; the product's own answer comes back. */
  const disconnectOwnerInstance = async (instanceId: string): Promise<PdppResponse> => {
    await freshOwner();
    return pdppRequest(base, `/pdpp/connections/${encodeURIComponent(instanceId)}`, {
      method: "DELETE",
      token: need(owner, "An owner bearer"),
      fetch: http,
    });
  };

  const mintDisposableTokens = async (): Promise<void> => {
    const { disposable } = config;
    if (!disposable) return;
    const seeded = need(data, "The fixture seeded");
    narrowOwner = await mintNarrowOwner(base, config.ownerBootstrapToken, sourceId, seeded.cast.instances.first, http);
    foreignOwner = await requireOwnerToken(base, config.ownerBootstrapToken, disposable.foreign.sourceId, http);
  };

  // RS-7a's history horizon, from the product's own code. Changes-since cursors carry no time window: nothing prunes
  // `pdpp_record_changes` by age, so the retention window is unbounded (`retentionSeconds` = Infinity). The only expiry
  // the product implements is the redacted-reference overflow (packages/core/src/storage/pdpp-records/sync-selection.ts,
  // MAX_CARRIED_REDACTIONS), which is not a clock. The case never advances an unbounded horizon. `loseHistory` is the
  // RS-20b history-loss operation, which this server has no ordinary route for, so it stops with that reason.
  const openSyncHistory = async () => {
    const seeded = need(data, "The fixture seeded");
    const whole = wholeStoreAt(base);
    const stored = [seeded.cast.instances.first, seeded.cast.instances.second];
    // The owner's store holds the expansion streams too, so the inventory the owner's listing is compared with names them.
    const rows = [
      ...seeded.initialRecords().filter(({ instance_id }) => stored.includes(instance_id)),
      ...expansionRows(seeded.cast.instances, sourceId),
    ];
    const ownerStreamNames = [
      ...seeded.streamFixtures.map(({ name }) => name),
      VANA_EXPANSION.parentStream,
      VANA_EXPANSION.childStream,
    ];
    return {
      inventory: ownerStreamNames.map((stream) => {
        const own = rows.filter((row) => row.stream === stream);
        // The write control sends a disposable row's data as given, so it needs a seeded row without blob members.
        const template = own.find((row) => !("blob_ref" in row.data) && !("folder" in row.data));
        if (!template) {
          throw stop.control(
            "resources.openSyncHistory.inventory",
            `Vana fixture: stream ${stream} holds no seeded record without blob members to template a disposable row from.`
          );
        }
        const id = `rs7a-${stream}`;
        return {
          stream,
          records: own.map((row) => ({ id: row.id, instanceId: row.instance_id })),
          disposable: {
            id,
            instanceId: seeded.cast.instances.first,
            data: { ...template.data, ...(Object.hasOwn(template.data, "id") ? { id } : {}) },
          },
        };
      }),
      advance: () => {
        throw stop.control(
          "resources.openSyncHistory.advance",
          "The Personal Server has no retention clock to advance: its horizon is unbounded, so the case never ages it."
        );
      },
      loseHistory: () => {
        throw stop.control(
          "resources.openSyncHistory.loseHistory",
          "Vana action: the Personal Server has no ordinary route that prunes a sync baseline, so RS-20b's history loss is not offered."
        );
      },
      now: () => Date.now() / 1000,
      retentionSeconds: Number.POSITIVE_INFINITY,
      // History loss is the operator's whole-store restore on a throwaway server (vana-ps-whole-store.ts); the measured server has none.
      ...(whole ? { wholeStore: whole } : {}),
    };
  };

  // departure pending: openRecordReads needs a controlled clock for comparable cursor reads (RS-21c)
  const family: { -readonly [K in keyof ResourcesFamily]: ResourcesFamily[K] } = {
    kind: "resources",
    // One owner per server: the owner is the wallet the server is started with (packages/server/src/pdpp/bootstrap.ts:263,
    // 301-325) and no route adds a second to a running server.
    ownerSubjects: "single",
    limits: VANA_RESOURCES_LIMITS,
    // The server's store lives across cases, so each case starts from the seeded fixture. A grant never reseeds:
    // a case that writes and then asks for a grant reads its own writes.
    beforeCase: config.disposable
      ? async () => {
          await reseed();
          await mintDisposableTokens();
        }
      : reseed,
    controls: { write },
    ...(config.operatorToken
      ? { submitDeclarationDocument: (document) => submitDeclarationDocumentTo({ baseUrl: base, operatorToken: config.operatorToken }, document) }
      : {}),
    ...(config.disposable ? { disconnectOwnerInstance } : {}),
    introspection: vanaResourceIntrospection(
      base,
      config.clientId,
      http,
      async () => {
        await freshOwner();
        return owner;
      },
      disposableAt(base)
    ),
    openRecordReads,
    openSyncHistory,
    // The sources the server serves, from the owner's source list (GET /pdpp/v1/owner/sources, read with the server's
    // boot credential as the owner route accepts it): each source with a tokenless protected read that names it.
    servedSourceProbes: async () => {
      const listed = await http(`${base}/pdpp/v1/owner/sources`, {
        headers: { authorization: `Bearer ${config.ownerBootstrapToken}` },
      });
      const rows = listed.ok ? object(await listed.json().catch(() => undefined)).sources : undefined;
      const stream = encodeURIComponent(need(data, "The seeded fixture").cast.streams.primary);
      return (Array.isArray(rows) ? rows.map(object) : []).flatMap(({ source_id: sourceId }) =>
        typeof sourceId === "string"
          ? [{ sourceId, path: `/streams/${stream}/records`, query: { source: sourceId } }]
          : []
      );
    },
    // The owner's list of client grants (GET /pdpp/v1/grants, packages/core/src/pdpp-http/pdpp-auth.ts:2074), read with the
    // owner bearer: { grants: [{ grant_id, ... }], history }.
    ownerGrantList: {
      url: `${base}/pdpp/v1/grants`,
      idsOf: (body) => {
        const grants = (body as { grants?: unknown } | null | undefined)?.grants;
        return Array.isArray(grants) && grants.every((row) => typeof (row as { grant_id?: unknown })?.grant_id === "string")
          ? grants.map((row) => (row as { grant_id: string }).grant_id)
          : undefined;
      },
    },
    subjectIdForGrant: vanaSubjectIdForGrant(base, http, async () => {
      await freshOwner();
      return owner;
    }),
    submitRecord,
    ...(timeRevision ? { publishTimeRevision: timeRevision.publish, declareExpansion: timeRevision.declareExpansion } : {}),
    ...(timeRevision && config.disposable
      ? {
          publishPreset: async (name: string, streams: readonly ResourceStreamSelection[]) => {
            await timeRevision.publishPreset(name, streams);
            presetSelections.clear();
            presetSelections.set(name, structuredClone(streams));
          },
          grantFromPreset: (name: string) =>
            grant(need(presetSelections.get(name), "An acknowledged preset publication"), name),
        }
      : {}),
    ...(streamWithdrawal ? { withdrawStream: streamWithdrawal.withdraw } : {}),
    get reviewReceipts() {
      const operatorToken = config.operatorToken;
      const inventory = receipts.contractInventory as ReturnType<typeof withRouting>;
      if (!(inventory && operatorToken)) return receipts as NonNullable<ResourcesFamily["reviewReceipts"]>;
      // The routing rows name requests the suite makes while a case runs, so they are read when the receipt is read:
      // the server's own list of contract selections, taken at that moment.
      return {
        ...receipts,
        get contractInventory() {
          // A throwaway server is fronted by this process's own recording proxy, and the read below blocks this process
          // until its child answers, so it asks the server behind the proxy.
          const origin = disposableAt(base)?.proxy.upstream() ?? base;
          return withRouting(inventory, readListedSelections(origin, operatorToken));
        },
      } as NonNullable<ResourcesFamily["reviewReceipts"]>;
    },
    get fixture() {
      const seeded = need(data, "The fixture seeded");
      const ownerExportRecords = vanaOwnerExportRecords(
        seeded.cast as ResourceCast,
        [seeded.cast.instances.first, seeded.cast.instances.second],
        seeded.initialRecords(),
        acknowledgedSeed
      );
      const internalSubjectId = vanaInternalSubjectId(process.env.PDPP_VANA_OWNER_ADDRESS_DERIVED);
      const subjectMember = internalSubjectId === undefined ? {} : { internalSubjectId };
      return {
        blobs,
        cast: seeded.cast as ResourceCast,
        ...inventory,
        sourceId,
        storedInstances: [seeded.cast.instances.first, seeded.cast.instances.second],
        streams: seeded.streamFixtures.map((stream) => withExpectedOwnerMetadata(stream, sourceId)),
        ...(ownerExportRecords ? { ownerExportRecords } : {}),
        ownerQuery: ownerQuery(seeded),
        ...subjectMember,
      };
    },
    authorizationServerInventory: vanaAuthorizationServerInventory(base),
    grant,
    profileTokenKindProbes: VANA_PROFILE_TOKEN_KIND_PROBES,
    protectedUrl: `${base}/v1/streams`,
    queryBase: `${base}/v1`,
    requireCoreVersion: true,
    resource: base,
  };
  family.openExtensionDeployment = vanaOpenExtensionDeployment(() => family);
  // Only a throwaway server has an operator log the launcher reads; the measured server offers no probe.
  if (disposableAt(base)) {
    const openFailureProbe = vanaOpenFailureProbe(base, () => family);
    if (openFailureProbe) family.openFailureProbe = openFailureProbe;
    // Core 2732 on the local equivalent: a bearer's own expiry on a throwaway server with a short access-token lifetime.
    family.capturedLocalTokenValidation = vanaLocalLifetime(base, http, () => family, async () => {
      await freshOwner();
      return owner;
    });
  }
  return { prepare, family };
}

/**
 * VANA_TRACE=1 exactly: after the normal decision is captured, write the status, the error code and the request id
 * of a refused owner review to stderr, each bounded and reduced to plain characters. Never the body. Best effort: it
 * can never throw, so it cannot change a verdict.
 */
export function traceRefusal(response: Response, payload: unknown): void {
  try {
    if (process.env.VANA_TRACE !== "1" || response.ok) {
      return;
    }
    const field = (value: unknown) =>
      typeof value === "string" || typeof value === "number" ? String(value).replace(/[^\w.:-]/g, "?").slice(0, 64) : "-";
    const error = typeof payload === "object" && payload !== null ? (payload as Record<string, unknown>).error : undefined;
    const code = typeof error === "object" && error !== null ? (error as Record<string, unknown>).code : error;
    process.stderr.write(
      `  GET /pdpp/v1/authorize/{session}/review -> ${response.status} code=${field(code)} request_id=${field(response.headers.get("x-request-id"))}\n`
    );
  } catch {
    // Diagnostics only.
  }
}
