// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Fixtures for the blob, projection, time-window and field-refusal cases (lane conf-s5-blobhttp):
//
//   - `blobFixture.projectionExcluded` and `.windowExcluded`: two real blobs that a record references only through a
//     field the grant omits, or only from outside the grant's time window. The launcher seeds them
//     (scripts/vana-target.sh `seed_blobs`, stream `media_pairs`); the ids come from the launcher's own upload
//     answers, exported to target.env, never read back from the product under test.
//   - `operatorHttpFixture.projection` and `.recordListTimeWindow`: ordinary client list reads of records written
//     through the producer route, under grants issued by the real journey. The reads go through `node:http` only
//     because `fetch` does not expose the response's trailer section, which the case requires to be observed.
//   - `fieldRefusalFixture`: a source of its own with three `pdpp_fixture_` fields, one record, a frozen same-client
//     grant that allows one field, and re-publication of the source's declaration through the operator route.
//   - `recordOperatorFixture.issueTimeBoundGrant`: an ordinary client grant with a time window over the disposable
//     instance, with the client's handle read from the server's own introspection bindings.
//
// Nothing here answers for the product. A step the product refuses leaves the member out (the case then stays Not
// run and names it) or returns null.

import { request as httpRequest } from "node:http";
import type {
  BlobFixture,
  FieldRefusalFixture,
  GrantRequest,
  IssuedGrant,
  OperatorHttpFixture,
  RecordOperatorFixture,
} from "@pdpp/conformance-suite";
import { connectorOf, mintOwnerToken, writeQuery } from "./vana-ps-owner.ts";
import { VANA_OPERATOR_SOURCE_ID } from "./vana-ps-operator.ts";
import { VANA_SEED_SOURCE_ID, VANA_SEED_STREAM } from "./vana-ps-seed-fixtures.ts";
import { grantIdOfToken, grantThroughAccount, inAccountEntry } from "./vana-account-routes.ts";
import { refuseKitOwnerSession } from "./vana-account-routes.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;
type OperatorRead = NonNullable<OperatorHttpFixture["projection"]>["implicit"];

const SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const PKCE_VERIFIER = "pdpp-conformance-verifier-0000000000000000000000000000";
const CORE_VERSION = "0.1";

/** The Spotify source's stream the launcher declares and seeds for the excluded-reference blob cases. */
export const VANA_BLOB_PAIR_STREAM = "media_pairs";
/** Launcher-exported ids (scripts/vana-target.sh seed_blobs): the blobs only `media_pairs` records outside the grant reach. */
export const VANA_PAIR_ALT_BLOB_ENV = "PDPP_VANA_PAIR_ALT_BLOB_ID";
export const VANA_WINDOW_OUTSIDE_BLOB_ENV = "PDPP_VANA_WINDOW_OUTSIDE_BLOB_ID";
/** The consent-time floor of the window case: `pair_1` (2026-04-01) is inside it, `pair_old` (2025-06-01) is not. */
const BLOB_WINDOW_FROM = "2026-01-01T00:00:00Z";

/** The record-list window the suite prescribes (packages/conformance-suite harness/operator-http.ts RECORD_LIST_TIME_WINDOW). */
const WINDOW = {
  since: "2026-01-01T01:00:00.123456789+01:00",
  until: "2025-12-31T19:00:00.123456791-05:00",
  before: "2026-01-01T00:00:00.123456788Z",
  atSince: "2026-01-01T00:00:00.123456789Z",
  inside: "2026-01-01T00:00:00.123456790Z",
  atUntil: "2026-01-01T00:00:00.123456791Z",
} as const;

// --- The field-refusal source ---------------------------------------------------------------------------------

export const VANA_BLOBHTTP_SOURCE_ID = "https://pdpp-conformance.invalid/source/blobhttp";
export const VANA_BLOBHTTP_CONNECTOR = connectorOf(VANA_BLOBHTTP_SOURCE_ID);
export const VANA_FIELD_REFUSAL_STREAM = "field_refusal";
const GRANTED_FIELD = "pdpp_fixture_granted_field";
export const DENIED_FIELDS = ["pdpp_fixture_denied_alpha", "pdpp_fixture_denied_beta"] as const;

