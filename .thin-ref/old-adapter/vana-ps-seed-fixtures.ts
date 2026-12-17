// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The record fixtures the legacy cases ask the adapter for: a sparse-projection record, single-instance reads,
// an exact-instant list and a multi-instance grant.
//
// Every fixture opens its own fresh connections of one synthetic source (`seed`), so each holds exactly the records
// the fixture wrote and nothing a case did not arrange. Records go in the way the product takes them from a producer:
// the owner registers a connection (PUT /pdpp/connections/{id}), mints a token scoped to it and ingests through the
// owner ingest route. The client reads through a grant the real journey issues (authorize, review, approve, PKCE
// exchange). Nothing here reaches the server's database.
//
// The product schema-checks every row it ingests. A fixture that needs a row the product refuses returns null, so
// its cases stay Not run and name the hook; no fixture writes around the product's admission.

import type {
  Evidence,
  FanInSelectionAttempt,
  IssuedGrant,
  MultiInstanceFixtureWithOwnerScope,
  OwnerGrantListing,
  SparseProjectionFixture,
} from "@pdpp/conformance-suite";
import { adapterStep, ProductAnswer } from "@pdpp/conformance-suite";
import { grantIdOfToken, grantThroughAccount, inAccountEntry } from "./vana-account-routes.ts";
import { connectorOf, mintOwnerToken, writeQuery } from "./vana-ps-owner.ts";
import { vanaProjectionMeaningStream } from "./vana-ps-selection-s4.ts";
import { isFanInRefusal, openThroughAccount, refuseKitOwnerSession } from "./vana-account-routes.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const PKCE_VERIFIER = "pdpp-conformance-verifier-0000000000000000000000000000";
const BATCH = 30;
/** Rows per connection in the multi-instance fixture: over the page maximum of 100, so one connection alone needs paging. */
const SIDE_ROWS = 110;

export const VANA_SEED_SOURCE_ID = "https://pdpp-conformance.invalid/source/seed";
export const VANA_SEED_CONNECTOR = connectorOf(VANA_SEED_SOURCE_ID);
/** The one stream of the seed source. Only `id` is required, so a grant's frozen floor is the key alone. */
export const VANA_SEED_STREAM = "seed_records";
/** The second stream of the seed source: what a `seed_records` `ref` field points at. */
export const VANA_SEED_TARGET_STREAM = "seed_ref_targets";
/**
 * The third stream of the seed source: it shares its name and shape with the resources source's `expansion_children`, so
 * an owner credential for this source reads a related row that source's expansion must never join (Core 2259: expansion
 * never widens the owner's read scope). `VANA_SEED_EXPANSION_CHILD` is the row the owner-read fixture writes into it.
 */
export const VANA_SEED_EXPANSION_STREAM = "expansion_children";
export const VANA_SEED_EXPANSION_CHILD = "child-other-source";

/** The Core SourceDeclaration of the seed source. The boot script writes it beside the others. */
export function vanaSeedDeclaration(): Json {
  return {
    protocol_version: "0.1.0",
    source: { kind: "connector", id: VANA_SEED_SOURCE_ID },
    declaration_version: "seed-v1",
    publisher: { id: "https://pdpp.dev/conformance-suite" },
    display: { name: "Conformance seed fixture" },
    streams: [
      {
        name: VANA_SEED_STREAM,
        description: "Records the record fixtures seed into fresh connections.",
        display: { label: VANA_SEED_STREAM },
        semantics: "mutable_state",
        schema: {
          $schema: SCHEMA_DIALECT,
          type: "object",
          properties: {
            id: { type: "string" },
            label: { type: "string" },
            event_at: { type: "string", format: "date-time" },
            note: { type: ["string", "null"] },
            extra: { type: "string" },
            private: { type: "string" },
            ref: {
              type: "object",
              properties: { source_id: { type: "string" }, stream: { type: "string" }, record_id: { type: "string" } },
              required: ["source_id", "stream", "record_id"],
              additionalProperties: false,
            },
          },
          required: ["id"],
          additionalProperties: false,
        },
        primary_key: ["id"],
        cursor_field: "event_at",
        consent_time_field: "event_at",
        selection: { fields: true, resources: false },
      },
      vanaProjectionMeaningStream(),
      {
        name: VANA_SEED_EXPANSION_STREAM,
        description: "Children in another source: the resources source's expansion of the same parent key must not join them.",
        display: { label: VANA_SEED_EXPANSION_STREAM },
        semantics: "mutable_state",
        schema: {
          $schema: SCHEMA_DIALECT,
          type: "object",
          properties: { id: { type: "string" }, parent: { type: "string" }, single_parent: { type: "string" } },
          required: ["id"],
          additionalProperties: false,
        },
        primary_key: ["id"],
        selection: { fields: true, resources: false },
      },
      {
        name: VANA_SEED_TARGET_STREAM,
        description: "Records the seed stream's `ref` field points at, in another stream of the same source.",
        display: { label: VANA_SEED_TARGET_STREAM },
        semantics: "mutable_state",
        schema: {
          $schema: SCHEMA_DIALECT,
          type: "object",
          properties: { id: { type: "string" }, label: { type: "string" }, event_at: { type: "string", format: "date-time" } },
          required: ["id"],
          additionalProperties: false,
        },
        primary_key: ["id"],
        cursor_field: "event_at",
        consent_time_field: "event_at",
        selection: { fields: true, resources: false },
      },
    ],
    extensions: {},
  };
}

