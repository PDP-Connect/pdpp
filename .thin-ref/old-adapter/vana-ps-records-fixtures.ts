// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two record fixtures built from the seed source's ordinary routes:
//
//   - `resourceReferenceFixture.ownerLookup`: a record whose `ref` field points at a record of another stream of the
//     same source, read by two owner tokens that differ only in whether they reach the target.
//   - `operatorHttpFixture.retainedGrant`: a client grant issued under one declaration revision, the same grant read
//     back after the owner publishes a later revision.
//
// Every row goes in through the owner ingest route, every credential comes from the owner token route or the grant
// journey, and every revision goes through the operator declaration route. Nothing here answers for the product: a
// step the product refuses leaves the fixture out and the cases that need it stay Not run.

import type { OperatorHttpFixture, ResourceReferenceFixture } from "@pdpp/conformance-suite";
import { CORE_HTTP_VERSION } from "@pdpp/conformance-suite";
import {
  VANA_SEED_SOURCE_ID,
  VANA_SEED_STREAM,
  VANA_SEED_TARGET_STREAM,
  vanaSeedDeclaration,
} from "./vana-ps-seed-fixtures.ts";
import type { VanaSeedKit } from "./vana-ps-seed-fixtures.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

/**
 * The referring row is stored first and the filler after it, and the filler's key is the larger one. The product lists a
 * sync read's changes by (instance_id, key) and defaults to descending order (pdpp-record-query.ts:102, memory-store.ts:577),
 * so the filler sorts above the referring row and takes a one-row first page, leaving the referring row on the second.
 */
const REFERRING_ID = "referrer-1";
/** A second visible row of the referring stream, stored after the referring row with the larger key so it takes the first sync page. */
const FILLER_ID = "referrer-2";
const TARGET_ID = "target-1";
/** The target's stored consent-time value: 2026-04-03 in the -05:00 offset, the same instant as 2026-04-04T00:00:00Z. */
export const TARGET_EVENT_AT = "2026-04-03T19:00:00-05:00";

/**
 * Two owner scopes over one stored reference. The first instance holds the target and the referring record; the
 * second holds only a copy of the referring record. An owner token scoped to the first reaches the target, one scoped
 * to the second does not, and both read a referring record whose `ref` field names the target.
 *
 * Owner and client controls use separate handles. Sync is exposed only when the same genuine client grant names
 * the referring and target streams for the witnessed connection. Other client-negative controls remain absent.
 */