/** The stream the withdrawn declaration declares in place of the fixture stream. */
const WITHDRAWN_PLACEHOLDER_STREAM = "pdpp_fixture_other_stream";

/** `withdrawn`: the declaration no longer declares the fixture stream (it declares a placeholder stream instead). */
export function refusalDeclaration(version: string, withFirstDenied: boolean, withdrawn = false): Json {
  const fields = [GRANTED_FIELD, ...(withFirstDenied ? [DENIED_FIELDS[0]] : []), DENIED_FIELDS[1]];
  return {
    protocol_version: "0.1.0",
    source: { kind: "connector", id: VANA_BLOBHTTP_SOURCE_ID },
    declaration_version: version,
    publisher: { id: "https://pdpp.dev/conformance-suite" },
    display: { name: "Conformance field-refusal fixture" },
    streams: [
      {
        name: withdrawn ? WITHDRAWN_PLACEHOLDER_STREAM : VANA_FIELD_REFUSAL_STREAM,
        description: "One record with a granted field and two ungranted fixture fields.",
        display: { label: withdrawn ? WITHDRAWN_PLACEHOLDER_STREAM : VANA_FIELD_REFUSAL_STREAM },
        semantics: "mutable_state",
        schema: {
          $schema: SCHEMA_DIALECT,
          type: "object",
          properties: { id: { type: "string" }, ...Object.fromEntries(fields.map((name) => [name, { type: "string" }])) },
          required: ["id"],
          additionalProperties: false,
        },
        primary_key: ["id"],
        selection: { fields: true, resources: false },
      },
    ],
    extensions: {},
  };
}

/** The Core SourceDeclaration of the field-refusal source. The boot script writes it beside the others. */
export function vanaBlobHttpDeclaration(): Json {
  return refusalDeclaration("blobhttp-boot", true);
}

/** The scope rows the server needs to serve the source: one per stream, `<connector>.<stream>`. */
export function vanaBlobHttpScopes(): string[] {
  return [`${VANA_BLOBHTTP_CONNECTOR}.${VANA_FIELD_REFUSAL_STREAM}`];
}

// --- Shared journey helpers ------------------------------------------------------------------------------------

export interface VanaBlobHttpConfig {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly operatorToken?: string | undefined;
  readonly ownerBootstrapToken: string;
  readonly purposeCode: string;
  readonly redirectUri: string;
}

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v) => typeof v === "string") : []);

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return Buffer.from(digest).toString("base64url");
}

/** A grant the real journey issued, with the client's handle for each owner connection it covers. */
interface Granted {
  readonly accessToken: string;
  readonly grantId: string;
  readonly handleOf: ReadonlyMap<string, string>;
  readonly rawGrant: Json;
  readonly tokenResponse: Json;
}

interface JourneyRequest {
  readonly fields: readonly string[];
  readonly instanceIds: readonly string[];
  readonly source: string;
  readonly stream: string;
  readonly timeRange?: { readonly since?: string | undefined; readonly until?: string | undefined };
}

/**
 * Issue a client grant over one stream of one source through authorize, review, approve and the PKCE exchange, then
 * read the client's handle for each connection from the server's introspection bindings (`rs_instance` names the
 * stored connection). Null when a step is refused or a handle cannot be tied to a connection of the request.
 */
