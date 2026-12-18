// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The passive operator records (`passiveOperatorEvidence`), made by the suite from a kit's parameters.
//
// A case that judges one of these sections used to read records a product's own adapter had made. Here the suite sends
// the ordinary requests itself and keeps each request and the answer the product gave: a refusal is a record, and the
// suite judges it. The kit supplies no answer. What the kit supplies is what it already declares for the seed: the
// routes `instanceRegister`, `ownerTokenMint` and `ingest`, the owner's credential, and (optionally) `passive`.
//
// What each section is made of:
//   - detailExpansion.client: one client-token detail read, and the same read with one `expand[]` added.
//   - syncExpansion: one changes_since list per credential kind, and the same list with `expand[]` and `expand_limit[...]`.
//   - ownerDelete: a fresh disposable record in a fresh instance, the owner credential minted for that instance, and
//     one owner DELETE.
//   - withheldRecord: owner sync sessions over a fresh two-record stream, with the owner DELETE (and for `reinserted`
//     the owner ingest) made between the pages of one session. Times come from this process's clock, strictly
//     increasing, so the order of requests is what the records say it was.
//
// A section whose arrangement the product refused (a registration, a mint, a write) is left out and the cases that need
// it keep their Not run reason. Not supplied: `ownerViewSync`, which needs the product's own view-resolution revisions.
//
// The requests run once, on the first case that asks, outside every case log; `read(section)` then hands the case that
// reads a section the exchanges of that capture, the refusal or DELETE it rests on marked as deciding.

import { createHash, randomUUID } from "node:crypto";
import type { PassiveOperatorEvidence } from "../adapter.ts";
import type { GrantIntegrityEvidence } from "../grant-integrity-audit.ts";
import type { StoredFaultVerb } from "../journey/api-approval-members.ts";
import type { IntrospectionAnswer } from "../seed/token-introspect.ts";
import { outsideCaseLog, recordProductExchange } from "../case-exchanges.ts";
import type { DetailExpansionTranscript, RecordedDetailExpansionExchange } from "../detail-expansion-transcript.ts";
import { CORE_HTTP_VERSION, request } from "../http.ts";
import { baseValues, type KitRun, ownerReadScopeOf, routeContext } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import type { OwnerDeleteTranscript } from "../owner-delete-transcript.ts";
import type { FixtureRecordWrite } from "../record-operator-fixture.ts";
import { LEGACY_STREAMS } from "../seed/legacy-extras.ts";
import { sourceCredential } from "../seed/source-connection.ts";
import type { LegacyFixtures } from "../seed/legacy-fixtures.ts";
import type { RecordedListExchange, SyncExpansionTranscript } from "../sync-expansion-transcript.ts";
import type { WithheldRecordCapture } from "../withheld-record-evidence.ts";

type Json = Record<string, unknown>;
type Page = NonNullable<WithheldRecordCapture["baseline"]>[number];
type Row = NonNullable<Page["rows"]>[number];
type KeptSection = "grantIntegrity" | "ownerDelete" | "syncExpansion" | "withheldRecord:deleted" | "withheldRecord:reinserted";

/** A relation name no stream declares; the refusal under test comes before any relation lookup. */
const RELATION = "related";
const DEFAULT_QUERY_BASE = "/v1";
const OWNER_ALIAS = "owner-instance-token";
/** The stream the disposable instances are written to: the seed's own, empty at seed time, holding `id` and `event_at`. */
const DISPOSABLE_STREAM = LEGACY_STREAMS.instants;
const DELETE_ID = "passive-delete-1";

export interface PassiveCaptureParts {
  /** The record fixtures the suite's seed supports; undefined when the seed could not be made. */
  readonly legacy: () => Promise<LegacyFixtures | undefined>;
  readonly run: KitRun;
  readonly session: () => Promise<RouteContext["session"]>;
  /** The source the suite seeded. */
  readonly sourceId: () => Promise<string>;
  /** The product's Core query base path, where discovery gave one. Absent: the suite reads it from the resource metadata. */
  readonly queryBase?: () => string | undefined;
  /** The run's launcher `fault` verb (contract 6.4), when the run offers it. The grant-integrity trial needs it. */
  readonly storedFault?: () => Promise<StoredFaultVerb | undefined>;
  /** The product's own introspection of a token, from the kit's `introspect` route. The grant-integrity trial needs it. */
  readonly introspect?: () => ((token: string) => Promise<IntrospectionAnswer>) | undefined;
}

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