export function vanaResourceReferenceFixture(kit: VanaSeedKit): () => Promise<ResourceReferenceFixture | null> {
  return async () => {
    const owner = await kit.sourceOwner();
    const reaching = owner ? await kit.openInstance(owner, "Reference fixture: target in scope") : null;
    const missing = owner ? await kit.openInstance(owner, "Reference fixture: target out of scope") : null;
    if (!(owner && reaching && missing)) {
      return null;
    }
    const ref = { source_id: VANA_SEED_SOURCE_ID, stream: VANA_SEED_TARGET_STREAM, record_id: TARGET_ID };
    const targetRow = { id: TARGET_ID, data: { id: TARGET_ID, label: "Reference target", event_at: TARGET_EVENT_AT } };
    const referring = {
      id: REFERRING_ID,
      data: { id: REFERRING_ID, label: "Referring record", ref },
    };
    const stored =
      (await kit.ingest(owner, reaching.id, [targetRow], VANA_SEED_TARGET_STREAM)) &&
      (await kit.ingest(owner, reaching.id, [referring])) &&
      (await kit.ingest(owner, reaching.id, [{ id: FILLER_ID, data: { id: FILLER_ID, label: "Filler record" } }])) &&
      (await kit.ingest(owner, missing.id, [referring]));
    if (!stored) {
      return null;
    }
    // The ordinary positive control must be able to read the target with the very same grant.
    const client = await kit.issueClient(owner, [reaching], ["id", "ref"], [
      { name: VANA_SEED_TARGET_STREAM, fields: ["id"] },
    ]);
    const handle = client?.handleOf.get(reaching.id);
    if (!(client && handle)) {
      return null;
    }
    const streams = Array.isArray(client.grant.streams) ? client.grant.streams : [];
    const targetGrant = streams.map(object).filter(({ name }) => name === VANA_SEED_TARGET_STREAM);
    const targetHandles = targetGrant.length === 1 ? targetGrant[0]?.instance_ids : undefined;
    // The product's grant translates each stored instance once per client (across its streams).
    // Bind the target to the client handle already witnessed for the fixture connection; never
    // infer a target handle by position or pass an owner-only handle to a client read.
    const witnessedTarget = Array.isArray(targetHandles) &&
      targetHandles.length === 1 && targetHandles[0] === handle;
    return {
      allowed: { grant: kit.issued(client), referringInstanceId: handle },
      ownerLookup: {
        allowed: { accessToken: reaching.scoped, referringInstanceId: reaching.id },
        restricted: { accessToken: missing.scoped, referringInstanceId: missing.id },
        targetInstanceId: reaching.id,
      },
      referring: { stream: VANA_SEED_STREAM, id: REFERRING_ID, field: "ref" },
      restricted: [],
      // Target-only change, both ordinary owner journeys: the owner deletes the target record, then ingests it again
      // through the route the seed used. Nothing else of the referring stream is touched.
      ...(witnessedTarget && {
        sync: {
          deleteTarget: () => kit.remove(reaching.scoped, VANA_SEED_TARGET_STREAM, reaching.id, TARGET_ID),
          restoreTarget: () => kit.ingest(owner, reaching.id, [targetRow], VANA_SEED_TARGET_STREAM),
        },
      }),
      target: {
        sourceId: VANA_SEED_SOURCE_ID,
        stream: VANA_SEED_TARGET_STREAM,
        recordId: TARGET_ID,
        instanceId: witnessedTarget ? handle : reaching.id,
      },
    };
  };
}

/** POST one declaration revision through the operator route. True only when the product answers it with that version. */
async function postDeclaration(
  http: Fetch,
  base: string,
  operatorToken: string | undefined,
  declaration: Json,
  version: string
): Promise<boolean> {
  if (!operatorToken) {
    return false;
  }
  const response = await http(`${base}/pdpp/declarations`, {
    method: "POST",
    headers: { authorization: `Bearer ${operatorToken}`, "content-type": "application/json" },
    body: JSON.stringify(declaration),
    redirect: "error",
  });
  const answer = response.status === 200 ? object(await response.json().catch(() => undefined)) : {};
  return answer.version === version && typeof answer.digest === "string";
}

// --- ownerListSort ---------------------------------------------------------------------------------------------------

const OWNER_SORT_STREAM = "sort_witnesses";
const OWNER_SORT_LIMIT = "6";
/**
 * The six witnesses of the owner-sort case, by key: the connection each is written to (0 or 1), its prior and current
 * cursor values, and no current value for `e` (null) and `f` (absent). These are the values the case's own table
 * expects (packages/conformance-suite/src/harness/operator-http.ts OWNER_LIST_SORT_WITNESSES); the kit writes them.
 */
const OWNER_SORT_WITNESSES = {
  a: { instance: 1, prior_at: "2026-01-05", current_at: "2026-02-02" },
  b: { instance: 0, prior_at: "2026-01-01", current_at: "2026-02-02" },
  c: { instance: 0, prior_at: "2026-01-04", current_at: "2026-02-02" },
  d: { instance: 1, prior_at: "2026-01-06", current_at: "2026-02-01" },
  e: { instance: 0, prior_at: "2026-01-03", current_at: null },
  f: { instance: 1, prior_at: "2026-01-02" },
} as const;