async function issueGrant(
  config: VanaBlobHttpConfig,
  owner: string,
  request: JourneyRequest,
  http: Fetch
): Promise<Granted | null> {
  const base = config.baseUrl.replace(/\/$/u, "");
  const ownerHeaders = { authorization: `Bearer ${owner}`, "content-type": "application/json" };
  const authorizeBody = {
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      code_challenge: await s256(PKCE_VERIFIER),
      code_challenge_method: "S256",
      client_display: { name: "pdpp-conformance-suite" },
      authorization_details: [
        {
          type: DATA_ACCESS_TYPE,
          source: { id: request.source },
          purpose_code: config.purposeCode,
          access_mode: "continuous",
          streams: [
            {
              name: request.stream,
              fields: [...request.fields],
              instance_ids: [...request.instanceIds],
              ...(request.timeRange
                ? {
                    time_range: {
                      ...(request.timeRange.since ? { since: request.timeRange.since } : {}),
                      ...(request.timeRange.until ? { until: request.timeRange.until } : {}),
                    },
                  }
                : {}),
            },
          ],
        },
      ],
    };
  let approval: Record<string, unknown>;
  let tokenResponse: Record<string, unknown>;
  if (inAccountEntry()) {
    // Account entry: the app pushes the request to Account, the owner approves on its page, the app redeems the code.
    const byAccount = await grantThroughAccount(base, http, authorizeBody, PKCE_VERIFIER, "blob read grant");
    tokenResponse = byAccount.response;
    approval = { grant_id: byAccount.grantId ?? grantIdOfToken(tokenResponse) };
  } else {
  const submitted = await http(`${base}/pdpp/v1/authorize`, {
    method: "POST",
    headers: ownerHeaders,
    body: JSON.stringify(authorizeBody),
  });
    const session = object(await submitted.json().catch(() => undefined)).session_id;
    if (submitted.status !== 201 || typeof session !== "string") {
      return null;
    }
    const reviewed = await http(`${base}/pdpp/v1/authorize/${encodeURIComponent(session)}/review`, {
      headers: { authorization: `Bearer ${owner}` },
    });
    const artifact = object(object(await reviewed.json().catch(() => undefined)).review);
    if (!reviewed.ok || Object.keys(artifact).length === 0) {
      return null;
    }
    const approved = await http(`${base}/pdpp/v1/authorize/${encodeURIComponent(session)}/approve`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify(typeof artifact.review_digest === "string" ? { review_digest: artifact.review_digest } : {}),
    });
    approval = object(await approved.json().catch(() => undefined));
    const code = typeof approval.redirect_uri === "string" ? new URL(approval.redirect_uri).searchParams.get("code") : null;
    if (!(approved.ok && code && typeof approval.grant_id === "string")) {
      return null;
    }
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
    tokenResponse = object(await exchanged.json().catch(() => undefined));
    if (typeof tokenResponse.access_token !== "string") {
      return null;
    }
  }
  const accessToken = tokenResponse.access_token;
  const approvedGrantId = approval.grant_id;
  if (typeof accessToken !== "string" || typeof approvedGrantId !== "string") {
    return null;
  }
  const detail = (Array.isArray(tokenResponse.authorization_details) ? tokenResponse.authorization_details : [])
    .map(object)
    .find(({ type }) => type === DATA_ACCESS_TYPE);
  const rawGrant = object(detail?.grant);
  const stream = (Array.isArray(rawGrant.streams) ? rawGrant.streams : []).map(object).find(({ name }) => name === request.stream);
  const handles = strings(stream?.instance_ids);
  if (rawGrant.grant_id !== approvedGrantId || handles.length !== request.instanceIds.length) {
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
    if (binding.stream === request.stream && typeof binding.instance_id === "string" && typeof binding.rs_instance === "string") {
      stored.set(binding.instance_id, binding.rs_instance);
    }
  }
  // Each connection of the request must be named by exactly one listed handle. Nothing is mapped by position.
  const handleOf = new Map<string, string>();
  for (const handle of handles) {
    const connection = stored.get(handle);
    if (connection === undefined || !request.instanceIds.includes(connection) || handleOf.has(connection)) {
      return null;
    }
    handleOf.set(connection, handle);
  }
  return { accessToken, grantId: approvedGrantId, handleOf, rawGrant, tokenResponse };
}

const issued = (granted: Granted): IssuedGrant => ({
  accessToken: granted.accessToken,
  grantId: granted.grantId,
  rawGrant: granted.rawGrant,
  streams: (Array.isArray(granted.rawGrant.streams) ? granted.rawGrant.streams : []).map((entry) => {
    const stream = object(entry);
    return { name: String(stream.name), fields: strings(stream.fields) };
  }),
  tokenResponseBody: granted.tokenResponse,
});

