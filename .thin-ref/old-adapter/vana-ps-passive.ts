// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The passive operator records (`passiveOperatorEvidence`): requests the kit makes to the Personal Server's ordinary
// routes during setup, kept as the request and the answer the server gave.
//
// The suite reads these records and sends nothing, so the requests are made once, in `capture()`, before any case
// runs. Every answer is recorded as it came back, whatever it was: a refusal is a record, and the suite judges it. The
// kit never writes an answer. A section whose arrangement the server refused (a record that would not write, a grant
// that would not issue) is left out and the case that needs it stays Not run, naming the section.
//
// What each section is made of:
//   - detailExpansion.client: one client-token detail read, and the same read with one `expand[]` added.
//   - syncExpansion: one changes_since list per credential kind, and the same list with `expand[]` and with
//     `expand_limit[...]` added.
//   - ownerDelete: a fresh disposable record, its owner token as the server introspects it, and one owner DELETE.
//   - withheldRecord: owner sync sessions of a fresh two-record stream, with the owner DELETE (and for `reinserted`
//     the owner ingest) made between the pages of one session. Times are read from this process's clock, strictly
//     increasing, so the order of requests is what the records say it was.
//
// Not supplied: `ownerViewSync`. It needs the server's own view-resolution revisions, request log and checkpoint
// issuance record, and no ordinary route returns them.

import { createHash } from "node:crypto";
import type {
  DetailExpansionTranscript,
  OwnerDeleteTranscript,
  PassiveOperatorEvidence,
  RecordedDetailExpansionExchange,
  RecordedListExchange,
  RecordOperatorFixture,
  SyncExpansionTranscript,
  WithheldRecordCapture,
} from "@pdpp/conformance-suite";
import { recordProductExchange } from "@pdpp/conformance-suite";
import { VANA_OPERATOR_SOURCE_ID } from "./vana-ps-operator.ts";
import { mintOwnerToken } from "./vana-ps-owner.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;
type Page = NonNullable<WithheldRecordCapture["baseline"]>[number];
type Row = NonNullable<Page["rows"]>[number];

const CORE_VERSION = "0.1";
const QUERY_BASE = "/v1";
/** A relation name no stream declares; the refusal under test comes before any relation lookup. */
const RELATION = "related";

/** The record fixtures the seed fixtures already open, taken as they are. */
interface SeedReads {
  singleInstanceClientReadFixture: () => Promise<{
    readonly grant: { readonly accessToken: string };
    readonly id: string;
    readonly instanceId: string;
    readonly stream: string;
  } | null>;
  singleInstanceOwnerReadFixture: () => Promise<{
    readonly id: string;
    readonly instanceId: string;
    readonly stream: string;
    readonly token: string;
  } | null>;
}

export interface VanaPassiveConfig {
  readonly baseUrl: string;
  readonly ownerBootstrapToken: string;
}