/** The sort stream, declared with `cursor` as its cursor field. The two date fields are both in the schema. */
function ownerSortStream(cursor: "prior_at" | "current_at"): Json {
  return {
    name: OWNER_SORT_STREAM,
    description: "Six synthetic records whose cursor field a later declaration moves from prior_at to current_at.",
    display: { label: OWNER_SORT_STREAM },
    semantics: "mutable_state",
    schema: {
      $schema: "https://json-schema.org/draft/2020-12/schema",
      type: "object",
      properties: {
        id: { type: "string" },
        prior_at: { type: "string", format: "date" },
        current_at: { type: ["string", "null"], format: "date" },
      },
      required: ["id", "prior_at"],
      additionalProperties: false,
    },
    primary_key: ["id"],
    cursor_field: cursor,
    selection: { fields: true, resources: false },
  };
}

/** Witnesses are written with the seed's ordinary ingest route; `current_at` is omitted for `f` and null for `e`. */
function ownerSortRow(id: keyof typeof OWNER_SORT_WITNESSES): { id: string; data: Json } {
  const seed = OWNER_SORT_WITNESSES[id];
  const data: Json = { id, prior_at: seed.prior_at };
  if ("current_at" in seed) {
    data.current_at = seed.current_at;
  }
  return { id, data };
}

export interface OwnerListSortConfig {
  readonly baseUrl: string;
  readonly http?: Fetch;
  /** The operator credential for POST /pdpp/declarations. Without it no revision can be published. */
  readonly operatorToken?: string | undefined;
}

type OwnerListSort = NonNullable<OperatorHttpFixture["ownerListSort"]>;
type OwnerSortRead = OwnerListSort["owner"]["asc"];

/**
 * Two declaration revisions of one new stream, with the witnesses written and a grant issued between them: the first
 * revision declares `prior_at` as the cursor field, the second `current_at`. One client grant per connection is issued under
 * the first revision, so each keeps the prior sort field; the owner's three list captures are made after the second. Every row goes
 * through the owner ingest route and every revision through the operator route. Undefined when any step is refused.
 *
 * The disposable server restarts after each accepted revision (vana-ps-disposable.ts), so the case must run there only.
 * The result is made once per run.
 */