/** A fresh connection of a source and the owner token scoped to it. Null when the product refuses either. */
async function openConnection(config: VanaBlobHttpConfig, source: string, label: string, http: Fetch) {
  const base = config.baseUrl.replace(/\/$/u, "");
  const sourceOwner = await mintOwnerToken(base, config.ownerBootstrapToken, source, http);
  if (!sourceOwner) {
    return null;
  }
  const id = `conn_${crypto.randomUUID()}`;
  const registered = await http(`${base}/pdpp/connections/${id}`, {
    method: "PUT",
    headers: { authorization: `Bearer ${sourceOwner}`, "content-type": "application/json" },
    body: JSON.stringify({ source_id: source, method_id: connectorOf(source), label }),
  });
  return registered.ok ? { id, sourceOwner } : null;
}

/** Ingest rows through the ordinary producer route. True only when the product took every row. */
async function ingestRows(
  config: VanaBlobHttpConfig,
  connection: { readonly id: string; readonly sourceOwner: string },
  source: string,
  stream: string,
  rows: readonly { readonly id: string; readonly data: Json }[],
  http: Fetch
): Promise<boolean> {
  const base = config.baseUrl.replace(/\/$/u, "");
  const response = await http(`${base}/v1/streams/${encodeURIComponent(stream)}/records/ingest?${writeQuery(source)}`, {
    method: "POST",
    headers: { authorization: `Bearer ${connection.sourceOwner}`, "content-type": "application/json" },
    body: JSON.stringify(
      rows.map((row) => ({ instance: connection.id, key: row.id, emitted_at: new Date().toISOString(), data: row.data }))
    ),
  });
  const body = object(await response.json().catch(() => undefined));
  const taken = (typeof body.accepted === "number" ? body.accepted : 0) + (typeof body.unchanged === "number" ? body.unchanged : 0);
  return response.ok && Array.isArray(body.rejected) && body.rejected.length === 0 && taken === rows.length;
}

// --- fieldRefusalFixture ---------------------------------------------------------------------------------------