interface Answer {
  readonly body: string;
  readonly receivedAt: number;
  readonly sentAt: number;
  readonly status: number;
  readonly version: string | undefined;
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

function parse(text: string): Json {
  try {
    return object(JSON.parse(text));
  } catch {
    return {};
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function vanaPassiveOperatorEvidence(
  config: VanaPassiveConfig,
  seed: SeedReads,
  recordOperatorFixture: (semantics: "append_only" | "mutable_state") => Promise<RecordOperatorFixture | null>,
  http: Fetch = fetch
) {
  const base = config.baseUrl.replace(/\/$/u, "");
  const origin = new URL(base).origin;

  // One clock for the whole capture. Each reading is later than the one before, so "sent before received" and
  // "received before the next was sent" hold in the records only when they held on the wire.
  let last = 0;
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

  // The exchanges of the captures a case judges, kept as they were made. The capture runs before any case, outside
  // every recorder, so `read(section)` hands them to the case that reads that section.
  type KeptSection = "ownerDelete" | "syncExpansion" | "withheldRecord:deleted" | "withheldRecord:reinserted";
  interface KeptCall {
    readonly decides: boolean;
    readonly exchange: Parameters<typeof recordProductExchange>[0];
  }
  const keptCalls: Record<KeptSection, KeptCall[]> = {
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

  /** One request, sent with the Core version header, and what came back. */
  const call = async (
    method: string,
    url: string,
    token: string,
    headers: Record<string, string> = {},
    keep?: Keep
  ): Promise<Answer> => {
    const sentAt = await stamp();
    const requestHeaders = { authorization: `Bearer ${token}`, "PDPP-Version": CORE_VERSION, ...headers };
    const response = await http(url, { method, headers: requestHeaders });
    const body = await response.text();
    const receivedAt = await stamp();
    if (keep) {
      keptCalls[keep.section].push({
        decides: keep.decides === true,
        exchange: {
          method,
          url,
          requestHeaderNames: Object.keys(requestHeaders),
          requestHeaders,
          status: response.status,
          headers: response.headers,
          body,
        },
      });
    }
    return { body, receivedAt, sentAt, status: response.status, version: response.headers.get("pdpp-version") ?? undefined };
  };

  const streamUrl = (stream: string, suffix: string, query: URLSearchParams): string =>
    `${base}${QUERY_BASE}/streams/${encodeURIComponent(stream)}${suffix}${query.size > 0 ? `?${query}` : ""}`;

  /** The exchange as the suite's transcript shapes hold it. The alias stands in for the credential. */
  const exchange = (
    kind: "client" | "owner",
    alias: string,
    url: string,
    answer: Answer
  ): RecordedListExchange & RecordedDetailExpansionExchange => ({
    request: { credentialAlias: alias, credentialKind: kind, method: "GET", url, version: CORE_VERSION },
    response: { body: answer.body, status: answer.status, version: answer.version ?? "" },
  });

  /** The server's own record of an owner token: whether it is live and what it is scoped to. */
  const introspect = async (sourceOwner: string, token: string): Promise<Json> => {
    const response = await http(`${base}/pdpp/v1/introspect`, {
      method: "POST",
      headers: { authorization: `Bearer ${sourceOwner}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
    return object(await response.json().catch(() => undefined));
  };

  // ---------------------------------------------------------------- detail and sync expansion

  const expansion = async (): Promise<Pick<PassiveOperatorEvidence, "detailExpansion" | "syncExpansion">> => {
    const out: { detailExpansion?: DetailExpansionTranscript; syncExpansion?: SyncExpansionTranscript } = {};
    const client = await seed.singleInstanceClientReadFixture();
    const owner = await seed.singleInstanceOwnerReadFixture();
    const expandKey = new URLSearchParams({ "expand[]": RELATION });
    const limitKey = new URLSearchParams({ [`expand_limit[${RELATION}]`]: "1" });
    const withParams = (query: URLSearchParams, extra: URLSearchParams) => {
      const joined = new URLSearchParams(query);
      for (const [key, value] of extra) {
        joined.append(key, value);
      }
      return joined;
    };

    if (client) {
      const alias = "client-grant-token";
      const detailQuery = new URLSearchParams({ instance_id: client.instanceId });
      const detail = (query: URLSearchParams) => streamUrl(client.stream, `/records/${encodeURIComponent(client.id)}`, query);
      const plainUrl = detail(detailQuery);
      const expandedUrl = detail(withParams(detailQuery, expandKey));
      const plain = await call("GET", plainUrl, client.grant.accessToken);
      const expanded = await call("GET", expandedUrl, client.grant.accessToken);
      out.detailExpansion = {
        client: {
          plain: exchange("client", alias, plainUrl, plain),
          expanded: exchange("client", alias, expandedUrl, expanded),
        },
      };
      const syncQuery = new URLSearchParams({ changes_since: "beginning" });
      const list = (query: URLSearchParams) => streamUrl(client.stream, "/records", query);
      const sync = await call("GET", list(syncQuery), client.grant.accessToken, {}, { section: "syncExpansion" });
      const withExpand = await call("GET", list(withParams(syncQuery, expandKey)), client.grant.accessToken, {}, {
        decides: true,
        section: "syncExpansion",
      });
      const withExpandLimit = await call("GET", list(withParams(syncQuery, limitKey)), client.grant.accessToken, {}, {
        decides: true,
        section: "syncExpansion",
      });
      out.syncExpansion = {
        client: {
          sync: exchange("client", alias, list(syncQuery), sync),
          withExpand: exchange("client", alias, list(withParams(syncQuery, expandKey)), withExpand),
          withExpandLimit: exchange("client", alias, list(withParams(syncQuery, limitKey)), withExpandLimit),
        },
      };
    }
    if (owner) {
      const alias = "owner-instance-token";
      const syncQuery = new URLSearchParams({ changes_since: "beginning" });
      const list = (query: URLSearchParams) => streamUrl(owner.stream, "/records", query);
      const sync = await call("GET", list(syncQuery), owner.token, {}, { section: "syncExpansion" });
      const withExpand = await call("GET", list(withParams(syncQuery, expandKey)), owner.token, {}, {
        decides: true,
        section: "syncExpansion",
      });
      const withExpandLimit = await call("GET", list(withParams(syncQuery, limitKey)), owner.token, {}, {
        decides: true,
        section: "syncExpansion",
      });
      out.syncExpansion = {
        ...out.syncExpansion,
        owner: {
          sync: exchange("owner", alias, list(syncQuery), sync),
          withExpand: exchange("owner", alias, list(withParams(syncQuery, expandKey)), withExpand),
          withExpandLimit: exchange("owner", alias, list(withParams(syncQuery, limitKey)), withExpandLimit),
        },
      };
    }
    return out;
  };

  // ---------------------------------------------------------------- owner delete

  const datum = (id: string, minute: number): Json => ({
    id,
    label: `Passive ${id}`,
    event_at: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString(),
  });

  const ownerDelete = async (): Promise<OwnerDeleteTranscript | undefined> => {
    const fixture = await recordOperatorFixture("mutable_state");
    const sourceOwner = await mintOwnerToken(base, config.ownerBootstrapToken, VANA_OPERATOR_SOURCE_ID, http);
    if (!(fixture && sourceOwner)) {
      return;
    }
    const id = "passive-delete-1";
    const written = await fixture.write({
      stream: fixture.stream,
      key: id,
      emitted_at: new Date(await stamp()).toISOString(),
      data: datum(id, 0),
    });
    const recordUrl = (query: URLSearchParams) => streamUrl(fixture.stream, `/records/${encodeURIComponent(id)}`, query);
    const query = new URLSearchParams({ instance_id: fixture.instanceId });
    // The pair must be known live before the DELETE, from a read the DELETE does not depend on.
    const live = await call("GET", recordUrl(query), fixture.ownerToken, {}, { section: "ownerDelete" });
    const token = await introspect(sourceOwner, fixture.ownerToken);
    const instances = Array.isArray(token.instance_ids) ? token.instance_ids : [];
    if (written !== "accepted" || live.status !== 200) {
      return;
    }
    const answer = await call("DELETE", recordUrl(query), fixture.ownerToken, {}, { decides: true, section: "ownerDelete" });
    const error = object(parse(answer.body).error);
    return {
      authorization: {
        ownerAlias: "owner-instance-token",
        kind: "owner",
        active: token.active === true && token.pdpp_token_kind === "owner" && instances.includes(fixture.instanceId),
        operation: "delete",
        stream: fixture.stream,
        instanceId: fixture.instanceId,
      },
      disposableRecord: { stream: fixture.stream, id, instanceId: fixture.instanceId },
      queryBase: QUERY_BASE,
      request: {
        ownerAlias: "owner-instance-token",
        method: "DELETE",
        origin,
        path: `${QUERY_BASE}/streams/${encodeURIComponent(fixture.stream)}/records/${encodeURIComponent(id)}`,
        query: { instance_id: fixture.instanceId },
        version: CORE_VERSION,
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
    const fixture = await recordOperatorFixture("mutable_state");
    const sourceOwner = await mintOwnerToken(base, config.ownerBootstrapToken, VANA_OPERATOR_SOURCE_ID, http);
    if (!(fixture && sourceOwner)) {
      failures.push(`withheldRecord.${variant}: no disposable instance or owner token`);
      return;
    }
    const { stream, ownerToken } = fixture;
    // Two records. Which one the server lists first is read from the baseline session below: the first-listed one is
    // the stable record and the one on the second page is the victim, so the delete lands on a record not yet served.
    const idA = `withheld-a-${variant}`;
    const idB = `withheld-b-${variant}`;
    const dataA = datum(idA, 0);
    const dataB = datum(idB, 1);
    const dataById: Record<string, Json> = { [idA]: dataA, [idB]: dataB };
    const emit = async () => new Date(await stamp()).toISOString();
    const first = await fixture.write({ stream, key: idA, emitted_at: await emit(), data: dataA });
    const second = await fixture.write({ stream, key: idB, emitted_at: await emit(), data: dataB });
    if (first !== "accepted" || second !== "accepted") {
      failures.push(`withheldRecord.${variant}: seed writes were ${first} and ${second}`);
      return;
    }
    const token = await introspect(sourceOwner, ownerToken);
    if (token.active !== true) {
      failures.push(`withheldRecord.${variant}: owner token not active on introspection`);
      return;
    }
    const scope = {
      instance_ids: token.instance_ids,
      pdpp_token_kind: token.pdpp_token_kind,
      source_id: token.source_id,
      subject_id: token.subject_id,
    };
    const listPath = `${QUERY_BASE}/streams/${encodeURIComponent(stream)}/records`;
    const context = {
      origin,
      path: listPath,
      ownerScopeSha256: sha256(canonical(scope)),
      querySha256: sha256(canonical({ query: { limit: "1" }, version: CORE_VERSION })),
      source: VANA_OPERATOR_SOURCE_ID,
      stream,
    };
    const from = await stamp();

    /** The changes_since tokens as sent, so a later session can resume from the exact string. */
    const checkpoints: string[] = [];
    const readPage = async (
      checkpoint: string,
      cursor: string | undefined,
      decides: boolean
    ): Promise<{ page: Page; cursor?: string; token?: string }> => {
      const query = new URLSearchParams({ limit: "1", changes_since: checkpoint, ...(cursor ? { cursor } : {}) });
      const answer = await call("GET", streamUrl(stream, "/records", query), ownerToken, {}, {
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
      if (nextToken) {
        checkpoints.push(nextToken);
      }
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

    /** Page statuses of a session, for the stop reason only (no bodies). */
    const statuses = (pages: readonly Page[]) => pages.map((page) => page.status).join(",");
    const baseline = await session("beginning");
    if (!baseline.token) {
      failures.push(`withheldRecord.${variant}: baseline session gave no next_changes_since (page statuses ${statuses(baseline.pages)})`);
      return;
    }
    const listed = baseline.pages.map((page) => page.rows?.[0]?.id);
    const [stableId, victimId] = listed;
    if (baseline.pages.length !== 2 || !stableId || !victimId || !(stableId in dataById) || !(victimId in dataById)) {
      failures.push(`withheldRecord.${variant}: the baseline session did not list the two records one per page`);
      return;
    }
    const victimData = dataById[victimId] as Json;
    const unchanged = await session(baseline.token);
    const [unchangedPage] = unchanged.pages;
    const entries: WithheldRecordCapture["mutations"]["entries"][number][] = [];
    const recordUrl = streamUrl(stream, `/records/${encodeURIComponent(victimId)}`, new URLSearchParams({ instance_id: fixture.instanceId }));
    const original = await session("beginning", async () => {
      const deleted = await call("DELETE", recordUrl, ownerToken, {}, { section: `withheldRecord:${variant}` });
      if (deleted.status !== 204) {
        return;
      }
      entries.push({
        id: victimId,
        instanceId: fixture.instanceId,
        stream,
        source: VANA_OPERATOR_SOURCE_ID,
        operation: "delete",
        committedAt: deleted.receivedAt,
      });
      if (variant === "reinserted") {
        const emittedAt = await stamp();
        const decision = await fixture.write({
          stream,
          key: victimId,
          emitted_at: new Date(emittedAt).toISOString(),
          data: victimData,
        });
        if (decision === "accepted") {
          entries.push({
            id: victimId,
            instanceId: fixture.instanceId,
            stream,
            source: VANA_OPERATOR_SOURCE_ID,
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
        `withheldRecord.${variant}: the session read across the delete gave no next_changes_since (page statuses ${statuses(original.pages)}; delete answered ${entries.length > 0 ? "204" : "other than 204"})`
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

  // ---------------------------------------------------------------- capture and read

  let captured: PassiveOperatorEvidence | null = null;
  const failures: string[] = [];

  /** Run one arrangement. A failure leaves its section out, and the section's cases stay Not run. */
  const attempt = async <T>(name: string, run: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await run();
    } catch (error) {
      failures.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
  };

  return {
    /** Make the requests once. Never throws: a section that could not be arranged is absent. */
    async capture(): Promise<void> {
      const expanded = await attempt("expansion", expansion);
      const deleted = await attempt("ownerDelete", ownerDelete);
      const gone = await attempt("withheldRecord.deleted", () => withheld("deleted"));
      const again = await attempt("withheldRecord.reinserted", () => withheld("reinserted"));
      captured = {
        ...(expanded?.detailExpansion ? { detailExpansion: expanded.detailExpansion } : {}),
        ...(expanded?.syncExpansion ? { syncExpansion: expanded.syncExpansion } : {}),
        ...(deleted ? { ownerDelete: deleted } : {}),
        ...(gone || again
          ? { withheldRecord: { ...(gone ? { deleted: gone } : {}), ...(again ? { reinserted: again } : {}) } }
          : {}),
      };
      for (const failure of failures) {
        console.error(`passive operator records: ${failure}`);
      }
    },
    /**
     * The records `capture()` made. Sends nothing. A case that names the section it judges also gets that capture's
     * exchanges on its own record, the refusal or DELETE it rests on unmarked and the setup reads beside it as context.
     */
    read: (section?: keyof PassiveOperatorEvidence, variant?: string): Promise<PassiveOperatorEvidence | null> => {
      const key = section === "withheldRecord" && variant ? `withheldRecord:${variant}` : section;
      if (
        key === "ownerDelete" ||
        key === "syncExpansion" ||
        key === "withheldRecord:deleted" ||
        key === "withheldRecord:reinserted"
      ) {
        for (const { decides, exchange } of keptCalls[key]) {
          const kept = recordProductExchange(exchange);
          if (decides) {
            kept?.decides();
          }
        }
      }
      return Promise.resolve(captured);
    },
  };
}