export function vanaOwnerListSortFixture(kit: VanaSeedKit, config: OwnerListSortConfig): () => Promise<OwnerListSort | undefined> {
  const http = config.http ?? fetch;
  const base = config.baseUrl.replace(/\/$/u, "");
  let made: Promise<OwnerListSort | undefined> | undefined;

  const publish = async (cursor: "prior_at" | "current_at"): Promise<string | undefined> => {
    const version = `seed-sort-${cursor}-${crypto.randomUUID()}`;
    const current = vanaSeedDeclaration();
    const streams = [...(current.streams as Json[]), ownerSortStream(cursor)];
    const accepted = await postDeclaration(http, base, config.operatorToken, { ...current, declaration_version: version, streams }, version);
    return accepted ? version : undefined;
  };

  /** One ordinary owner or client list of the sort stream, with the request and response as the wire carried them. */
  const list = async (token: string, order: "asc" | "desc", grantId?: string): Promise<OwnerSortRead | undefined> => {
    const query = { limit: OWNER_SORT_LIMIT, order };
    const url = `${base}/v1/streams/${OWNER_SORT_STREAM}/records`;
    const response = await http(`${url}?${new URLSearchParams(query)}`, {
      headers: { authorization: `Bearer ${token}`, "pdpp-version": CORE_HTTP_VERSION },
    });
    return {
      ...(grantId ? { clientRecordScope: { grantId, stream: OWNER_SORT_STREAM } } : {}),
      query,
      requestedVersion: CORE_HTTP_VERSION,
      request: { method: "GET", url, headerNames: ["authorization", "pdpp-version"] },
      response: {
        body: await response.json().catch(() => undefined),
        headers: [...response.headers],
        status: response.status,
      },
      stream: OWNER_SORT_STREAM,
    };
  };

  const make = async (): Promise<OwnerListSort | undefined> => {
    const priorVersion = await publish("prior_at");
    const owner = priorVersion ? await kit.sourceOwner() : null;
    const opened = owner ? [await kit.openInstance(owner, "Owner sort fixture A"), await kit.openInstance(owner, "Owner sort fixture B")] : [];
    if (!(owner && opened[0] && opened[1])) {
      return undefined;
    }
    // Instances are ordered by their owner handle, as the case expects.
    const pair = opened[0].id < opened[1].id ? [opened[0], opened[1]] : [opened[1], opened[0]];
    for (const index of [0, 1] as const) {
      const rows = (Object.keys(OWNER_SORT_WITNESSES) as (keyof typeof OWNER_SORT_WITNESSES)[])
        .filter((id) => OWNER_SORT_WITNESSES[id].instance === index)
        .map(ownerSortRow);
      if (!(await kit.ingest(owner, pair[index]!.id, rows, OWNER_SORT_STREAM))) {
        return undefined;
      }
    }
    // One grant per connection: the server refuses a stream that lists more than one (`unsupported_instance_fan_in`,
    // approval.ts:515-523), and Core 1184 and 1398 do not oblige it to issue one. Both are issued under the first revision.
    const clients = [];
    for (const instance of pair) {
      // biome-ignore lint/performance/noAwaitInLoops: one grant at a time
      clients.push(await kit.issueClient(owner, [instance], ["id", "prior_at", "current_at"], [], { name: OWNER_SORT_STREAM }));
    }
    const handles = [clients[0]?.handleOf.get(pair[0]!.id), clients[1]?.handleOf.get(pair[1]!.id)];
    if (!(clients[0] && clients[1] && handles[0] && handles[1])) {
      return undefined;
    }
    const currentVersion = await publish("current_at");
    const after = currentVersion ? await kit.sourceOwner() : null;
    if (!after) {
      return undefined;
    }
    const clientReads = [await list(clients[0].accessToken, "asc", clients[0].grantId), await list(clients[1].accessToken, "asc", clients[1].grantId)];
    const ownerAsc = await list(after, "asc");
    const ownerDesc = await list(after, "desc");
    if (!(clientReads[0] && clientReads[1] && ownerAsc && ownerDesc)) {
      return undefined;
    }
    return {
      client: {
        grants: [
          { grant: clients[0].grant, asc: clientReads[0] },
          { grant: clients[1].grant, asc: clientReads[1] },
        ],
      },
      currentDeclaration: {
        sourceId: VANA_SEED_SOURCE_ID,
        version: currentVersion!,
        stream: OWNER_SORT_STREAM,
        cursorField: "current_at",
        primaryKey: ["id"],
      },
      instances: [
        { owner: pair[0]!.id, client: handles[0] },
        { owner: pair[1]!.id, client: handles[1] },
      ],
      owner: {
        scope: { sourceId: VANA_SEED_SOURCE_ID, stream: OWNER_SORT_STREAM, instanceIds: pair.map(({ id }) => id) },
        asc: ownerAsc,
        desc: ownerDesc,
      },
      priorDeclaration: {
        sourceId: VANA_SEED_SOURCE_ID,
        version: priorVersion!,
        stream: OWNER_SORT_STREAM,
        cursorField: "prior_at",
      },
      seededRecords: OWNER_SORT_WITNESSES,
    };
  };

  return () => {
    made ??= make().catch(() => undefined);
    return made;
  };
}

/**
 * Add `ownerListSort` to the HTTP fixture. Use it only on the disposable server: the fixture publishes revisions.
 * The fixture is made when the case asks for it, and the other captures are unchanged.
 */
export function withOwnerListSort(
  httpFixture: () => Promise<OperatorHttpFixture | null>,
  kit: VanaSeedKit,
  config: OwnerListSortConfig
): () => Promise<OperatorHttpFixture | null> {
  const made = vanaOwnerListSortFixture(kit, config);
  return async () => {
    const fixture = await httpFixture();
    if (!fixture) {
      return fixture;
    }
    const ownerListSort = await made();
    return ownerListSort ? { ...fixture, ownerListSort } : fixture;
  };
}