export function vanaFieldRefusalFixture(config: VanaBlobHttpConfig, http: Fetch = fetch) {
  const base = config.baseUrl.replace(/\/$/u, "");
  return async (): Promise<FieldRefusalFixture | null> => {
    const connection = await openConnection(config, VANA_BLOBHTTP_SOURCE_ID, "Field-refusal fixture", http);
    const recordId = `refusal-${crypto.randomUUID()}`;
    const data: Json = {
      id: recordId,
      [GRANTED_FIELD]: "refusal-granted-value",
      [DENIED_FIELDS[0]]: "refusal-denied-alpha-value",
      [DENIED_FIELDS[1]]: "refusal-denied-beta-value",
    };
    if (!(connection && (await ingestRows(config, connection, VANA_BLOBHTTP_SOURCE_ID, VANA_FIELD_REFUSAL_STREAM, [{ id: recordId, data }], http)))) {
      return null;
    }
    const granted = await issueGrant(
      config,
      connection.sourceOwner,
      {
        fields: ["id", GRANTED_FIELD],
        instanceIds: [connection.id],
        source: VANA_BLOBHTTP_SOURCE_ID,
        stream: VANA_FIELD_REFUSAL_STREAM,
      },
      http
    );
    const grantedStream = (Array.isArray(granted?.rawGrant.streams) ? granted.rawGrant.streams : [])
      .map(object)
      .find(({ name }) => name === VANA_FIELD_REFUSAL_STREAM);
    if (!(granted && grantedStream)) {
      return null;
    }
    let version = 0;
    /** Publish the declaration through the operator route, then read the field names the AS holds for it from owner review. */
    const stageSchema = async (present: boolean): Promise<readonly string[] | null> => {
      if (!config.operatorToken) {
        return null;
      }
      version += 1;
      const label = `blobhttp-stage-${crypto.randomUUID()}-${version}`;
      const published = await http(`${base}/pdpp/declarations`, {
        method: "POST",
        headers: { authorization: `Bearer ${config.operatorToken}`, "content-type": "application/json" },
        body: JSON.stringify(refusalDeclaration(label, present)),
      });
      if (published.status !== 200) {
        return null;
      }
      const owner = await mintOwnerToken(base, config.ownerBootstrapToken, VANA_BLOBHTTP_SOURCE_ID, http);
      if (!owner) {
        return null;
      }
      // Open a session and read its review; nothing is approved. The review resolves fields from the retained snapshot.
      refuseKitOwnerSession("an owner review read for the fields a declaration resolves");
      const opened = await http(`${base}/pdpp/v1/authorize`, {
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
              source: { id: VANA_BLOBHTTP_SOURCE_ID },
              purpose_code: config.purposeCode,
              access_mode: "continuous",
              streams: [{ name: VANA_FIELD_REFUSAL_STREAM }],
            },
          ],
        }),
      });
      const session = object(await opened.json().catch(() => undefined)).session_id;
      if (opened.status !== 201 || typeof session !== "string") {
        return null;
      }
      const reviewed = await http(`${base}/pdpp/v1/authorize/${encodeURIComponent(session)}/review`, {
        headers: { authorization: `Bearer ${owner}` },
      });
      const review = object(object(object(await reviewed.json().catch(() => undefined)).review).data);
      if (review.source_declaration_version !== label || !Array.isArray(review.streams)) {
        return null;
      }
      const stream = review.streams.map(object).find(({ name }) => name === VANA_FIELD_REFUSAL_STREAM);
      return stream && Array.isArray(stream.fields) ? strings(stream.fields) : null;
    };
    /**
     * Publish the declaration without the fixture stream (or the full one again) through the operator route, and read
     * back the stream names the product says it now retains for the source (the route's own answer).
     */
    const withdrawStream = async (withdrawn: boolean): Promise<readonly string[] | null> => {
      if (!config.operatorToken) {
        return null;
      }
      version += 1;
      const label = `blobhttp-${withdrawn ? "withdraw" : "restore"}-${crypto.randomUUID()}-${version}`;
      const published = await http(`${base}/pdpp/declarations`, {
        method: "POST",
        headers: { authorization: `Bearer ${config.operatorToken}`, "content-type": "application/json" },
        body: JSON.stringify(refusalDeclaration(label, true, withdrawn)),
      });
      const body = object(await published.json().catch(() => undefined));
      return published.status === 200 && body.version === label && Array.isArray(body.streams) ? strings(body.streams) : null;
    };
    return {
      deniedFields: [DENIED_FIELDS[0], DENIED_FIELDS[1]],
      frozenFields: strings(grantedStream.fields),
      grant: issued(granted),
      grantedField: GRANTED_FIELD,
      // The fixture stream lives in the blobhttp source; the default owner token covers another source.
      ownerToken: () => mintOwnerToken(base, config.ownerBootstrapToken, VANA_BLOBHTTP_SOURCE_ID, http),
      recordId,
      stageSchema,
      stream: VANA_FIELD_REFUSAL_STREAM,
      withdrawStream,
    };
  };
}

// --- blobFixture additions ---------------------------------------------------------------------------------------

/**
 * Add the two excluded-reference blobs the launcher seeded to the configured blob fixture. Each is supplied only when
 * the launcher exported its id; the grants read `media_pairs` records, one of which references the same in-grant blob
 * the base fixture fetches.
 */