/** The scope rows the server needs to serve the seed source: one per stream, `<connector>.<stream>`. */
export function vanaSeedScopes(): string[] {
  return [VANA_SEED_STREAM, VANA_SEED_TARGET_STREAM, VANA_SEED_EXPANSION_STREAM].map((name) => `${VANA_SEED_CONNECTOR}.${name}`);
}

export interface VanaSeedConfig {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly ownerBootstrapToken: string;
  readonly purposeCode: string;
  readonly redirectUri: string;
}

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v) => typeof v === "string") : []);

/** A connection id of the shape the server takes from the owner: `conn_` and a version 4 UUID. */
const connectionId = (): string => `conn_${crypto.randomUUID()}`;

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

/** A row the exact-instant list cases ask for: its slot, key and instant. */
interface ExactInstantRow {
  readonly event_at: string;
  readonly id: string;
  readonly instance: 0 | 1;
}

/** One record the fixtures write: its key and the data the product schema-checks. */
interface Row {
  readonly data: Json;
  readonly id: string;
}

/** A connection the fixture registered, with the credentials that write to and read it. */
interface Instance {
  readonly id: string;
  /** Owner token scoped to this one connection. */
  readonly scoped: string;
}

/** What a client grant over the seed stream gave the client. */
interface Client {
  readonly accessToken: string;
  readonly grant: Json;
  readonly grantId: string;
  /** The client's handle for each owner connection, from the server's own introspection bindings. */
  readonly handleOf: ReadonlyMap<string, string>;
  /** The client handles the grant lists, in the order the grant gave them. */
  readonly handles: readonly string[];
  readonly tokenResponse: Json;
}

/**
 * The seed source's building blocks (instances, ingest, owner reads, the grant journey) and the record fixtures built
 * on them. Other fixture files reuse the blocks through {@link vanaSeedKit}.
 */