export interface RetainedGrantConfig {
  readonly baseUrl: string;
  readonly http?: Fetch;
  /** The operator credential for POST /pdpp/declarations. Without it no later revision can be published. */
  readonly operatorToken?: string | undefined;
}

type Retained = NonNullable<OperatorHttpFixture["retainedGrant"]>;

/**
 * A grant issued under the seed source's current declaration revision, then read after the owner publishes a later
 * revision of that source. `rows` is what the seed wrote, projected to the grant's two fields. The revision adds one
 * optional field to the seed stream and changes nothing the grant froze. The grant is re-resolved through the
 * server's own introspection of the grant's token, the call the resource server makes. Undefined when any step is
 * refused.
 *
 * The result is made once per run and shared: the later revision is published once.
 */
export function vanaRetainedGrantFixture(kit: VanaSeedKit, config: RetainedGrantConfig): () => Promise<Retained | undefined> {
  const http = config.http ?? fetch;
  const base = config.baseUrl.replace(/\/$/u, "");
  let made: Promise<Retained | undefined> | undefined;

  const publish = async (version: string): Promise<boolean> => {
    const current = vanaSeedDeclaration();
    const streams = (current.streams as Json[]).map((stream) => {
      if (stream.name !== VANA_SEED_STREAM) {
        return stream;
      }
      const schema = object(stream.schema);
      return { ...stream, schema: { ...schema, properties: { ...object(schema.properties), added_later: { type: "string" } } } };
    });
    return postDeclaration(http, base, config.operatorToken, { ...current, declaration_version: version, streams }, version);
  };

  const make = async (): Promise<Retained | undefined> => {
    const owner = await kit.sourceOwner();
    const instance = owner ? await kit.openInstance(owner, "Retained grant fixture") : null;
    const data = { id: "retained-1", label: "Retained grant row", note: "retained-note-value" };
    if (!(owner && instance && (await kit.ingest(owner, instance.id, [{ id: data.id, data }])))) {
      return undefined;
    }
    const client = await kit.issueClient(owner, [instance], ["id", "note"]);
    const handle = client?.handleOf.get(instance.id);
    if (!(client && handle)) {
      return undefined;
    }
    const version = `seed-retained-${crypto.randomUUID()}`;
    if (!(await publish(version))) {
      return undefined;
    }
    const url = `${base}/v1/streams/${VANA_SEED_STREAM}/records`;
    const response = await http(url, {
      headers: { authorization: `Bearer ${client.accessToken}`, "pdpp-version": CORE_HTTP_VERSION },
    });
    const introspected = await http(`${base}/pdpp/v1/introspect`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: client.accessToken }).toString(),
    });
    const details = object(await introspected.json().catch(() => undefined)).authorization_details;
    const resolved = (Array.isArray(details) ? details : []).map(object).find(({ type }) => type === DATA_ACCESS_TYPE);
    if (!resolved?.grant) {
      return undefined;
    }
    return {
      currentDeclarationRevision: version,
      issuedGrant: client.grant,
      read: {
        query: {},
        request: { method: "GET", url: `${base}/v1/streams/${VANA_SEED_STREAM}/records`, headerNames: ["authorization", "pdpp-version"] },
        requestedVersion: CORE_HTTP_VERSION,
        response: {
          body: await response.json().catch(() => undefined),
          headers: [...response.headers],
          status: response.status,
        },
      },
      resolvedGrant: resolved.grant,
      rows: [
        {
          object: "record",
          id: data.id,
          instance_id: handle,
          stream: VANA_SEED_STREAM,
          data: { id: data.id, note: data.note },
        },
      ],
    };
  };

  return () => {
    made ??= make().catch(() => undefined);
    return made;
  };
}