export function withExcludedBlobs(
  blobFixture: () => Promise<BlobFixture | null>,
  env: NodeJS.ProcessEnv = process.env
): () => Promise<BlobFixture | null> {
  return async () => {
    const fixture = await blobFixture();
    if (!fixture) {
      return fixture;
    }
    const granted = { name: VANA_BLOB_PAIR_STREAM, fields: ["id", "blob_ref", "source_updated_at"] };
    const windowBlob = env[VANA_WINDOW_OUTSIDE_BLOB_ENV];
    // The projection case's excluded blob is the window-outside blob, whose only reference is `media_pairs.blob_ref`
    // on `pair_old`. The product's blob reverse index reads only the field named `blob_ref` (extractBlobId,
    // packages/server/src/storage/pdpp-records-sqlite-store.ts), so a blob referenced through any other field can never
    // be served and cannot serve as the control. The narrowed grant therefore holds the media stream (the in-grant
    // blob, through `blob_ref`) and only the other `media_pairs` fields, omitting `blob_ref` there.
    const projectionRequest: GrantRequest = {
      streams: [
        ...fixture.grantRequest.streams,
        { name: VANA_BLOB_PAIR_STREAM, fields: ["id", "source_updated_at"] },
      ],
    };
    const windowRequest: GrantRequest = {
      streams: [granted],
      timeConstraint: { field: "source_updated_at", from: BLOB_WINDOW_FROM },
    };
    return {
      ...fixture,
      ...(windowBlob ? { projectionExcluded: { blobId: windowBlob, grantRequest: projectionRequest } } : {}),
      ...(windowBlob ? { windowExcluded: { blobId: windowBlob, grantRequest: windowRequest } } : {}),
    };
  };
}

// --- operatorHttpFixture additions ---------------------------------------------------------------------------------

/** An ordinary client list read, with the response's headers and trailer section as the wire delivered them. */
function captureList(
  base: string,
  stream: string,
  token: string,
  grantId: string,
  query: Readonly<Record<string, string>>,
  version?: string
): Promise<OperatorRead | null> {
  const url = new URL(`${base}/v1/streams/${encodeURIComponent(stream)}/records`);
  for (const [name, value] of Object.entries(query)) {
    url.searchParams.set(name, value);
  }
  const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...(version ? { "pdpp-version": version } : {}) };
  return new Promise((resolve) => {
    const req = httpRequest(url, { method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("error", () => resolve(null));
      res.on("end", () => {
        const pairs = (raw: readonly string[]): [string, string][] => {
          const out: [string, string][] = [];
          for (let at = 0; at + 1 < raw.length; at += 2) {
            out.push([raw[at] as string, raw[at + 1] as string]);
          }
          return out;
        };
        let body: unknown;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          body = undefined;
        }
        resolve({
          clientRecordScope: { grantId, stream },
          query,
          ...(version ? { requestedVersion: version } : {}),
          request: {
            method: "GET",
            url: `${base}/v1/streams/${encodeURIComponent(stream)}/records`,
            headerNames: Object.keys(headers),
          },
          response: { body, headers: pairs(res.rawHeaders), status: res.statusCode ?? 0, trailers: pairs(res.rawTrailers) },
        });
      });
    });
    req.on("error", () => resolve(null));
    req.end();
  });
}

async function projectionFixture(config: VanaBlobHttpConfig, http: Fetch): Promise<OperatorHttpFixture["projection"] | undefined> {
  const base = config.baseUrl.replace(/\/$/u, "");
  const connection = await openConnection(config, VANA_SEED_SOURCE_ID, "Projection fixture", http);
  const id = "projection-1";
  const data: Json = { id, label: "Projection label", note: "projection-note-value", event_at: "2026-02-03T04:05:06Z" };
  if (!(connection && (await ingestRows(config, connection, VANA_SEED_SOURCE_ID, VANA_SEED_STREAM, [{ id, data }], http)))) {
    return undefined;
  }
  const granted = await issueGrant(
    config,
    connection.sourceOwner,
    { fields: ["id", "note"], instanceIds: [connection.id], source: VANA_SEED_SOURCE_ID, stream: VANA_SEED_STREAM },
    http
  );
  const handle = granted?.handleOf.get(connection.id);
  if (!(granted && handle)) {
    return undefined;
  }
  const implicit = await captureList(base, VANA_SEED_STREAM, granted.accessToken, granted.grantId, { limit: "10" });
  const explicit = await captureList(base, VANA_SEED_STREAM, granted.accessToken, granted.grantId, { limit: "10" }, CORE_VERSION);
  if (!(implicit && explicit)) {
    return undefined;
  }
  // The expected row is what the seed wrote, narrowed to the fields the owner approved, in the client's own handle.
  const rows = [{ object: "record", id, instance_id: handle, stream: VANA_SEED_STREAM, data: { id, note: data.note } }];
  return { explicit, implicit, rows };
}