function createSeed(config: VanaSeedConfig, http: Fetch) {
  const base = config.baseUrl.replace(/\/$/u, "");

  const sourceOwner = async (): Promise<string | null> =>
    mintOwnerToken(base, config.ownerBootstrapToken, VANA_SEED_SOURCE_ID, http);

  /** Register a fresh connection and mint the owner token scoped to it. Null when the product refuses either. */
  const openInstance = async (owner: string, label: string): Promise<Instance | null> => {
    const id = connectionId();
    const registered = await http(`${base}/pdpp/connections/${id}`, {
      method: "PUT",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
      body: JSON.stringify({ source_id: VANA_SEED_SOURCE_ID, method_id: VANA_SEED_CONNECTOR, label }),
    });
    if (!registered.ok) {
      return null;
    }
    const scoped = await http(`${base}/pdpp/v1/owner/token`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.ownerBootstrapToken}`, "content-type": "application/json" },
      body: JSON.stringify({ source_id: VANA_SEED_SOURCE_ID, instance_id: id }),
    });
    const token = object(await scoped.json().catch(() => undefined)).access_token;
    return typeof token === "string" ? { id, scoped: token } : null;
  };

  /** Ingest rows into one connection, through the ordinary producer route. True only when the product took every row. */
  const ingest = async (
    owner: string,
    instance: string,
    rows: readonly Row[],
    stream: string = VANA_SEED_STREAM
  ): Promise<boolean> => {
    for (let at = 0; at < rows.length; at += BATCH) {
      const chunk = rows.slice(at, at + BATCH);
      // biome-ignore lint/performance/noAwaitInLoops: one ingest at a time keeps the store's write order stable
      const response = await http(
        `${base}/v1/streams/${stream}/records/ingest?${writeQuery(VANA_SEED_SOURCE_ID)}`,
        {
          method: "POST",
          headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
          body: JSON.stringify(
            chunk.map((row) => ({ instance, key: row.id, emitted_at: new Date().toISOString(), data: row.data }))
          ),
        }
      );
      const body = object(await response.json().catch(() => undefined));
      const taken = (typeof body.accepted === "number" ? body.accepted : 0) + (typeof body.unchanged === "number" ? body.unchanged : 0);
      if (!response.ok || !Array.isArray(body.rejected) || body.rejected.length !== 0 || taken !== chunk.length) {
        return false;
      }
    }
    return true;
  };

  /** One owner DELETE of one record, through the ordinary owner route. True when the product answers success. */
  const remove = async (token: string, stream: string, instance: string, id: string): Promise<boolean> => {
    const response = await http(
      `${base}/v1/streams/${stream}/records/${encodeURIComponent(id)}?${new URLSearchParams({ instance_id: instance })}`,
      { method: "DELETE", headers: { authorization: `Bearer ${token}` } }
    );
    return response.ok;
  };

  /** The stored data of one record as the owner reads it, or undefined when the read does not return one. */
  const ownerRead = async (instance: Instance, id: string): Promise<Json | undefined> => {
    const response = await http(
      `${base}/v1/streams/${VANA_SEED_STREAM}/records/${encodeURIComponent(id)}?${new URLSearchParams({ instance_id: instance.id })}`,
      { headers: { authorization: `Bearer ${instance.scoped}` } }
    );
    if (!response.ok) {
      return undefined;
    }
    const data = object(await response.json().catch(() => undefined)).data;
    return typeof data === "object" && data !== null ? (data as Json) : undefined;
  };

  /**
   * Issue a client grant over the seed stream for these connections through the real journey, and read back the
   * client's handles from the server's own introspection bindings (`rs_instance` names the stored connection each
   * handle stands for). Null when a handle cannot be tied to a connection the fixture registered.
   */
  const issueClient = async (
    owner: string,
    instances: readonly Instance[],
    fields: readonly string[],
    also: readonly {
      readonly name: string;
      readonly fields: readonly string[];
      /** A consent time window on this stream only, as the grant journey takes it. */
      readonly timeRange?: { readonly since?: string; readonly until?: string };
    }[] = [],
    /** Grant only these streams instead of the seed stream: the first entry stands in for it. */
    main: { readonly name: string; readonly timeRange?: { readonly since?: string; readonly until?: string } } = {
      name: VANA_SEED_STREAM,
    }
  ): Promise<Client | null> => {
    const authorizeBody = {
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      code_challenge: await s256(PKCE_VERIFIER),
      code_challenge_method: "S256",
      client_display: { name: "pdpp-conformance-suite" },
      authorization_details: [
        {
          type: DATA_ACCESS_TYPE,
          source: { id: VANA_SEED_SOURCE_ID },
          purpose_code: config.purposeCode,
          access_mode: "continuous",
          streams: [
            {
              name: main.name,
              fields: [...fields],
              instance_ids: instances.map(({ id }) => id),
              ...(main.timeRange ? { time_range: { ...main.timeRange } } : {}),
            },
            ...also.map((extra) => ({
              name: extra.name,
              fields: [...extra.fields],
              instance_ids: instances.map(({ id }) => id),
              ...(extra.timeRange ? { time_range: { ...extra.timeRange } } : {}),
            })),
          ],
        },
      ],
    };
    let approval: Json;
    let response: Json;
    if (inAccountEntry()) {
      // Account entry: the app pushes this request to Account, the owner approves on its page, the app redeems the code.
      const byAccount = await grantThroughAccount(base, http, authorizeBody, PKCE_VERIFIER, "seed fixture grant", {
        // The fan-in case reads the server's refusal of this grant as its answer (isFanInRefusal below); any other refusal is read the same way.
        onRefusal: async () => undefined,
      });
      response = byAccount.response;
      approval = { grant_id: byAccount.grantId ?? grantIdOfToken(response) };
    } else {
      const authorizeRequest = { method: "POST", url: `${base}/pdpp/v1/authorize` };
      const submitted = await adapterStep(
        "authorization.submit",
        async () =>
          http(authorizeRequest.url, {
            method: "POST",
            headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
            body: JSON.stringify(authorizeBody),
          }),
        { request: authorizeRequest, accept: (status) => status === 201 }
      );
      const session = object(await submitted.json().catch(() => undefined)).session_id;
      if (typeof session !== "string") {
        throw new ProductAnswer("authorization.submit", { status: submitted.status, request: authorizeRequest });
      }
      const reviewRequest = { method: "GET", url: `${base}/pdpp/v1/authorize/{session}/review` };
      const reviewed = await adapterStep(
        "authorization.review",
        () =>
          http(`${base}/pdpp/v1/authorize/${encodeURIComponent(session)}/review`, {
            headers: { authorization: `Bearer ${owner}` },
          }),
        { request: reviewRequest }
      );
      const reviewBody = await reviewed.json().catch(() => undefined);
      const artifact = object(object(reviewBody).review);
      if (Object.keys(artifact).length === 0) {
        throw new ProductAnswer("authorization.review", { status: reviewed.status, body: reviewBody, request: reviewRequest });
      }
      const approveRequest = { method: "POST", url: `${base}/pdpp/v1/authorize/{session}/approve` };
      const approved = await adapterStep(
        "authorization.approve",
        () =>
          http(`${base}/pdpp/v1/authorize/${encodeURIComponent(session)}/approve`, {
            method: "POST",
            headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
            body: JSON.stringify(typeof artifact.review_digest === "string" ? { review_digest: artifact.review_digest } : {}),
          }),
        { request: approveRequest }
      );
      approval = object(await approved.json().catch(() => undefined));
      const code =
        typeof approval.redirect_uri === "string" ? new URL(approval.redirect_uri).searchParams.get("code") : null;
      if (!(code && typeof approval.grant_id === "string")) {
        throw new ProductAnswer("authorization.approve", { status: approved.status, body: approval, request: approveRequest });
      }
      const tokenRequest = { method: "POST", url: `${base}/pdpp/v1/token` };
      const exchanged = await adapterStep(
        "authorization.exchange",
        () =>
          http(tokenRequest.url, {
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
        { request: tokenRequest }
      );
      response = object(await exchanged.json().catch(() => undefined));
      if (typeof response.access_token !== "string") {
        throw new ProductAnswer("authorization.exchange", { status: exchanged.status, request: tokenRequest });
      }
      }
    const accessToken = response.access_token;
    const approvedGrantId = approval.grant_id;
    if (typeof accessToken !== "string" || typeof approvedGrantId !== "string") {
      throw new ProductAnswer("authorization.exchange", { status: 0, request: { method: "POST", url: `${base}/pdpp/v1/token` } });
    }
    const detail = (Array.isArray(response.authorization_details) ? response.authorization_details : [])
      .map(object)
      .find(({ type }) => type === DATA_ACCESS_TYPE);
    const grant = object(detail?.grant);
    const stream = (Array.isArray(grant.streams) ? grant.streams : []).map(object).find(({ name }) => name === main.name);
    const handles = strings(stream?.instance_ids);
    if (grant.grant_id !== approvedGrantId || handles.length !== instances.length) {
      return null;
    }
    const introspected = await http(`${base}/pdpp/v1/introspect`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: accessToken }).toString(),
    });
    const bindings = object(await introspected.json().catch(() => undefined)).pdpp_instance_bindings;
    const stored = new Map<string, string>();
    for (const binding of (Array.isArray(bindings) ? bindings : []).map(object)) {
      if (binding.stream === main.name && typeof binding.instance_id === "string" && typeof binding.rs_instance === "string") {
        stored.set(binding.instance_id, binding.rs_instance);
      }
    }
    // Each connection must be named by exactly one handle the grant lists, and each handle must name a connection
    // this fixture registered. Nothing is mapped by position.
    const handleOf = new Map<string, string>();
    for (const handle of handles) {
      const connection = stored.get(handle);
      if (connection === undefined || !instances.some(({ id }) => id === connection) || handleOf.has(connection)) {
        return null;
      }
      handleOf.set(connection, handle);
    }
    return {
      accessToken,
      grant,
      grantId: approvedGrantId,
      handleOf,
      handles,
      tokenResponse: response,
    };
  };

  /**
   * Issue the grant for these connections; when the server refuses a stream that lists several instances
   * (`unsupported_instance_fan_in`, approval.ts:515-523 and :730-738), issue one grant per connection instead.
   * Core 1184 and 1398 do not oblige an authorization server to issue fan-in. Any other answer passes through.
   */
  const issueClientOrEach = async (
    owner: string,
    instances: readonly Instance[],
    fields: readonly string[]
  ): Promise<{ readonly fanIn: Client | null; readonly each?: readonly Client[] }> => {
    try {
      return { fanIn: await issueClient(owner, instances, fields) };
    } catch (error) {
      if (!isFanInRefusal(error)) {
        throw error;
      }
    }
    const each: Client[] = [];
    for (const instance of instances) {
      // biome-ignore lint/performance/noAwaitInLoops: one grant at a time
      const client = await issueClient(owner, [instance], fields);
      if (!client) {
        return { fanIn: null };
      }
      each.push(client);
    }
    return { fanIn: null, each };
  };

  const issued = (client: Client): IssuedGrant => ({
    accessToken: client.accessToken,
    grantId: client.grantId,
    rawGrant: client.grant,
    streams: (Array.isArray(client.grant.streams) ? client.grant.streams : []).map((entry) => {
      const stream = object(entry);
      return { name: String(stream.name), fields: strings(stream.fields) };
    }),
    tokenResponseBody: client.tokenResponse,
  });

  const frozen = (client: Client): Json =>
    (Array.isArray(client.grant.streams) ? client.grant.streams : []).map(object).find(({ name }) => name === VANA_SEED_STREAM) ?? {};

  /** One connection holding one record, and a client grant over it. */
  const oneRecord = async (fields: readonly string[], row: Row) => {
    const owner = await sourceOwner();
    const instance = owner ? await openInstance(owner, "Single-record fixture") : null;
    if (!(owner && instance && (await ingest(owner, instance.id, [row])))) {
      return null;
    }
    return { owner, instance, client: await issueClient(owner, [instance], fields) };
  };

  /**
   * A record whose frozen floor is the key alone (the seed stream requires only `id`), with `note` (a declared-nullable
   * field, stored as null) and `extra` granted and `label`, `event_at` and `private` outside the grant. Reports the stored value of any field before
   * and after an ordinary replacement, read back through the owner's own scoped token.
   */
  const sparseProjectionFixture = async (): Promise<SparseProjectionFixture | null> => {
    const data: Json = {
      id: "sparse-1",
      label: "Sparse record",
      event_at: "2026-02-03T04:05:06Z",
      note: null,
      extra: "sparse-extra-value",
      private: "sparse-private-value",
    };
    const arranged = await oneRecord(["id", "note", "extra"], { id: "sparse-1", data });
    const client = arranged?.client;
    if (!(arranged && client)) {
      return null;
    }
    const handle = client.handleOf.get(arranged.instance.id);
    const required = strings(frozen(client).required_fields);
    if (!(handle && required.length > 0)) {
      return null;
    }
    let current = { ...data };
    let edits = 0;
    return {
      grant: issued(client),
      omittedField: "extra",
      record: { id: "sparse-1", instanceId: handle, data },
      requestedField: "note",
      requiredFields: required,
      stream: VANA_SEED_STREAM,
      sync: {
        hiddenField: "private",
        write: async (field) => {
          const stored = await ownerRead(arranged.instance, "sparse-1");
          if (!stored) {
            return null;
          }
          edits += 1;
          current = { ...stored, [field]: `${String(stored[field])}-edit-${edits}` };
          if (!(await ingest(arranged.owner, arranged.instance.id, [{ id: "sparse-1", data: current }]))) {
            return null;
          }
          const after = await ownerRead(arranged.instance, "sparse-1");
          return after ? { before: stored[field], after: after[field] } : null;
        },
      },
    };
  };

  /** A known record in exactly one connection, read by a token scoped to that connection. */
  const singleInstanceOwnerReadFixture = async () => {
    const data: Json = { id: "owner-single-1", label: "Owner single", note: "owner-single-note-value" };
    const owner = await sourceOwner();
    const instance = owner ? await openInstance(owner, "Owner single-instance fixture") : null;
    if (!(owner && instance && (await ingest(owner, instance.id, [{ id: "owner-single-1", data }])))) {
      return null;
    }
    // A related row in this source, whose parent key equals the resources source's expansion parent ("parent").
    const child: Row = { id: VANA_SEED_EXPANSION_CHILD, data: { id: VANA_SEED_EXPANSION_CHILD, parent: "parent", single_parent: "parent" } };
    if (!(await ingest(owner, instance.id, [child], VANA_SEED_EXPANSION_STREAM))) {
      return null;
    }
    return { expectedData: data, id: "owner-single-1", instanceId: instance.id, stream: VANA_SEED_STREAM, token: instance.scoped };
  };

  /** A known record in exactly one connection, and the client grant over it. The client's handle is the instance. */
  const singleInstanceClientReadFixture = async () => {
    const data: Json = { id: "client-single-1", label: "Client single", note: "client-single-note-value" };
    const arranged = await oneRecord(["id", "label", "note"], { id: "client-single-1", data });
    const client = arranged?.client;
    const handle = client?.handleOf.get(arranged?.instance.id ?? "");
    if (!(client && handle)) {
      return null;
    }
    return {
      expectedData: data,
      grant: { accessToken: client.accessToken, grantId: client.grantId, rawGrant: client.grant },
      id: "client-single-1",
      instanceId: handle,
      stream: VANA_SEED_STREAM,
    };
  };

  /**
   * Seed exactly these rows into two otherwise empty connections. Slot 0 and 1 are the grant's handles in Unicode
   * code-point order. Null when the product refuses a row, for example an instant its date-time check does not take.
   */
  const exactInstantListFixture = async (rows: readonly ExactInstantRow[]) => {
    const owner = await sourceOwner();
    const first = owner ? await openInstance(owner, "Exact-instant fixture 1") : null;
    const second = owner ? await openInstance(owner, "Exact-instant fixture 2") : null;
    if (!(owner && first && second)) {
      return null;
    }
    const arranged = await issueClientOrEach(owner, [first, second], ["id", "event_at"]);
    if (arranged.each) {
      // One grant per connection; the grants' handles in code-point order are the two slots.
      const ordered = [...arranged.each].sort((a, b) =>
        [...(a.handles[0] as string)] < [...(b.handles[0] as string)] ? -1 : 1
      ) as [Client, Client];
      for (const slot of [0, 1] as const) {
        const connection = [...ordered[slot].handleOf.keys()][0];
        const own = rows.filter((row) => row.instance === slot).map((row) => ({ id: row.id, data: { id: row.id, event_at: row.event_at } }));
        // biome-ignore lint/performance/noAwaitInLoops: one connection's rows at a time
        if (!connection || (own.length > 0 && !(await ingest(owner, connection, own)))) {
          return null;
        }
      }
      return {
        grant: issued(ordered[0]),
        instanceIds: [ordered[0].handles[0] as string, ordered[1].handles[0] as string] as [string, string],
        perInstance: ordered.map((client) => ({ grant: issued(client), instanceId: client.handles[0] as string })),
        sortField: typeof frozen(ordered[0]).sort_field === "string" ? (frozen(ordered[0]).sort_field as string) : null,
        stream: VANA_SEED_STREAM,
      };
    }
    const client = arranged.fanIn;
    if (!client) {
      return null;
    }
    const [low, high] = [...client.handles].sort((a, b) => ([...a] < [...b] ? -1 : a === b ? 0 : 1)) as [string, string];
    const connectionOf = (handle: string) => [...client.handleOf].find(([, h]) => h === handle)?.[0];
    const slots = [connectionOf(low), connectionOf(high)];
    for (const slot of [0, 1] as const) {
      const connection = slots[slot];
      const own = rows.filter((row) => row.instance === slot).map((row) => ({ id: row.id, data: { id: row.id, event_at: row.event_at } }));
      // biome-ignore lint/performance/noAwaitInLoops: one connection's rows at a time
      if (!connection || (own.length > 0 && !(await ingest(owner, connection, own)))) {
        return null;
      }
    }
    return {
      grant: issued(client),
      instanceIds: [low, high] as [string, string],
      sortField: typeof frozen(client).sort_field === "string" ? (frozen(client).sort_field as string) : null,
      stream: VANA_SEED_STREAM,
    };
  };

  /**
   * One grant listing two handles for the seed stream: 110 records in each connection, cursors interleaved with
   * equal values across the two, and a few records with no cursor. The `records` list is what this fixture wrote,
   * never read back.
   */
  const issueMultiInstanceGrant = async (): Promise<MultiInstanceFixtureWithOwnerScope | null> => {
    const owner = await sourceOwner();
    const first = owner ? await openInstance(owner, "Multi-instance fixture 1") : null;
    const second = owner ? await openInstance(owner, "Multi-instance fixture 2") : null;
    if (!(owner && first && second)) {
      return null;
    }
    const start = Date.UTC(2026, 0, 1);
    const at = (minutes: number) => new Date(start + minutes * 60_000).toISOString().replace(".000Z", "Z");
    const written: { id: string; connection: string; cursor: string | null; data: Json }[] = [];
    for (const [side, instance] of [
      ["a", first],
      ["b", second],
    ] as const) {
      for (let i = 0; i < SIDE_ROWS; i += 1) {
        // Side a takes the even minutes and side b the odd ones; every fifth b row repeats a's instant, and every
        // twentieth row of each side has no cursor, so concatenation and true merge order differ.
        const minute = side === "a" ? 2 * i : i % 5 === 0 ? 2 * i : 2 * i + 1;
        const cursor = i % 20 === 19 ? null : at(minute);
        const id = `${side}-${String(i).padStart(2, "0")}`;
        written.push({
          id,
          connection: instance.id,
          cursor,
          data: { id, label: `Row ${id}`, ...(cursor === null ? {} : { event_at: cursor }) },
        });
      }
    }
    for (const instance of [first, second]) {
      const mine = written.filter((row) => row.connection === instance.id);
      // biome-ignore lint/performance/noAwaitInLoops: one connection's rows at a time
      if (!(await ingest(owner, instance.id, mine.map(({ id, data }) => ({ id, data }))))) {
        return null;
      }
    }
    // The seed source's owner token covers both connections whether or not a client grant can list them together; the
    // connections are ones this fixture registered, and the source holds only fixture connections.
    const ownerScope = {
      disposable: true as const,
      instanceIds: [first.id, second.id] as [string, string],
      records: written.map(({ id, connection }) => ({ id, instanceId: connection })),
      token: owner,
    };
    const arranged = await issueClientOrEach(owner, [first, second], ["id", "label", "event_at"]);
    if (arranged.each) {
      // The server does not issue fan-in: the first connection's own grant, on its own records, stands for the
      // list, order, cursor and changes_since rules; what only a response spanning two instances shows is not arranged.
      const [only] = arranged.each;
      if (!only) {
        return null;
      }
      const own = written.filter((row) => row.connection === first.id);
      const own_sort = frozen(only).sort_field;
      return {
        cursorField: "event_at",
        fanInRefused: true as const,
        grant: issued(only),
        instanceIds: only.handles,
        ownerScope,
        records: own.map(({ id, cursor }) => ({ id, instanceId: only.handles[0] as string, cursor })),
        sortField: typeof own_sort === "string" ? own_sort : null,
        stream: VANA_SEED_STREAM,
      };
    }
    const client = arranged.fanIn;
    if (!client) {
      return null;
    }
    const sortField = frozen(client).sort_field;
    return {
      cursorField: "event_at",
      grant: issued(client),
      instanceIds: client.handles,
      ownerScope,
      records: written.map(({ id, connection, cursor }) => ({ id, instanceId: client.handleOf.get(connection) as string, cursor })),
      sortField: typeof sortField === "string" ? sortField : null,
      stream: VANA_SEED_STREAM,
    };
  };

  /** A request summary and response status, without header values or body text. */
  const exchangeOf = (method: string, url: string, status: number): Evidence => ({
    request: { method, url, headers: {} },
    response: { status, headers: {}, body: "" },
  });

  /** The owner's own grant list (GET /pdpp/v1/grants, pdpp-auth.ts `app.get("/grants")`) and the ids it names. */
  const ownerGrantListing = async (owner: string): Promise<OwnerGrantListing | null> => {
    const url = `${base}/pdpp/v1/grants`;
    const response = await http(url, { headers: { authorization: `Bearer ${owner}` } });
    const grants = object(await response.json().catch(() => undefined)).grants;
    const ids = (Array.isArray(grants) ? grants : []).map((row) => object(row).grant_id);
    return response.ok && ids.every((id) => typeof id === "string")
      ? { evidence: exchangeOf("GET", url, response.status), grantIds: ids as string[] }
      : null;
  };

  /**
   * An ordinary owner attempt to authorize the seed stream over two fresh connections, the way `issueClient` does it
   * (authorize, then review), stopped at the server's answer to the review. The owner's grant list is read before the
   * attempt and after the answer. Null when the server does not refuse the selection (a fan-in grant can then be
   * issued through `issueMultiInstanceGrant`), or when a step other than the refusal fails. Nothing is approved, so
   * no grant exists afterwards; the grant list shows that, not the refusal alone.
   */
  const fanInSelectionAttempt = async (): Promise<FanInSelectionAttempt | null> => {
    const owner = await sourceOwner();
    const first = owner ? await openInstance(owner, "Fan-in attempt 1") : null;
    const second = owner ? await openInstance(owner, "Fan-in attempt 2") : null;
    if (!(owner && first && second)) {
      return null;
    }
    const grantsBefore = await ownerGrantListing(owner);
    if (inAccountEntry()) {
      // Account entry: the app pushes the request to Account and Account's page opens the session and asks the server for its
      // review. The refusal the page received for that review is the server's answer; no session is opened with the owner's token.
      const opened = await openThroughAccount(
        base,
        {
          client_id: config.clientId,
          redirect_uri: config.redirectUri,
          code_challenge: await s256(PKCE_VERIFIER),
          code_challenge_method: "S256",
          client_display: { name: "pdpp-conformance-suite" },
          authorization_details: [
            {
              type: DATA_ACCESS_TYPE,
              source: { id: VANA_SEED_SOURCE_ID },
              purpose_code: config.purposeCode,
              access_mode: "continuous",
              streams: [{ name: VANA_SEED_STREAM, fields: ["id"], instance_ids: [first.id, second.id] }],
            },
          ],
        },
        "the fan-in request"
      );
      if (opened.kind === "review" || opened.refusal?.member !== "authorization.review") {
        return null;
      }
      const afterByPage = await ownerGrantListing(owner);
      return grantsBefore && afterByPage
        ? {
            grantsAfter: afterByPage,
            grantsBefore,
            instanceIds: [first.id, second.id],
            refusal: exchangeOf("GET", `${base}/pdpp/v1/authorize/{session}/review`, opened.refusal.status),
            stream: VANA_SEED_STREAM,
          }
        : null;
    }
    refuseKitOwnerSession("the fan-in request");
    const authorizeRequest = { method: "POST", url: `${base}/pdpp/v1/authorize` };
    const submitted = await adapterStep(
      "authorization.submit",
      async () =>
        http(authorizeRequest.url, {
          method: "POST",
          headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
          body: JSON.stringify({
            client_id: config.clientId,
            redirect_uri: config.redirectUri,
            code_challenge: await s256(PKCE_VERIFIER),
            code_challenge_method: "S256",
            client_display: { name: "pdpp-conformance-suite" },
            authorization_details: [
              {
                type: DATA_ACCESS_TYPE,
                source: { id: VANA_SEED_SOURCE_ID },
                purpose_code: config.purposeCode,
                access_mode: "continuous",
                streams: [{ name: VANA_SEED_STREAM, fields: ["id"], instance_ids: [first.id, second.id] }],
              },
            ],
          }),
        }),
      { request: authorizeRequest, accept: (status) => status === 201 }
    );
    const session = object(await submitted.json().catch(() => undefined)).session_id;
    if (typeof session !== "string") {
      return null;
    }
    const reviewUrl = `${base}/pdpp/v1/authorize/${encodeURIComponent(session)}/review`;
    const reviewed = await http(reviewUrl, { headers: { authorization: `Bearer ${owner}` } });
    const review = object(object(await reviewed.json().catch(() => undefined)).review);
    if (reviewed.ok || Object.keys(review).length > 0) {
      return null;
    }
    const grantsAfter = await ownerGrantListing(owner);
    if (!(grantsBefore && grantsAfter)) {
      return null;
    }
    return {
      grantsAfter,
      grantsBefore,
      instanceIds: [first.id, second.id],
      refusal: exchangeOf("GET", `${base}/pdpp/v1/authorize/{session}/review`, reviewed.status),
      stream: VANA_SEED_STREAM,
    };
  };

  /**
   * The client's handle for a connection this call registered, granted over and then ended through the owner route
   * (DELETE /pdpp/connections/{id}). The handle names a connection the owner no longer holds, so a request that names it
   * is a request for an ineligible instance. Nothing else holds the connection; the shared fixture is untouched.
   * Null when the product refuses a step.
   */
  const endedInstanceHandle = async (): Promise<string | null> => {
    const owner = await sourceOwner();
    const instance = owner ? await openInstance(owner, "Ended connection") : null;
    if (!(owner && instance)) {
      return null;
    }
    const handle = (await issueClient(owner, [instance], ["id"]))?.handleOf.get(instance.id);
    if (!handle) {
      return null;
    }
    const ended = await http(`${base}/pdpp/connections/${instance.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${owner}` },
    });
    return ended.ok ? handle : null;
  };

  return {
    fixtures: {
      exactInstantListFixture,
      fanInSelectionAttempt,
      issueMultiInstanceGrant,
      singleInstanceClientReadFixture,
      singleInstanceOwnerReadFixture,
      sparseProjectionFixture,
    },
    kit: { endedInstanceHandle, frozen, ingest, issueClient, issued, openInstance, remove, sourceOwner },
  };
}

export type VanaSeedKit = ReturnType<typeof createSeed>["kit"];

export function vanaSeedFixtures(config: VanaSeedConfig, http: Fetch = fetch) {
  return createSeed(config, http).fixtures;
}

/** The seed source's building blocks, for fixtures that need a connection, an ingest or a grant of their own. */
export function vanaSeedKit(config: VanaSeedConfig, http: Fetch = fetch): VanaSeedKit {
  return createSeed(config, http).kit;
}

/** Record ids the launcher seeds into each spotify stream (scripts/vana-target.sh `ingest_stream`), keyed by stream. */
const LAUNCHER_SEEDED_IDS: Readonly<Record<string, readonly string[]>> = {
  top_artists: ["art_1", "art_2", "art_3", "art_4", "art_5"],
  saved_tracks: ["trk_1", "trk_2", "trk_3"],
  media: ["med_1"],
  conformance_disposable: ["disp_1", "disp_2", "disp_3", "disp_4", "disp_5", "disp_6"],
  conformance_disposable_2: ["dispb_1", "dispb_2", "dispb_3", "dispb_4", "dispb_5", "dispb_6"],
};

/**
 * The records a client grant sees in a launcher-seeded stream, for `IssuedGrant.beginningSyncInventory`. The ids are
 * the ones the launcher wrote, never read from the server; the client's handle for the owner's one instance comes
 * from the server's introspection bindings of the grant's own token. Only for a grant with no resources list or time
 * window on the stream, which then sees every seeded record. Undefined when the stream is not launcher-seeded or the
 * token binds anything but one handle for it.
 */
export function vanaBeginningSyncInventory(config: VanaSeedConfig, sourceId: string, http: Fetch = fetch) {
  const base = config.baseUrl.replace(/\/$/u, "");
  return async (accessToken: string, stream: string) => {
    const ids = LAUNCHER_SEEDED_IDS[stream];
    const owner = await mintOwnerToken(base, config.ownerBootstrapToken, sourceId, http);
    if (!(ids && owner)) {
      return undefined;
    }
    const response = await http(`${base}/pdpp/v1/introspect`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: accessToken }).toString(),
    });
    const bindings = object(await response.json().catch(() => undefined)).pdpp_instance_bindings;
    const handles = new Set(
      (Array.isArray(bindings) ? bindings : [])
        .map(object)
        .filter((binding) => binding.stream === stream && binding.source_id === sourceId)
        .map((binding) => binding.instance_id)
        .filter((handle): handle is string => typeof handle === "string")
    );
    const [handle] = [...handles];
    return handles.size === 1 && handle ? { stream, records: ids.map((id) => ({ id, instanceId: handle })) } : undefined;
  };
}