function canonical(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value as Json)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};

const parse = (text: string): Json => {
  try {
    return object(JSON.parse(text));
  } catch {
    return {};
  }
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const accepted = (status: number) => status >= 200 && status < 300;

interface Answer {
  readonly body: string;
  readonly receivedAt: number;
  readonly sentAt: number;
  readonly status: number;
  readonly version: string | undefined;
}

/** A disposable owner-readable instance the suite registered, and the credential it minted for it. */
interface Disposable {
  readonly instanceId: string;
  readonly ownerToken: string;
  readonly stream: string;
  readonly write: (record: FixtureRecordWrite) => Promise<"accepted" | "rejected">;
}

/** The members the passive records need, for one kit: `read` is the adapter's `passiveOperatorEvidence`. */
export function kitPassiveEvidence(parts: PassiveCaptureParts) {
  const { run } = parts;
  const prefix = run.parameters.passive?.instanceIdPrefix ?? "";
  const rs = (run.bases.rs ?? run.bases.as ?? "").replace(/\/$/u, "");
  const failures: string[] = [];
  let last = 0;

  /** One clock for the whole capture. Each reading is later than the one before. */
  const stamp = async (): Promise<number> => {
    let now = Date.now();
    while (now <= last) {
      // biome-ignore lint/performance/noAwaitInLoops: waits one millisecond at a time for a later reading
      await sleep(1);
      now = Date.now();
    }
    last = now;
    return now;
  };

  interface KeptCall {
    readonly decides: boolean;
    readonly exchange: Parameters<typeof recordProductExchange>[0];
  }
  const keptCalls: Record<KeptSection, KeptCall[]> = {
    grantIntegrity: [],
    ownerDelete: [],
    syncExpansion: [],
    "withheldRecord:deleted": [],
    "withheldRecord:reinserted": [],
  };
  interface Keep {
    /** The verdict rests on this exchange (the refusal or the DELETE), not on the setup reads beside it. */
    readonly decides?: boolean;
    readonly section: KeptSection;
  }

  let queryBase: string | undefined;
  /** The query base as the product advertises it (Core section 8), else the reference default. */
  const queryBaseOf = async (): Promise<string> => {
    if (queryBase) return queryBase;
    let path = parts.queryBase?.();
    if (!path) {
      const metadata = await request(rs, "/.well-known/oauth-protected-resource");
      const advertised = object(metadata.json).pdpp_core_query_base;
      path = typeof advertised === "string" && advertised.startsWith("/") ? advertised : DEFAULT_QUERY_BASE;
    }
    queryBase = new URL(path, `${rs}/`).href.replace(/\/$/u, "");
    return queryBase;
  };

  /** One request with the Core version header, and what came back. */
  const call = async (method: string, url: string, token: string, keep?: Keep): Promise<Answer> => {
    const sentAt = await stamp();
    const headers = { "PDPP-Version": CORE_HTTP_VERSION };
    const reply = await request(url, "", { method, token, headers });
    const receivedAt = await stamp();
    if (keep) {
      keptCalls[keep.section].push({
        decides: keep.decides === true,
        exchange: {
          method,
          url,
          requestHeaderNames: ["authorization", "PDPP-Version"],
          requestHeaders: { authorization: `Bearer ${token}`, ...headers },
          status: reply.status,
          headers: reply.headers,
          body: reply.text,
        },
      });
    }
    return { body: reply.text, receivedAt, sentAt, status: reply.status, version: reply.headers.get("pdpp-version") ?? undefined };
  };

  const streamUrl = async (stream: string, suffix: string, query: URLSearchParams): Promise<string> =>
    `${await queryBaseOf()}/streams/${encodeURIComponent(stream)}${suffix}${query.size > 0 ? `?${query}` : ""}`;

  /** The exchange as the suite's transcript shapes hold it. The alias stands in for the credential. */
  const exchange = (
    kind: "client" | "owner",
    alias: string,
    url: string,
    answer: Answer
  ): RecordedListExchange & RecordedDetailExpansionExchange => ({
    request: { credentialAlias: alias, credentialKind: kind, method: "GET", url, version: CORE_HTTP_VERSION },
    response: { body: answer.body, status: answer.status, version: answer.version ?? "" },
  });

  // ---------------------------------------------------------------- the disposable instance

  /**
   * Register a fresh instance of the seeded source, mint the owner credential for it and write through `ingest`.
   * Null where the kit declares no way to do that, or the product refused a step (said in `failures`).
   */
  const openDisposable = async (name: string): Promise<Disposable | null> => {
    const { routes = {}, sourceAliases = {} } = run.parameters;
    const { ingest, instanceRegister, ownerTokenMint } = routes;
    if (!(ingest && instanceRegister && ownerTokenMint)) {
      failures.push(`${name}: the kit declares no ${[["ingest", ingest], ["instanceRegister", instanceRegister], ["ownerTokenMint", ownerTokenMint]].filter(([, route]) => !route).map(([route]) => route).join(" or ")} route`);
      return null;
    }
    const session = await parts.session();
    const context = routeContext(run, session);
    const source = await parts.sourceId();
    const sourceAlias = sourceAliases[source] ?? source;
    const instanceId = `${prefix}${randomUUID()}`;
    const values = { ...baseValues(run), source, sourceAlias, instanceId, instance: instanceId };
    // The kit's own order of registering and minting (`connectionSetup`): a product whose owner credential names one source
    // registers the connection under the credential minted for it, and the writes go under that credential too.
    const credential = await sourceCredential({ instanceRegister, ownerTokenMint }, values, context, run.parameters.connectionSetup);
    if ("refused" in credential) {
      failures.push(`${name}: the ${credential.refused.step} step answered ${credential.refused.status} for the disposable instance`);
      return null;
    }
    const token = credential.token;
    if (token === "") {
      failures.push(`${name}: the owner token route gave no credential for the instance`);
      return null;
    }
    const { renew: _renew, ...unrenewed } = context;
    const writer: RouteContext = { ...unrenewed, credentials: { ...context.credentials, owner: token } };
    const write = async (record: FixtureRecordWrite): Promise<"accepted" | "rejected"> => {
      const id = typeof record.data.id === "string" ? record.data.id : String(record.key);
      const sent = await callRoute(
        ingest,
        {
          ...values,
          stream: record.stream,
          records: [{ id, key: record.key, emittedAt: record.emitted_at, ...(record.op && { op: record.op }), data: record.data }],
        },
        writer
      );
      return accepted(sent.reply.status) ? "accepted" : "rejected";
    };
    return { instanceId, ownerToken: token, stream: DISPOSABLE_STREAM, write };
  };

  const scopeQuery = (source: string): Readonly<Record<string, string>> => {
    const alias = run.parameters.sourceAliases?.[source] ?? source;
    return ownerReadScopeOf(run, source, alias);
  };

  const datum = (id: string, minute: number): Json => ({
    id,
    event_at: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
  });

  // ---------------------------------------------------------------- detail and sync expansion

  const expansion = async (): Promise<Pick<PassiveOperatorEvidence, "detailExpansion" | "syncExpansion">> => {
    const out: { detailExpansion?: DetailExpansionTranscript; syncExpansion?: SyncExpansionTranscript } = {};
    const legacy = await parts.legacy();
    const client = await legacy?.singleInstanceClientReadFixture?.();
    const owner = await legacy?.singleInstanceOwnerReadFixture?.();
    const expandKey = new URLSearchParams({ "expand[]": RELATION });
    const limitKey = new URLSearchParams({ [`expand_limit[${RELATION}]`]: "1" });
    const withParams = (query: URLSearchParams, extra: URLSearchParams) => {
      const joined = new URLSearchParams(query);
      for (const [key, value] of extra) {
        joined.append(key, value);
      }
      return joined;
    };
    const syncQuery = new URLSearchParams({ changes_since: "beginning" });
    /** The three lists of one credential: plain, with `expand[]`, with `expand_limit[...]`. */
    const lists = async (kind: "client" | "owner", alias: string, stream: string, token: string) => {
      const list = (query: URLSearchParams) => streamUrl(stream, "/records", query);
      const urls = [await list(syncQuery), await list(withParams(syncQuery, expandKey)), await list(withParams(syncQuery, limitKey))] as const;
      const sync = await call("GET", urls[0], token, { section: "syncExpansion" });
      const withExpand = await call("GET", urls[1], token, { decides: true, section: "syncExpansion" });
      const withExpandLimit = await call("GET", urls[2], token, { decides: true, section: "syncExpansion" });
      return {
        sync: exchange(kind, alias, urls[0], sync),
        withExpand: exchange(kind, alias, urls[1], withExpand),
        withExpandLimit: exchange(kind, alias, urls[2], withExpandLimit),
      };
    };

    if (client) {
      const alias = "client-grant-token";
      const token = client.grant.accessToken;
      const detailQuery = new URLSearchParams({ instance_id: client.instanceId });
      const detail = (query: URLSearchParams) => streamUrl(client.stream, `/records/${encodeURIComponent(client.id)}`, query);
      const plainUrl = await detail(detailQuery);
      const expandedUrl = await detail(withParams(detailQuery, expandKey));
      const plain = await call("GET", plainUrl, token);
      const expanded = await call("GET", expandedUrl, token);
      out.detailExpansion = {
        client: { plain: exchange("client", alias, plainUrl, plain), expanded: exchange("client", alias, expandedUrl, expanded) },
      };
      out.syncExpansion = { client: await lists("client", alias, client.stream, token) };
    }
    if (owner) {
      out.syncExpansion = { ...out.syncExpansion, owner: await lists("owner", "owner-instance-token", owner.stream, owner.token) };
    }
    return out;
  };

  // ---------------------------------------------------------------- owner delete

  const ownerDelete = async (): Promise<OwnerDeleteTranscript | undefined> => {
    const fixture = await openDisposable("ownerDelete");
    if (!fixture) return;
    const source = await parts.sourceId();
    const written = await fixture.write({
      stream: fixture.stream,
      key: DELETE_ID,
      emitted_at: new Date(await stamp()).toISOString(),
      data: datum(DELETE_ID, 0),
    });
    const base = await queryBaseOf();
    const queryBasePath = new URL(base).pathname.replace(/\/$/u, "");
    const query = new URLSearchParams({ ...scopeQuery(source), instance_id: fixture.instanceId });
    const recordUrl = await streamUrl(fixture.stream, `/records/${encodeURIComponent(DELETE_ID)}`, query);
    // The pair must be known live before the DELETE, from a read the DELETE does not depend on: this read, with the
    // credential minted for the instance, is also what shows the credential is live and reaches the instance.
    const live = await call("GET", recordUrl, fixture.ownerToken, { section: "ownerDelete" });
    if (written !== "accepted" || live.status !== 200) {
      failures.push(`ownerDelete: the disposable record was ${written} and the live read answered ${live.status}`);
      return;
    }
    const answer = await call("DELETE", recordUrl, fixture.ownerToken, { decides: true, section: "ownerDelete" });
    const error = object(parse(answer.body).error);
    return {
      authorization: {
        ownerAlias: OWNER_ALIAS,
        kind: "owner",
        active: true,
        operation: "delete",
        stream: fixture.stream,
        instanceId: fixture.instanceId,
      },
      disposableRecord: { stream: fixture.stream, id: DELETE_ID, instanceId: fixture.instanceId },
      queryBase: queryBasePath,
      request: {
        ownerAlias: OWNER_ALIAS,
        method: "DELETE",
        origin: new URL(base).origin,
        path: `${queryBasePath}/streams/${encodeURIComponent(fixture.stream)}/records/${encodeURIComponent(DELETE_ID)}`,
        query: { instance_id: fixture.instanceId },
        version: CORE_HTTP_VERSION,
      },
      response: {
        status: answer.status,
        ...(answer.version ? { version: answer.version } : {}),
        ...(typeof error.code === "string" ? { code: error.code } : {}),
        ...(typeof error.type === "string" ? { type: error.type } : {}),
      },
    };
  };

  // ---------------------------------------------------------------- withheld record

  const rowOf = (value: unknown, stream: string): Row => {
    const row = object(value);
    const data = object(row.data);
    const at = (field: string): number | undefined => {
      const parsed = typeof row[field] === "string" ? Date.parse(row[field] as string) : Number.NaN;
      return Number.isFinite(parsed) ? parsed : undefined;
    };
    const deletedAt = at("deleted_at");
    const emittedAt = at("emitted_at");
    return {
      id: String(row.id),
      instanceId: String(row.instance_id),
      stream: typeof row.stream === "string" ? row.stream : stream,
      object: String(row.object),
      ...(row.data !== undefined ? { dataSha256: sha256(canonical(data)) } : {}),
      ...(typeof row.deleted === "boolean" ? { deleted: row.deleted } : {}),
      ...(deletedAt !== undefined ? { deletedAt } : {}),
      ...(emittedAt !== undefined ? { emittedAt } : {}),
      ...(typeof row.removal === "string" ? { removal: row.removal } : {}),
    };
  };

  async function withheld(variant: "deleted" | "reinserted"): Promise<WithheldRecordCapture | undefined> {
    const label = `withheldRecord.${variant}`;
    const fixture = await openDisposable(label);
    if (!fixture) return;
    const source = await parts.sourceId();
    const { stream, ownerToken } = fixture;
    // Two records. Which one the product lists first is read from the baseline session below: the first-listed one is
    // the stable record and the one on the second page is the victim, so the delete lands on a record not yet served.
    const idA = `withheld-a-${variant}`;
    const idB = `withheld-b-${variant}`;
    const dataById: Record<string, Json> = { [idA]: datum(idA, 0), [idB]: datum(idB, 1) };
    const emit = async () => new Date(await stamp()).toISOString();
    const first = await fixture.write({ stream, key: idA, emitted_at: await emit(), data: dataById[idA] as Json });
    const second = await fixture.write({ stream, key: idB, emitted_at: await emit(), data: dataById[idB] as Json });
    if (first !== "accepted" || second !== "accepted") {
      failures.push(`${label}: seed writes were ${first} and ${second}`);
      return;
    }
    const base = await queryBaseOf();
    const queryBasePath = new URL(base).pathname.replace(/\/$/u, "");
    const scope = scopeQuery(source);
    const context = {
      origin: new URL(base).origin,
      path: `${queryBasePath}/streams/${encodeURIComponent(stream)}/records`,
      // What the suite itself arranged: the credential minted for this one instance of this source.
      ownerScopeSha256: sha256(canonical({ instance_ids: [fixture.instanceId], pdpp_token_kind: "owner", source_id: source })),
      querySha256: sha256(canonical({ query: { limit: "1", ...scope }, version: CORE_HTTP_VERSION })),
      source,
      stream,
    };
    const from = await stamp();

    const readPage = async (
      checkpoint: string,
      cursor: string | undefined,
      decides: boolean
    ): Promise<{ page: Page; cursor?: string; token?: string }> => {
      const query = new URLSearchParams({ ...scope, limit: "1", changes_since: checkpoint, ...(cursor ? { cursor } : {}) });
      const answer = await call("GET", await streamUrl(stream, "/records", query), ownerToken, {
        decides,
        section: `withheldRecord:${variant}`,
      });
      const body = parse(answer.body);
      const hasMore = typeof body.has_more === "boolean" ? body.has_more : undefined;
      const nextCursor = typeof body.next_cursor === "string" ? body.next_cursor : undefined;
      const nextToken = typeof body.next_changes_since === "string" ? body.next_changes_since : undefined;
      const rows = answer.status === 200 && Array.isArray(body.data) ? body.data.map((row) => rowOf(row, stream)) : undefined;
      const failure = answer.status !== 200 && typeof body.error === "object" && body.error !== null ? object(body.error) : undefined;
      const errorCode = typeof failure?.code === "string" ? failure.code : undefined;
      return {
        page: {
          context,
          sentAt: answer.sentAt,
          receivedAt: answer.receivedAt,
          checkpointSha256: sha256(checkpoint),
          ...(cursor ? { cursorSha256: sha256(cursor) } : {}),
          status: answer.status,
          ...(failure ? { error: errorCode !== undefined ? { code: errorCode } : {} } : {}),
          ...(hasMore !== undefined ? { hasMore } : {}),
          ...(nextToken ? { nextCheckpointSha256: sha256(nextToken) } : {}),
          ...(nextCursor ? { nextCursorSha256: sha256(nextCursor) } : {}),
          ...(rows ? { rows } : {}),
        },
        ...(nextCursor ? { cursor: nextCursor } : {}),
        ...(nextToken ? { token: nextToken } : {}),
      };
    };
    /** Pages of one session, at most four, between which `between` runs after the first page. */
    const session = async (checkpoint: string, between?: () => Promise<void>, decides = false) => {
      const pages: Page[] = [];
      let cursor: string | undefined;
      let token: string | undefined;
      for (let index = 0; index < 4; index += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: each page's cursor comes from the previous page
        const next = await readPage(checkpoint, cursor, decides);
        pages.push(next.page);
        token = next.token;
        if (next.page.hasMore !== true || !next.cursor) {
          break;
        }
        cursor = next.cursor;
        if (index === 0 && between) {
          // biome-ignore lint/performance/noAwaitInLoops: the change lands between two pages
          await between();
        }
      }
      return { pages, token };
    };
    const statuses = (pages: readonly Page[]) => pages.map((page) => page.status).join(",");

    const baseline = await session("beginning");
    if (!baseline.token) {
      failures.push(`${label}: baseline session gave no next_changes_since (page statuses ${statuses(baseline.pages)})`);
      return;
    }
    const listed = baseline.pages.map((page) => page.rows?.[0]?.id);
    const [stableId, victimId] = listed;
    if (baseline.pages.length !== 2 || !stableId || !victimId || !(stableId in dataById) || !(victimId in dataById)) {
      failures.push(`${label}: the baseline session did not list the two records one per page`);
      return;
    }
    const victimData = dataById[victimId] as Json;
    const unchanged = await session(baseline.token);
    const [unchangedPage] = unchanged.pages;
    const entries: WithheldRecordCapture["mutations"]["entries"][number][] = [];
    const recordUrl = await streamUrl(stream, `/records/${encodeURIComponent(victimId)}`, new URLSearchParams({ ...scope, instance_id: fixture.instanceId }));
    const original = await session("beginning", async () => {
      const deleted = await call("DELETE", recordUrl, ownerToken, { section: `withheldRecord:${variant}` });
      if (deleted.status !== 204) {
        return;
      }
      entries.push({
        id: victimId,
        instanceId: fixture.instanceId,
        stream,
        source,
        operation: "delete",
        committedAt: deleted.receivedAt,
      });
      if (variant === "reinserted") {
        const emittedAt = await stamp();
        const decision = await fixture.write({ stream, key: victimId, emitted_at: new Date(emittedAt).toISOString(), data: victimData });
        if (decision === "accepted") {
          entries.push({
            id: victimId,
            instanceId: fixture.instanceId,
            stream,
            source,
            operation: "upsert",
            committedAt: await stamp(),
            dataSha256: sha256(canonical(victimData)),
            emittedAt,
          });
        }
      }
    });
    // A session that ends in 410 after the delete is an answer, not a failure: keep its pages, leave `next` empty, and
    // let the fresh session from beginning below show the state after it.
    const [, refused] = original.pages;
    const expired = original.pages.length === 2 && refused?.status === 410 && entries.length > 0;
    if (!(unchangedPage && (original.token || expired))) {
      failures.push(
        `${label}: the session read across the delete gave no next_changes_since (page statuses ${statuses(original.pages)}; delete answered ${entries.length > 0 ? "204" : "other than 204"})`
      );
      return;
    }
    const next = original.token ? await session(original.token, undefined, true) : { pages: [] as Page[] };
    const current = await session("beginning");
    const through = await stamp();
    return {
      namespace: "synthetic-disposable",
      origin: "operator-ordinary-requests",
      semantics: "mutable_state",
      seed: {
        context,
        instanceId: fixture.instanceId,
        stableId,
        victimDataSha256: sha256(canonical(victimData)),
        victimId,
      },
      baseline: baseline.pages,
      unchanged: unchangedPage,
      original: original.pages,
      mutations: { from, through, entries },
      next: next.pages,
      current: current.pages,
    };
  }

  // ---------------------------------------------------------------- grant integrity (Core 10.3-1)

  /** `stream:field` labels the introspection answer reports for the grant (its authorization details carry the grant). */
  const reportedScope = (body: unknown): string[] => {
    const details = object(body).authorization_details;
    return (Array.isArray(details) ? details : []).flatMap((detail) => {
      const streams = object(object(detail).grant).streams;
      return (Array.isArray(streams) ? streams : []).flatMap((entry) => {
        const named = object(entry);
        return typeof named.name === "string" && Array.isArray(named.fields)
          ? named.fields.filter((field): field is string => typeof field === "string").map((field) => `${named.name}:${field}`)
          : [];
      });
    });
  };
  /** `stream:field` labels of the data the records answer carried. */
  const disclosedScope = (stream: string, body: string): string[] => {
    const rows = object(parse(body)).data;
    return [...new Set((Array.isArray(rows) ? rows : []).flatMap((row) => Object.keys(object(object(row).data)).map((field) => `${stream}:${field}`)))];
  };
  interface StoredReading {
    readonly scope: string[];
    readonly sha256: string;
  }
  const storedReading = (value: unknown): StoredReading => {
    const read = object(value);
    const scope = Array.isArray(read.scope) ? read.scope.filter((label): label is string => typeof label === "string") : [];
    if (typeof read.sha256 !== "string" || !/^[0-9a-f]{64}$/u.test(read.sha256)) {
      throw new Error("the launcher's fault verb gave no SHA-256 of the stored grant");
    }
    return { scope, sha256: read.sha256 };
  };

  /**
   * The trial: an original grant and an independent wider grant of one stream, issued through the owner's consent; each
   * stored record read (a no-change `grant-read`), each token introspected and used to read; then one stored copy of the
   * original widened with its integrity value left as issued (`grant-widen`), and the same four requests again. What
   * the product decided is what its two routes answered, tied to the record by the digest of the stored document.
   */
  const grantIntegrity = async (): Promise<GrantIntegrityEvidence | undefined> => {
    const fault = await parts.storedFault?.();
    const introspect = parts.introspect?.();
    if (!(fault && introspect)) {
      failures.push(`grantIntegrity: needs the launcher's fault verb and the kit's introspect route (fault ${fault ? "offered" : "not offered"}, introspect ${introspect ? "declared" : "not declared"})`);
      return;
    }
    const trial = await (await parts.legacy())?.grantIntegrityGrants?.();
    if (!trial) {
      failures.push("grantIntegrity: the seed holds no stream for the two grants");
      return;
    }
    const { narrow, wide, stream } = trial;
    const stored = async (change: string, grantId: string, selector?: string) => {
      const done = object(await fault(change, grantId, selector));
      return { before: storedReading(done.before), after: storedReading(done.after) };
    };
    const original = (await stored("grant-read", narrow.grant.grantId)).after;
    const wider = (await stored("grant-read", wide.grant.grantId)).after;
    const asDecisions: NonNullable<GrantIntegrityEvidence["as"]>["decisions"][number][] = [];
    const rsDecisions: NonNullable<GrantIntegrityEvidence["rs"]>["decisions"][number][] = [];
    const observe = async (given: typeof narrow, record: StoredReading): Promise<void> => {
      const at = await stamp();
      const answer = await introspect(given.grant.accessToken);
      const active = object(answer.body).active === true;
      asDecisions.push({
        at,
        outcome: answer.status >= 400 ? "refused" : active ? "active" : "inactive",
        presentedGrantSha256: record.sha256,
        scope: active ? reportedScope(answer.body) : [],
      });
      // The records route's own answer for the grant's token: the grant names its one instance, so the read names none.
      const url = await streamUrl(stream, "/records", new URLSearchParams({ limit: "100" }));
      const readAt = await stamp();
      const read = await call("GET", url, given.grant.accessToken, { decides: true, section: "grantIntegrity" });
      rsDecisions.push({
        at: readAt,
        disclosed: read.status === 200 ? disclosedScope(stream, read.body) : [],
        presentedGrantSha256: record.sha256,
        status: read.status,
      });
    };
    await observe(narrow, original);
    await observe(wide, wider);
    // The one fault: the original's stored document names the wider scope; the integrity value stays as issued.
    const corruptedAt = await stamp();
    const widened = (await stored("grant-widen", narrow.grant.grantId, wide.fields.join(","))).after;
    await observe(narrow, widened);
    await observe(wide, wider);
    const ref = (grantId: string, reading: StoredReading) => ({ grantId, scope: reading.scope, sha256: reading.sha256 });
    return {
      as: { decisions: asDecisions, origin: "authorization-server-answers" },
      fixture: {
        changed: `${stream}: the stored field list widened from ${narrow.fields.join(",")} to ${wide.fields.join(",")}`,
        corruptedAt,
        grants: {
          corrupted: ref(narrow.grant.grantId, widened),
          original: ref(narrow.grant.grantId, original),
          wider: ref(wide.grant.grantId, wider),
        },
      },
      provenance: { fixture: "synthetic-corrupted", origin: "operator-live-trial" },
      rs: { decisions: rsDecisions, origin: "resource-server-answers" },
    };
  };

  // ---------------------------------------------------------------- capture and read

  /** Run one arrangement. A failure leaves its section out, and the section's cases stay Not run. */
  const attempt = async <T>(name: string, run_: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await run_();
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
  };

  let capturing: Promise<PassiveOperatorEvidence> | undefined;
  /** Make the requests once, outside every case log. Never throws: a section that could not be arranged is absent. */
  const capture = (): Promise<PassiveOperatorEvidence> => {
    capturing ??= outsideCaseLog(async () => {
      const expanded = await attempt("expansion", expansion);
      const deleted = await attempt("ownerDelete", ownerDelete);
      const gone = await attempt("withheldRecord.deleted", () => withheld("deleted"));
      const again = await attempt("withheldRecord.reinserted", () => withheld("reinserted"));
      const integrity = await attempt("grantIntegrity", grantIntegrity);
      for (const failure of failures) {
        process.stderr.write(`passive operator records: ${failure}\n`);
      }
      return {
        ...(expanded?.detailExpansion ? { detailExpansion: expanded.detailExpansion } : {}),
        ...(expanded?.syncExpansion ? { syncExpansion: expanded.syncExpansion } : {}),
        ...(deleted ? { ownerDelete: deleted } : {}),
        ...(integrity ? { grantIntegrity: integrity } : {}),
        ...(gone || again ? { withheldRecord: { ...(gone ? { deleted: gone } : {}), ...(again ? { reinserted: again } : {}) } } : {}),
      };
    });
    return capturing;
  };

  /**
   * The records the capture made. A case that names the section it judges also gets that capture's exchanges on its own
   * record, the refusal or DELETE it rests on marked and the setup reads beside it as context.
   */
  const passiveOperatorEvidence = async (section?: keyof PassiveOperatorEvidence, variant?: string): Promise<PassiveOperatorEvidence | null> => {
    const captured = await capture();
    const key = section === "withheldRecord" && variant ? `withheldRecord:${variant}` : section;
    if (key === "grantIntegrity" || key === "ownerDelete" || key === "syncExpansion" || key === "withheldRecord:deleted" || key === "withheldRecord:reinserted") {
      for (const { decides, exchange: kept } of keptCalls[key]) {
        const recorded = recordProductExchange(kept);
        if (decides) {
          recorded?.decides();
        }
      }
    }
    return captured;
  };

  return { passiveOperatorEvidence };
}