/** An identifier no Core 0.1 deployment is required to serve; the Personal Server serves exactly `0.1`. */
const UNSERVED_VERSION = "0.2";

/**
 * `oneContract`: two seeded rows under one client grant, read as pages of one (the first page's cursor continued under
 * explicit 0.1 and under the unserved identifier) and as the whole list under 0.1 and under the unserved identifier.
 */
async function oneContractFixture(config: VanaBlobHttpConfig, http: Fetch): Promise<OperatorHttpFixture["oneContract"] | undefined> {
  const base = config.baseUrl.replace(/\/$/u, "");
  const connection = await openConnection(config, VANA_SEED_SOURCE_ID, "One-contract fixture", http);
  const seeded = ["contract-1", "contract-2"].map((id) => ({ id, data: { id, note: `${id}-note` } as Json }));
  if (!(connection && (await ingestRows(config, connection, VANA_SEED_SOURCE_ID, VANA_SEED_STREAM, seeded, http)))) {
    return undefined;
  }
  const granted = await issueGrant(
    config,
    connection.sourceOwner,
    { fields: ["id", "note"], instanceIds: [connection.id], source: VANA_SEED_SOURCE_ID, stream: VANA_SEED_STREAM },
    http
  );
  const handle = granted?.handleOf.get(connection.id);
  if (!(granted && handle)) {
    return undefined;
  }
  const read = (query: Readonly<Record<string, string>>, version: string) =>
    captureList(base, VANA_SEED_STREAM, granted.accessToken, granted.grantId, query, version);
  const first = await read({ limit: "1" }, CORE_VERSION);
  const body = first?.response.body as { next_cursor?: unknown } | null | undefined;
  const cursor = typeof body?.next_cursor === "string" ? body.next_cursor : undefined;
  if (!(first && cursor)) {
    return undefined;
  }
  const next = { limit: "1", cursor };
  const [original, unserved, list, unservedList] = await Promise.all([
    read(next, CORE_VERSION),
    read(next, UNSERVED_VERSION),
    read({ limit: "10" }, CORE_VERSION),
    read({ limit: "10" }, UNSERVED_VERSION),
  ]);
  if (!(original && unserved && list && unservedList)) {
    return undefined;
  }
  // The expected rows are what the seed wrote, narrowed to the approved fields, in the client's own handle, in the
  // default descending key order of a client list (Core 2220, 2245).
  const rows = [...seeded].reverse().map(({ id, data }) => ({
    object: "record",
    id,
    instance_id: handle,
    stream: VANA_SEED_STREAM,
    data: { id, note: (data as { note: string }).note },
  }));
  return { first, list, original, rows, unserved, unservedList };
}

async function timeWindowFixture(config: VanaBlobHttpConfig, http: Fetch): Promise<OperatorHttpFixture["recordListTimeWindow"] | undefined> {
  const base = config.baseUrl.replace(/\/$/u, "");
  const connection = await openConnection(config, VANA_SEED_SOURCE_ID, "Time-window fixture", http);
  const seeded = {
    before: { id: "window-before", time: WINDOW.before },
    atSince: { id: "window-at-since", time: WINDOW.atSince },
    inside: { id: "window-inside", time: WINDOW.inside },
    atUntil: { id: "window-at-until", time: WINDOW.atUntil },
  } as const;
  const rows = Object.values(seeded).map(({ id, time }) => ({ id, data: { id, event_at: time } }));
  if (!(connection && (await ingestRows(config, connection, VANA_SEED_SOURCE_ID, VANA_SEED_STREAM, rows, http)))) {
    return undefined;
  }
  const terms = { fields: ["id", "event_at"], instanceIds: [connection.id], source: VANA_SEED_SOURCE_ID, stream: VANA_SEED_STREAM };
  const unboundedGrant = await issueGrant(config, connection.sourceOwner, terms, http);
  const boundedGrant = await issueGrant(
    config,
    connection.sourceOwner,
    { ...terms, timeRange: { since: WINDOW.since, until: WINDOW.until } },
    http
  );
  if (!(unboundedGrant && boundedGrant)) {
    return undefined;
  }
  const query = { limit: "10" };
  const unbounded = await captureList(base, VANA_SEED_STREAM, unboundedGrant.accessToken, unboundedGrant.grantId, query);
  const bounded = await captureList(base, VANA_SEED_STREAM, boundedGrant.accessToken, boundedGrant.grantId, query);
  if (!(unbounded && bounded)) {
    return undefined;
  }
  return {
    bounded: { grant: boundedGrant.rawGrant, read: bounded },
    field: "event_at",
    seededRecords: seeded,
    unbounded: { grant: unboundedGrant.rawGrant, read: unbounded },
  };
}

/**
 * Add `projection` and `recordListTimeWindow` to the HTTP fixture. The captures are made once, on first use, so a
 * run seeds each at most once; a step the product refuses leaves the member out.
 */
export function withProjectionCaptures(
  httpFixture: () => Promise<OperatorHttpFixture | null>,
  config: VanaBlobHttpConfig,
  http: Fetch = fetch
): () => Promise<OperatorHttpFixture | null> {
  let extras: Promise<Pick<OperatorHttpFixture, "oneContract" | "projection" | "recordListTimeWindow">> | undefined;
  const capture = async () => {
    const [projection, recordListTimeWindow, oneContract] = await Promise.all([
      projectionFixture(config, http).catch(() => undefined),
      timeWindowFixture(config, http).catch(() => undefined),
      oneContractFixture(config, http).catch(() => undefined),
    ]);
    return {
      ...(oneContract ? { oneContract } : {}),
      ...(projection ? { projection } : {}),
      ...(recordListTimeWindow ? { recordListTimeWindow } : {}),
    };
  };
  return async () => {
    const fixture = await httpFixture();
    if (!fixture) {
      return fixture;
    }
    extras ??= capture();
    return { ...fixture, ...(await extras) };
  };
}

// --- recordOperatorFixture.issueTimeBoundGrant ---------------------------------------------------------------------

/** Give the mutable-state disposable instance an `issueTimeBoundGrant` that issues a windowed client grant over it. */
export function withTimeBoundGrant(
  open: (semantics: "append_only" | "mutable_state") => Promise<RecordOperatorFixture | null>,
  config: VanaBlobHttpConfig,
  http: Fetch = fetch
): (semantics: "append_only" | "mutable_state") => Promise<RecordOperatorFixture | null> {
  return async (semantics) => {
    const fixture = await open(semantics);
    if (!fixture || semantics !== "mutable_state") {
      return fixture;
    }
    const issueTimeBoundGrant: NonNullable<RecordOperatorFixture["issueTimeBoundGrant"]> = async (request) => {
      const [stream] = request.streams;
      if (!(request.streams.length === 1 && stream?.name === fixture.stream && request.timeConstraint)) {
        return null;
      }
      const owner = await mintOwnerToken(config.baseUrl.replace(/\/$/u, ""), config.ownerBootstrapToken, VANA_OPERATOR_SOURCE_ID, http);
      if (!owner) {
        return null;
      }
      const { from, to } = request.timeConstraint;
      const granted = await issueGrant(
        config,
        owner,
        {
          fields: stream.fields,
          instanceIds: [fixture.instanceId],
          source: VANA_OPERATOR_SOURCE_ID,
          stream: stream.name,
          timeRange: { since: from, until: to },
        },
        http
      );
      const clientInstanceId = granted?.handleOf.get(fixture.instanceId);
      return granted && clientInstanceId ? { ...issued(granted), clientInstanceId } : null;
    };
    return { ...fixture, issueTimeBoundGrant };
  };
}
