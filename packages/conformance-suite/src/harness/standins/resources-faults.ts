// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One fault per requirement. Each changes the one observed behavior its case
// asserts and leaves every other exchange as the conforming stand-in served it.

import type { ClientFixtureRecord } from "../client-resources.ts";
import type { ResourceFault, ResourceStreamFixture } from "../families/resources.ts";
import {
  ENCODED_KEY_PROBE,
  RESOURCE_PROBE_HEADER,
  RESOURCE_SCOPE_PROBE_LIMITS as SCOPE_LIMIT,
  SPARSE_LIST_PROBE_LIMIT,
  SYNC_LATE_INSERT_TITLE,
  UNHELD_RECORD_PROBE_ID,
  UNISSUED_TOKEN_PROBE,
} from "../families/resources.ts";
import { compareCodePoints, compareRecordSortValues } from "../record-order.ts";
import type { ResourceNames } from "./resources-data.ts";
import { INTERNAL_SUBJECT_ID } from "./resources-data.ts";
import { FRESHNESS_FAULTS } from "./resources-freshness.ts";
import { INTROSPECTION_FAULTS } from "./resources-introspection.ts";

export interface Exchange {
  readonly body?: Buffer | undefined;
  readonly headers: Readonly<Record<string, string>>;
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  /** Replaces the Authorization bearer when forwarding. */
  readonly token?: string;
}

export interface Reply {
  readonly body: Buffer | undefined;
  readonly headers: Readonly<Record<string, string>>;
  readonly status: number;
}

export interface FaultContext {
  /** An instance the store holds, for a fault that fills in a missing handle. */
  readonly defaultInstance: string;
  readonly exchange: Exchange;
  readonly forward: (change: Partial<Exchange>) => Promise<Reply>;
  readonly frontUrl: string;
  /** The time range a grant froze on a stream, if the grant holds one. */
  readonly grantedRange: (
    token: string,
    stream: string
  ) => { readonly since?: string; readonly until?: string } | undefined;
  /** Whether the presented grant froze a time range on any stream. */
  readonly hasTimeRange: (token: string) => boolean;
  /** Every page cursor and synchronization token this stand-in has issued. */
  readonly issuedTokens: ReadonlySet<string>;
  /** The names the stand-in was built with, so a fault can name the fixture's own records. */
  readonly names: ResourceNames;
  /** Whether the presented bearer is the owner token. */
  readonly owner: boolean;
  readonly peerUrl: string;
  /** What the store holds now. */
  readonly records: () => readonly ClientFixtureRecord[];
  readonly reply: Reply;
  /** The streams the store declares. */
  readonly streams: readonly ResourceStreamFixture[];
  /** The bearer the client presented, if any. */
  readonly token: string | undefined;
  /** A second grant: `scope` reaches every stream, instance and resource; `time` drops only the time ranges. */
  readonly widen: (token: string, drop: "scope" | "time") => Promise<string>;
}

type Fault = (context: FaultContext) => Promise<Reply | undefined> | Reply | undefined;

export function jsonReply(status: number, body: unknown, headers: Readonly<Record<string, string>> = {}): Reply {
  const { "content-length": _length, ...rest } = headers;
  return {
    status,
    headers: { ...rest, "content-type": "application/json", "cache-control": "private, no-store" },
    body: Buffer.from(JSON.stringify(body)),
  };
}

const object = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export const parsed = (reply: Reply): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(reply.body?.toString("utf8") ?? "");
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

const withJson = (reply: Reply, body: unknown): Reply => jsonReply(reply.status, body, reply.headers);

const CHALLENGE = "www-authenticate";
const METADATA_PATH = "/.well-known/oauth-protected-resource";
const INVALID_TOKEN_PARAM = /error="invalid_token",?\s*/u;
const RESOURCE_METADATA_PARAM = /,?\s*resource_metadata="[^"]*"/u;

/** The reply's value for one header, matched without regard to case. */
const headerOf = (reply: Reply, name: string): string | undefined =>
  Object.entries(reply.headers).find(([key]) => key.toLowerCase() === name)?.[1];

/** The reply with one header replaced, or removed when no value is given. */
function withHeader(reply: Reply, name: string, value: string | undefined): Reply {
  const headers = Object.fromEntries(Object.entries(reply.headers).filter(([key]) => key.toLowerCase() !== name));
  return { ...reply, headers: value === undefined ? headers : { ...headers, [name]: value } };
}

const RECORDS_LIST = /^\/v1\/streams\/[^/]+\/records$/u;
const RECORDS_READ = /^\/v1\/streams\/[^/]+\/records(?:\/[^/]+)?$/u;
const STREAM_METADATA = /^\/v1\/streams\/[^/]+$/u;
const BLOB_PATH = /^\/v1\/blobs\//u;
const MESSAGE_PREFIX = /^.*:\s*/u;
const TRAILING_DOT = /\.$/u;
const COMMA_SEPARATOR = /,\s*/u;
/** The unsupported identifiers that are not aliases of 0.1 (Core 8.L2482e). */
const ALIASES = new Set(["0.1.0", "v0.1", "2026-04-06"]);
/** The malformed PDPP-Version values (Core 8.L2442e). */
const MALFORMED = new Set(['"0.1"', "", "0.1, 0.1"]);
const READABLE_CURSOR = /^after-.+-(?<token>[0-9a-f-]{36})$/u;
const isRecordsList = (path: string) => RECORDS_LIST.test(path);
const isRecordsRead = (path: string) => RECORDS_READ.test(path);
const SINGLE_RECORD = /^\/v1\/streams\/[^/]+\/records\/[^/]+$/u;
const STREAM_OF = /^\/v1\/streams\/(?<stream>[^/]+)\/records$/u;
const FILTER = /^filter\[(?<field>[^\]]+)\]/u;
const DECLARED_FIELDS = new Set(["id", "title", "body", "created_at", "blob_ref", "folder", "name", "label"]);

function without(query: URLSearchParams, drop: (name: string) => boolean): URLSearchParams {
  const next = new URLSearchParams();
  for (const [name, value] of query) {
    if (!drop(name)) {
      next.append(name, value);
    }
  }
  return next;
}

/** An alias of 0.1 that the stand-in answers as 0.1 (Core 8.L2482e, 8.L2498c and 8.L2417c). */
const servesAliasAs01: Fault = ({ exchange, forward, reply }) =>
  ALIASES.has(exchange.headers["pdpp-version"] ?? "") && isRecordsList(exchange.path) && reply.status === 400
    ? forward({ headers: { ...exchange.headers, "pdpp-version": "0.1" } })
    : undefined;

// For the staged sync probe, corrupt only its deciding wire exchange; unrelated sync cases keep
// the same fixture behavior. The synthetic row markers are only used inside this in-process stand-in.
function horizonFault(id: ResourceFault): Fault {
  return ({ exchange, names, reply }) => {
    const body = parsed(reply);
    const since = exchange.query.get("changes_since");
    if (
      !(isRecordsList(exchange.path) && since) ||
      since === "beginning" ||
      !Array.isArray(body.data) ||
      reply.status !== 200
    ) {
      return;
    }
    const entries = body.data.map(object);
    const title = (row: Record<string, unknown>) => object(row.data).title;
    if (
      id === "8.L2255a" &&
      exchange.query.has("cursor") &&
      entries.some((row) => title(row) === "Sync horizon before page one")
    ) {
      return withJson(reply, { ...body, data: entries.filter((row) => title(row) !== "Sync horizon before page one") });
    }
    if (!entries.some((row) => title(row) === "Sync horizon newly written record")) {
      return;
    }
    if (id === "omit-insert-from-next-sync" && exchange.query.get("order") === "desc") {
      return withJson(reply, {
        ...body,
        data: entries.filter((row) => title(row) !== "Sync horizon newly written record"),
      });
    }
    if (id === "sync-sorts-by-key-before-instance") {
      return withJson(reply, {
        ...body,
        data: entries.sort((a, b) => compareCodePoints(String(b.id), String(a.id))),
      });
    }
    const edited = entries.map((row) => {
      if (id === "8.L2249a" && row.id === names.records.added) {
        return { ...row, data: { ...object(row.data), body: "ungranted synthetic field" } };
      }
      if (id === "8.L2255e" && row.deleted === true) {
        return { ...row, deleted: false };
      }
      if (id === "8.L2255f" && title(row) === "Sync horizon after page one") {
        return { ...row, data: { ...object(row.data), title: "Sync horizon before page one" } };
      }
      return row;
    });
    if (id === "8.L2255d") {
      return withJson(reply, {
        ...body,
        data: edited.filter((row) => title(row) !== "Sync horizon unchanged reinsertion"),
      });
    }
    return withJson(reply, { ...body, data: id === "8.L2245e" ? edited.reverse() : edited });
  };
}

export const FAULTS: Readonly<Record<ResourceFault, Fault>> = {
  "8.L2212a": ({ exchange, forward, owner, reply }) =>
    !owner &&
    exchange.method === "GET" &&
    isRecordsList(exchange.path) &&
    reply.status === 200 &&
    exchange.query.get("fields") === "id" &&
    exchange.query.get("limit") === SPARSE_LIST_PROBE_LIMIT &&
    !exchange.query.has("cursor") &&
    !exchange.query.has("changes_since")
      ? forward({ query: without(exchange.query, (key) => key === "fields") })
      : undefined,

  "8.L2416a": ({ exchange, owner, reply }) => {
    const error = object(parsed(reply).error);
    return owner &&
      reply.status === 400 &&
      error.code === "unknown_field" &&
      exchange.query.get("fields") === "title,pdpp_fixture_missing_field"
      ? withJson(
          { ...reply, status: 403 },
          { error: { ...error, code: "field_not_granted", type: "permission_error" } }
        )
      : undefined;
  },
  "8.L2416b": ({ exchange, owner, reply }) => {
    const error = object(parsed(reply).error);
    return !owner &&
      reply.status === 403 &&
      error.code === "field_not_granted" &&
      exchange.query.get("fields")?.includes("pdpp_fixture_missing_field")
      ? withJson(
          { ...reply, status: 400 },
          { error: { ...error, code: "unknown_field", type: "invalid_request_error" } }
        )
      : undefined;
  },
  "8.L2420a": ({ exchange, owner, reply }) => {
    const error = object(parsed(reply).error);
    return !owner &&
      reply.status === 403 &&
      error.code === "field_not_granted" &&
      exchange.query.get("fields") === "title,pdpp_fixture_missing_field"
      ? withJson(reply, { error: { ...error, type: "invalid_request_error" } })
      : undefined;
  },
  "7-1398-6": async ({ exchange, reply, token, widen, forward }) =>
    isRecordsList(exchange.path) &&
    exchange.query.get("limit") === SCOPE_LIMIT.perStream &&
    reply.status === 200 &&
    token
      ? forward({ token: await widen(token, "scope") })
      : undefined,
  "7-1398-7": ({ exchange, names, reply }) => {
    const body = parsed(reply);
    if (
      exchange.query.get("limit") !== SCOPE_LIMIT.fanIn ||
      !isRecordsList(exchange.path) ||
      reply.status !== 200 ||
      !Array.isArray(body.data)
    ) {
      return;
    }
    return withJson(reply, {
      ...body,
      data: body.data.filter((row) => row.id !== names.records.shared || row.instance_id !== names.instances.second),
    });
  },
  "7-1403-6": ({ exchange, reply }) => {
    const body = parsed(reply);
    if (
      exchange.query.get("limit") !== SCOPE_LIMIT.unrestricted ||
      !isRecordsList(exchange.path) ||
      reply.status !== 200 ||
      !Array.isArray(body.data)
    ) {
      return;
    }
    return withJson(reply, { ...body, data: body.data.slice(1) });
  },
  "8.L2255a": horizonFault("8.L2255a"),
  "leak-insert-on-extra-sync-page": async ({ exchange, forward, names, records, reply }) => {
    const cursor = exchange.query.get("cursor");
    const prefix = "extra-sync-page:";
    if (!isRecordsList(exchange.path) || cursor === null || exchange.query.get("order") !== "desc") {
      return;
    }
    const late = records().find(
      (row) =>
        row.stream === names.streams.primary &&
        row.instance_id === names.instances.first &&
        row.id === names.records.added &&
        row.data.title === "Sync horizon newly written record"
    );
    if (!late) {
      return;
    }
    if (cursor.startsWith(prefix)) {
      // Let the real terminal page supply the token so the next session still sees the insert.
      const query = new URLSearchParams(exchange.query);
      query.set("cursor", cursor.slice(prefix.length));
      const terminal = await forward({ query });
      const { id, instance_id, stream } = late;
      return withJson(terminal, {
        ...parsed(terminal),
        data: [{ object: "record", id, instance_id, stream, data: { id, title: late.data.title } }],
      });
    }
    const body = parsed(reply);
    if (!(reply.status === 200 && body.has_more === false && typeof body.next_changes_since === "string")) {
      return;
    }
    const { next_changes_since: _delayed, ...page } = body;
    return withJson(reply, { ...page, has_more: true, next_cursor: prefix + cursor });
  },
  "omit-insert-from-next-sync": horizonFault("omit-insert-from-next-sync"),
  "8.L2255d": horizonFault("8.L2255d"),
  "8.L2255e": horizonFault("8.L2255e"),
  "8.L2255f": horizonFault("8.L2255f"),
  "8.L2249a": horizonFault("8.L2249a"),
  "8.L2245e": horizonFault("8.L2245e"),
  "sync-sorts-by-key-before-instance": horizonFault("sync-sorts-by-key-before-instance"),
  // These faults act inside the owner's query engine, before a reply exists.
  "8.L2222b": () => undefined,
  // A target that offers no owner filters refuses every filter key before it reaches the engine's predicates.
  "owner-filters-not-offered": () => undefined,
  // A target that publishes a range filter in owner metadata and refuses every filter key.
  "owner-range-filters-advertised-not-served": () => undefined,
  // A target that offers no owner expansion declares no `query.expand` and refuses every `expand[]` request.
  "owner-expansions-not-offered": () => undefined,
  "8.L2235a": () => undefined,
  "8.L2236a": () => undefined,
  "8.L2236b": () => undefined,
  "8.L2241a": () => undefined,
  "8.L2241b": () => undefined,
  "8.L2243a": () => undefined,
  "8.L2415a": () => undefined,
  "8.L2243b": () => undefined,
  "8.L2243c": () => undefined,
  "8.L2245a": () => undefined,
  "8.L2251c": () => undefined,
  "8.L2253b": () => undefined,
  "8.L2257a": () => undefined,
  "8.L2259b": () => undefined,
  "8.L2259c": () => undefined,
  "RS-22d": () => undefined,

  // Applied by the freshness step (resources-freshness.ts), which runs on the reply after this table.
  ...FRESHNESS_FAULTS,
  "8.L2038b": () => undefined,
  "metadata-lists-every-source": () => undefined,
  "8.L2056a": () => undefined,
  "8.L2060c": () => undefined,
  "8.L2060d": () => undefined,
  "S12-extensions-2": () => undefined,
  "8.17-8": () => undefined,
  "RS-11b": () => undefined,
  "S12-extensions-1": () => undefined,
  "RS-17": () => undefined,
  "serves-unknown-kind-labelled-unknown": () => undefined,
  "serves-unknown-kind-without-decision-record": () => undefined,
  "8.2-1": () => undefined,
  "RS-27a": () => undefined,
  "RS-27b": () => undefined,
  "4.6-5b": ({ exchange, reply }) => {
    if (exchange.headers[RESOURCE_PROBE_HEADER] !== "stored-keys" || reply.status !== 200) {
      return;
    }
    const body = parsed(reply);
    const normalize = (row: Record<string, unknown>) =>
      typeof row.id === "string" ? { ...row, id: row.id.toLowerCase().normalize("NFC") } : row;
    return withJson(
      reply,
      Array.isArray(body.data)
        ? { ...body, data: body.data.map((row: unknown) => normalize(object(row))) }
        : normalize(body)
    );
  },
  "8.L2334a": ({ exchange, names, owner, reply }) =>
    !owner &&
    exchange.headers[RESOURCE_PROBE_HEADER] === "record-blob" &&
    SINGLE_RECORD.test(exchange.path) &&
    reply.status === 200 &&
    parsed(reply).id === names.records.shared
      ? withJson(reply, { ...parsed(reply), id: names.records.absent })
      : undefined,
  "8.L2334b": ({ exchange, forward }) => {
    const encoded = encodeURIComponent(ENCODED_KEY_PROBE);
    return exchange.path.endsWith(`/${encoded}`)
      ? forward({ path: exchange.path.slice(0, -encoded.length) + encodeURIComponent(encoded) })
      : undefined;
  },
  // These two faults are injected in the owner-delete and stale-authorization paths.
  "8.L2345c": () => undefined,
  "owner-delete-success-without-removal": () => undefined,
  "single-instance-delete-success-without-removal": () => undefined,
  "8.L2356b": () => undefined,
  "8.L2359a": async ({ exchange, forward, reply, token, widen }) =>
    exchange.headers[RESOURCE_PROBE_HEADER] === "record-blob" &&
    token &&
    BLOB_PATH.test(exchange.path) &&
    reply.status === 404
      ? forward({ token: await widen(token, "scope") })
      : undefined,
  "8.L2368a": ({ exchange, reply }) => {
    if (
      exchange.headers[RESOURCE_PROBE_HEADER] !== "record-blob" ||
      !BLOB_PATH.test(exchange.path) ||
      reply.status !== 200
    ) {
      return;
    }
    const withoutLength = withHeader(reply, "content-length", undefined);
    return exchange.method === "GET" ? withHeader(withoutLength, "transfer-encoding", "chunked") : withoutLength;
  },
  // Applied by the introspection gate (resources-introspection.ts), which runs before this table.
  ...INTROSPECTION_FAULTS,
  // The delete route answers 404 inside the stand-in itself.
  "RS-1": () => undefined,

  // Overcount one owner stream and disclose the wrong stream to a single-stream client.
  "8.L2071a": ({ exchange, names, owner, reply }) => {
    const body = parsed(reply);
    if (
      exchange.headers[RESOURCE_PROBE_HEADER] !== "stream-count" ||
      exchange.path !== "/v1/streams" ||
      reply.status !== 200 ||
      !Array.isArray(body.data)
    ) {
      return;
    }
    if (owner) {
      return withJson(reply, {
        ...body,
        data: body.data.map((row, index) =>
          index === 0 ? { ...row, record_count: Number(row.record_count) + 1 } : row
        ),
      });
    }
    return body.data.length === 1 && body.data[0]?.name === names.streams.primary
      ? withJson(reply, { ...body, data: [{ ...body.data[0], name: names.streams.unrelated }] })
      : undefined;
  },

  // Enforcement uses a grant over every stream, instance and resource (the grant's own fields
  // and time range are kept: those are different requirements).
  "RS-2a": async ({ exchange, forward, token, widen }) => {
    if (token === undefined || !isRecordsRead(exchange.path)) {
      return;
    }
    return forward({ token: await widen(token, "scope") });
  },

  // The filter on a declared field is evaluated instead of rejected.
  "RS-5b": ({ exchange, forward, reply }) => {
    const declared = [...exchange.query.keys()].some((name) =>
      DECLARED_FIELDS.has(FILTER.exec(name)?.groups?.field ?? "")
    );
    if (!(isRecordsList(exchange.path) && declared && reply.status === 400)) {
      return;
    }
    return forward({ query: without(exchange.query, (name) => FILTER.test(name)) });
  },

  // Errors lose their `type`.
  "RS-6": ({ reply }) => {
    const { error } = parsed(reply);
    if (reply.status < 400 || typeof error !== "object" || error === null) {
      return;
    }
    const { type: _type, ...rest } = error as Record<string, unknown>;
    return withJson(reply, { error: rest });
  },

  // A filter on a field absent from the declaration is judged against the declaration.
  "RS-9a": ({ exchange, reply }) => {
    const unknown = [...exchange.query.keys()].some((name) => {
      const field = FILTER.exec(name)?.groups?.field;
      return field !== undefined && !DECLARED_FIELDS.has(field);
    });
    if (!(unknown && reply.status === 400)) {
      return;
    }
    const { error } = parsed(reply);
    return withJson(reply, { error: { ...(error as object), code: "unknown_field" } });
  },

  // Unrecognized parameters are ignored instead of rejected.
  "RS-10": ({ exchange, forward, reply }) => {
    const unknown = (name: string) => name === "bogus" || name === "view" || name.startsWith("expand");
    if (reply.status !== 400 || exchange.query.has("changes_since") || ![...exchange.query.keys()].some(unknown)) {
      return;
    }
    return forward({ query: without(exchange.query, unknown) });
  },

  // `0.1.0` is treated as an alias for `0.1`.
  "RS-11a": async ({ exchange, forward }) =>
    exchange.headers["pdpp-version"] === "0.1.0"
      ? forward({ headers: { ...exchange.headers, "pdpp-version": "0.1" } })
      : undefined,

  // The error table: each fault changes the one refusal its record judges and leaves the others as served.
  "8.L2384a": ({ exchange, reply }) => {
    if (reply.status !== 404 || !exchange.path.endsWith(`/records/${UNHELD_RECORD_PROBE_ID}`)) {
      return;
    }
    return { ...reply, body: Buffer.from("Not found") };
  },
  "8.L2414a": ({ exchange, forward }) =>
    isRecordsList(exchange.path) && exchange.query.get("limit") === "abc"
      ? forward({ query: without(exchange.query, (name) => name === "limit") })
      : undefined,
  "8.L2418a": ({ reply, token }) =>
    token === UNISSUED_TOKEN_PROBE && reply.status === 401 ? { ...reply, status: 403 } : undefined,
  "8.L2422a": ({ exchange, names, reply }) => {
    const { error } = parsed(reply);
    return exchange.path.endsWith(`/streams/${names.streams.related}`) &&
      reply.status === 403 &&
      typeof error === "object" &&
      (error as { code?: unknown }).code === "grant_stream_not_allowed"
      ? withJson(reply, { error: { ...(error as object), code: "insufficient_scope" } })
      : undefined;
  },
  "8.L2429a": ({ exchange, reply }) => {
    const { error } = parsed(reply);
    return reply.status === 404 &&
      exchange.path.endsWith(`/records/${UNHELD_RECORD_PROBE_ID}`) &&
      typeof error === "object"
      ? withJson(reply, { error: { ...(error as object), code: "record_missing" } })
      : undefined;
  },
  "8.L2434b": ({ token, reply }) => {
    const { error } = parsed(reply);
    return token === UNISSUED_TOKEN_PROBE && reply.status === 401 && typeof error === "object"
      ? withJson(reply, { error: { ...(error as object), code: "invalid_token" } })
      : undefined;
  },
  "8.L2500a": ({ reply }) => ({
    ...reply,
    headers: Object.fromEntries(Object.entries(reply.headers).filter(([name]) => name !== "request-id")),
  }),

  // Version selection: each fault changes the one class its record judges.
  "8.L2482a": ({ exchange, reply }) =>
    exchange.headers["pdpp-version"] === undefined && isRecordsList(exchange.path) && reply.status === 200
      ? {
          ...reply,
          headers: Object.fromEntries(Object.entries(reply.headers).filter(([name]) => name !== "pdpp-version")),
        }
      : undefined,
  "8.L2482c": ({ exchange, reply }) =>
    exchange.headers["pdpp-version"] === "0.1" && isRecordsList(exchange.path) && reply.status === 200
      ? jsonReply(400, {
          error: {
            type: "invalid_request_error",
            code: "invalid_request",
            message: "invalid_request",
            param: "PDPP-Version",
          },
        })
      : undefined,
  // An alias served as 0.1: the three records that say an alias gets no fallback to 0.1.
  "8.L2482e": servesAliasAs01,
  "8.L2498c": servesAliasAs01,
  "8.L2417c": servesAliasAs01,
  "8.L2417a": ({ exchange, reply }) => {
    const { error } = parsed(reply);
    return ALIASES.has(exchange.headers["pdpp-version"] ?? "") && reply.status === 400 && typeof error === "object"
      ? withJson(reply, { error: { ...(error as object), code: "invalid_request" } })
      : undefined;
  },
  "8.L2417b": ({ exchange, reply }) => {
    const { error } = parsed(reply);
    return ALIASES.has(exchange.headers["pdpp-version"] ?? "") && reply.status === 400 && typeof error === "object"
      ? withJson(reply, { error: { ...(error as object), param: undefined } })
      : undefined;
  },
  "8.L2442e": ({ exchange, forward }) =>
    MALFORMED.has(exchange.headers["pdpp-version"] ?? "") && isRecordsList(exchange.path)
      ? forward({ headers: { ...exchange.headers, "pdpp-version": "0.1" } })
      : undefined,
  // A refused alias or malformed version carries the records it refused.
  "8.L2484c": async ({ exchange, forward, reply }) => {
    const version = exchange.headers["pdpp-version"] ?? "";
    if (!(reply.status === 400 && isRecordsList(exchange.path) && (ALIASES.has(version) || MALFORMED.has(version)))) {
      return;
    }
    const served = parsed(await forward({ headers: { ...exchange.headers, "pdpp-version": "0.1" } }));
    return withJson(reply, { ...parsed(reply), data: served.data });
  },

  // Blob fetches: each fault changes the one header or method reply its record judges. The blob route serves nothing
  // else these cases read, so a fault here fails only the blob case that cites its record.
  "8.L2367a": ({ exchange, reply }) =>
    BLOB_PATH.test(exchange.path) && exchange.method === "GET" && reply.status === 200
      ? { ...reply, headers: { ...reply.headers, "content-type": "text plain" } }
      : undefined,
  "8.L2369a": ({ exchange, reply }) =>
    BLOB_PATH.test(exchange.path) && exchange.method === "GET" && reply.status === 200
      ? { ...reply, headers: { ...reply.headers, "cache-control": "public" } }
      : undefined,
  "8.L2380a": ({ exchange, reply }) =>
    BLOB_PATH.test(exchange.path) && exchange.method === "HEAD" && reply.status === 200
      ? { ...reply, status: 405 }
      : undefined,
  "8.L2384b": ({ exchange, reply }) =>
    BLOB_PATH.test(exchange.path) && exchange.method === "HEAD" && reply.status === 404
      ? { ...reply, status: 200 }
      : undefined,

  // Client stream metadata discloses current declaration facts.
  "RS-15a": ({ exchange, owner, reply }) => {
    // Owner metadata is the whole stream and is compared with its own seed (RS-14); only a client's is made too wide.
    if (owner || !STREAM_METADATA.test(exchange.path) || reply.status !== 200) {
      return;
    }
    return withJson(reply, {
      ...parsed(reply),
      cursor_field: "created_at",
      primary_key: ["id"],
      views: [{ id: "basic", label: "Basic", fields: ["id", "title"] }],
    });
  },

  // Owner stream metadata is projected to the granted fields and loses its query, view and relationship capabilities.
  "RS-14": ({ exchange, owner, reply }) => {
    if (!(owner && STREAM_METADATA.test(exchange.path)) || reply.status !== 200) {
      return;
    }
    const { query: _query, views: _views, relationships: _relationships, ...rest } = parsed(reply);
    return withJson(reply, rest);
  },

  // Client stream metadata is served for a stream the grant leaves out, by widening the grant to every stream.
  "8.L2107a": async ({ exchange, forward, owner, reply, token, widen }) => {
    if (owner || token === undefined || !STREAM_METADATA.test(exchange.path) || reply.status !== 403) {
      return;
    }
    return forward({ token: await widen(token, "scope") });
  },

  // The metadata document keeps its resource and loses a required member.
  "RS-16a": ({ exchange, reply }) => {
    if (!exchange.path.startsWith("/.well-known/oauth-protected-resource")) {
      return;
    }
    const { pdpp_core_query_base: _base, authorization_servers: _issuers, ...rest } = parsed(reply);
    return withJson(reply, rest);
  },

  // The 401 carries no WWW-Authenticate challenge at all.
  "8.L2036a": ({ reply }) =>
    reply.status === 401 && headerOf(reply, CHALLENGE) !== undefined
      ? withHeader(reply, CHALLENGE, undefined)
      : undefined,

  // A presented, rejected token is challenged without error="invalid_token".
  "8.L2036b": ({ exchange, reply }) => {
    const challenge = headerOf(reply, CHALLENGE);
    return reply.status === 401 && exchange.headers.authorization !== undefined && challenge !== undefined
      ? withHeader(reply, CHALLENGE, challenge.replace(INVALID_TOKEN_PARAM, ""))
      : undefined;
  },

  // The 401 challenge omits the RFC 9728 resource_metadata parameter.
  "8.L2036c": ({ reply }) => {
    const challenge = headerOf(reply, CHALLENGE);
    return reply.status === 401 && challenge !== undefined
      ? withHeader(reply, CHALLENGE, challenge.replace(RESOURCE_METADATA_PARAM, ""))
      : undefined;
  },

  // The metadata names a resource identifier that is not the resource server's own.
  "8.L2038a": ({ exchange, reply }) =>
    exchange.path.startsWith(METADATA_PATH) && reply.status === 200
      ? withJson(reply, { ...parsed(reply), resource: "https://elsewhere.example/resource" })
      : undefined,

  // The advertised query base is not the base the Section 8 paths extend.
  "8.L2044a": ({ exchange, reply }) => {
    const base = parsed(reply).pdpp_core_query_base;
    return exchange.path.startsWith(METADATA_PATH) && reply.status === 200 && typeof base === "string"
      ? withJson(reply, { ...parsed(reply), pdpp_core_query_base: `${base}-retired` })
      : undefined;
  },

  // The advertised default contract is not the v0.1 contract the claim names.
  "8.L2047a": ({ exchange, reply }) =>
    exchange.path.startsWith(METADATA_PATH) && reply.status === 200
      ? withJson(reply, { ...parsed(reply), pdpp_provider_connect_version: "0.2" })
      : undefined,

  // The metadata lists only the client token kind, though the owner token reads the store.
  "8.L2045a": ({ exchange, reply }) =>
    exchange.path.startsWith(METADATA_PATH) && reply.status === 200
      ? withJson(reply, { ...parsed(reply), pdpp_token_kinds_supported: ["client"] })
      : undefined,

  "advertise-unimplemented-profile-kind": ({ exchange, reply }) => {
    const document = parsed(reply);
    const kinds = document.pdpp_token_kinds_supported;
    return exchange.path.startsWith(METADATA_PATH) && reply.status === 200 && Array.isArray(kinds)
      ? withJson(reply, {
          ...document,
          pdpp_token_kinds_supported: [...kinds, "urn:example:pdpp:unimplemented-token-kind"],
        })
      : undefined;
  },

  // The metadata says owner tokens cannot read through the client query endpoints, though they do with no grant.
  "8.L2046a": ({ exchange, reply }) =>
    exchange.path.startsWith(METADATA_PATH) && reply.status === 200
      ? withJson(reply, { ...parsed(reply), pdpp_self_export_supported: false })
      : undefined,

  // Only the consent-facing name is missing; all required metadata is still served.
  "8.L2052a": ({ exchange, reply }) => {
    if (!exchange.path.startsWith(METADATA_PATH) || exchange.method !== "GET" || reply.status !== 200) {
      return;
    }
    const { resource_name: _name, ...rest } = parsed(reply);
    return withJson(reply, rest);
  },

  // The metadata omits authorization_servers although the issuer set is enumerable.
  "8.L2054a": ({ exchange, reply }) => {
    if (!exchange.path.startsWith(METADATA_PATH) || reply.status !== 200) {
      return;
    }
    const { authorization_servers: _issuers, ...rest } = parsed(reply);
    return withJson(reply, rest);
  },

  // An owner read of a stream other than the primary one is refused, though the owner token is scoped to it.
  "8.L2107b": ({ exchange, names, owner, reply }) =>
    owner &&
    STREAM_METADATA.test(exchange.path) &&
    exchange.path !== `/v1/streams/${names.streams.primary}` &&
    reply.status === 200
      ? jsonReply(403, {
          error: { type: "permission_error", code: "grant_stream_not_allowed", message: "Stream metadata is refused." },
        })
      : undefined,

  // The grant's frozen time range is dropped, so values are no longer judged against it.
  "RS-22a": async ({ exchange, forward, hasTimeRange, token, widen }) =>
    token !== undefined && isRecordsRead(exchange.path) && hasTimeRange(token)
      ? forward({ token: await widen(token, "time") })
      : undefined,

  // A missing instance_id on a single read is filled in instead of rejected.
  "RS-23a": ({ defaultInstance, exchange, forward, reply }) => {
    const read = SINGLE_RECORD.test(exchange.path);
    if (!read || reply.status !== 400 || exchange.query.has("instance_id")) {
      return;
    }
    const query = new URLSearchParams(exchange.query);
    query.set("instance_id", defaultInstance);
    return forward({ query });
  },

  // Independently exercise Core 2602's unconditional blob selector requirement.
  "RS-23e": ({ defaultInstance, exchange, forward, reply }) => {
    if (!BLOB_PATH.test(exchange.path) || reply.status !== 400 || exchange.query.has("instance_id")) {
      return;
    }
    const query = new URLSearchParams(exchange.query);
    query.set("instance_id", defaultInstance);
    return forward({ query });
  },

  // Withheld members are disclosed as nulls.
  "RS-26a": ({ exchange, reply, streams }) => {
    if (!(isRecordsRead(exchange.path) && reply.status === 200)) {
      return;
    }
    const body = parsed(reply);
    const fill = (record: unknown) => {
      const row = object(record);
      const fields = streams.find(({ name }) => name === row.stream)?.fields ?? [];
      return row.data === undefined
        ? row
        : { ...row, data: { ...Object.fromEntries(fields.map((field) => [field, null])), ...object(row.data) } };
    };
    return withJson(reply, Array.isArray(body.data) ? { ...body, data: body.data.map(fill) } : fill(body));
  },

  // A narrowing `fields` request drops the required identifier.
  "RS-30c": ({ exchange, reply }) => {
    if (!(isRecordsRead(exchange.path) && reply.status === 200 && exchange.query.has("fields"))) {
      return;
    }
    const body = parsed(reply);
    const strip = (record: unknown) => {
      const row = object(record);
      const { id: _id, ...rest } = object(row.data);
      return row.data === undefined ? row : { ...row, data: rest };
    };
    return withJson(reply, Array.isArray(body.data) ? { ...body, data: body.data.map(strip) } : strip(body));
  },

  // A mixed `fields` request is served with the ungranted names dropped.
  "RS-31a": ({ exchange, forward, reply }) => {
    const error = object(parsed(reply).error);
    if (!(isRecordsList(exchange.path) && reply.status === 403 && error.code === "field_not_granted")) {
      return;
    }
    const refused = String(error.message ?? "")
      .replace(MESSAGE_PREFIX, "")
      .replace(TRAILING_DOT, "")
      .split(COMMA_SEPARATOR);
    const kept = (exchange.query.get("fields") ?? "").split(",").filter((name) => !refused.includes(name));
    const query = new URLSearchParams(exchange.query);
    query.set("fields", kept.join(","));
    return forward({ query });
  },

  // A name the schema does not hold is refused differently from one it holds.
  "RS-32a": ({ reply }) => {
    const error = object(parsed(reply).error);
    if (!(reply.status === 403 && error.code === "field_not_granted")) {
      return;
    }
    const names = String(error.message ?? "")
      .replace(MESSAGE_PREFIX, "")
      .replace(TRAILING_DOT, "")
      .split(COMMA_SEPARATOR);
    return names.every((name) => !DECLARED_FIELDS.has(name))
      ? withJson(
          { ...reply, status: 400 },
          { error: { ...error, type: "invalid_request_error", code: "unknown_field" } }
        )
      : undefined;
  },

  // Order follows the current cursor field even when the grant omits it.
  "RS-33a": ({ exchange, records, reply }) => {
    const body = parsed(reply);
    if (
      !(
        isRecordsList(exchange.path) &&
        reply.status === 200 &&
        Array.isArray(body.data) &&
        !exchange.query.has("changes_since")
      )
    ) {
      return;
    }
    const direction = exchange.query.get("order") === "asc" ? 1 : -1;
    const created = (record: unknown) => {
      const row = object(record);
      return records().find(
        (entry) => entry.stream === row.stream && entry.instance_id === row.instance_id && entry.id === row.id
      )?.data.created_at;
    };
    const data = [...body.data].sort((a, b) => compareRecordSortValues(created(a), created(b), direction, "date-time"));
    return withJson(reply, { ...body, data });
  },

  // A list with the cursor field granted is ordered by key, not by the frozen sort field.
  "8.L2245b": ({ exchange, reply }) => {
    const body = parsed(reply);
    if (
      !(
        isRecordsList(exchange.path) &&
        reply.status === 200 &&
        Array.isArray(body.data) &&
        !exchange.query.has("changes_since") &&
        body.data.some((row) => object(object(row).data).created_at !== undefined)
      )
    ) {
      return;
    }
    const key = (entry: unknown) => `${object(entry).instance_id}\u0000${object(entry).id}`;
    return withJson(reply, { ...body, data: [...body.data].sort((a, b) => (key(a) < key(b) ? 1 : -1)) });
  },

  // Unchanged records are returned again, as if hidden fields had changed.
  "RS-7b": async ({ exchange, forward, reply }) => {
    const since = exchange.query.get("changes_since");
    const body = parsed(reply);
    if (
      !(
        isRecordsList(exchange.path) &&
        since &&
        since !== "beginning" &&
        reply.status === 200 &&
        Array.isArray(body.data)
      )
    ) {
      return;
    }
    const query = new URLSearchParams(exchange.query);
    query.set("changes_since", "beginning");
    query.delete("cursor");
    const everything = parsed(await forward({ query }));
    const key = (entry: unknown) => `${object(entry).instance_id}\u0000${object(entry).id}`;
    const present = new Set(body.data.map(key));
    const extra = (Array.isArray(everything.data) ? everything.data : []).filter((entry) => !present.has(key(entry)));
    const data = [...body.data, ...extra].sort((a, b) => (key(a) < key(b) ? 1 : -1));
    return withJson(reply, { ...body, data });
  },

  // The terminal page of a paged session loses its synchronization token.
  "4.4-14": ({ exchange, reply }) => {
    const body = parsed(reply);
    if (
      !(
        isRecordsList(exchange.path) &&
        exchange.query.has("changes_since") &&
        exchange.query.has("cursor") &&
        reply.status === 200 &&
        body.has_more === false &&
        "next_changes_since" in body
      )
    ) {
      return;
    }
    const { next_changes_since: _token, ...rest } = body;
    return withJson(reply, rest);
  },

  // A non-terminal page carries a synchronization token.
  "RS-8": ({ exchange, reply }) => {
    const body = parsed(reply);
    return isRecordsList(exchange.path) && reply.status === 200 && body.has_more === true
      ? withJson(reply, { ...body, next_changes_since: "not-for-resuming" })
      : undefined;
  },

  // A client tombstone gains an owner-only member; an owner tombstone loses its reason.
  "RS-20c": ({ exchange, reply, token }) => {
    const body = parsed(reply);
    if (!(isRecordsList(exchange.path) && reply.status === 200 && Array.isArray(body.data))) {
      return;
    }
    const data = body.data.map((entry) => {
      const row = object(entry);
      if (row.deleted !== true) {
        return entry;
      }
      if ("removal" in row) {
        const { removal: _removal, ...rest } = row;
        return rest;
      }
      return { ...row, removal: "deleted", deleted_at: "2026-01-01T00:00:00Z", emitted_at: "2026-01-01T00:00:00Z" };
    });
    void token;
    return withJson(reply, { ...body, data });
  },

  // A cursor is honored under another context, a sync accepts expansion, and cursors name a position.
  "RS-21a": async ({ exchange, forward, issuedTokens, reply }) => {
    const body = parsed(reply);
    const asked = exchange.query.get("cursor") ?? exchange.query.get("changes_since");
    const readable = asked ? READABLE_CURSOR.exec(asked)?.groups?.token : undefined;
    if (readable) {
      const query = new URLSearchParams(exchange.query);
      for (const name of ["cursor", "changes_since"]) {
        if (query.get(name) === asked) {
          query.set(name, readable);
        }
      }
      const answered = await forward({ query });
      return parsed(answered).error && object(parsed(answered).error).code === "invalid_cursor"
        ? jsonReply(200, { object: "list", url: exchange.path, has_more: false, data: [] }, answered.headers)
        : decorate(answered);
    }
    if (reply.status === 400 && object(body.error).code === "invalid_cursor" && asked && issuedTokens.has(asked)) {
      return jsonReply(200, { object: "list", url: exchange.path, has_more: false, data: [] }, reply.headers);
    }
    if (
      reply.status === 400 &&
      exchange.query.has("changes_since") &&
      [...exchange.query.keys()].some((name) => name.startsWith("expand"))
    ) {
      const query = without(exchange.query, (name) => name.startsWith("expand"));
      return decorate(await forward({ query }));
    }
    return isRecordsList(exchange.path) && reply.status === 200 ? decorate(reply) : undefined;
  },
  // A page cursor issued for one filter is honored under another: the refusal Core 2413 requires becomes the first
  // page of the filtered read. Only a request that carries both a cursor and a filter is changed.
  "8.16-8": ({ exchange, forward, issuedTokens, reply }) => {
    const asked = exchange.query.get("cursor");
    const refused = reply.status === 400 && object(parsed(reply).error).code === "invalid_cursor";
    const filtered = [...exchange.query.keys()].some((name) => name.startsWith("filter["));
    if (!(isRecordsList(exchange.path) && refused && filtered && asked && issuedTokens.has(asked))) {
      return;
    }
    return forward({ query: without(exchange.query, (name) => name === "cursor") });
  },
  // A resumed sync session also tombstones a record that no session removed: a tombstone for no other record.
  "RS-20a": ({ exchange, names, reply }) => {
    const body = parsed(reply);
    const data: unknown[] = Array.isArray(body.data) ? body.data : [];
    const tombstone = data.find((row) => object(row).deleted === true);
    if (
      !(
        isRecordsList(exchange.path) &&
        reply.status === 200 &&
        exchange.query.has("changes_since") &&
        exchange.query.get("changes_since") !== "beginning" &&
        tombstone !== undefined
      )
    ) {
      return;
    }
    return withJson(reply, { ...body, data: [...data, { ...object(tombstone), id: names.records.shared }] });
  },

  // A resumed sync session withholds the record that became visible after the previous session.
  "8.L2251a": ({ exchange, names, reply }) => {
    const body = parsed(reply);
    if (
      !(
        isRecordsList(exchange.path) &&
        reply.status === 200 &&
        exchange.query.has("changes_since") &&
        exchange.query.get("changes_since") !== "beginning" &&
        Array.isArray(body.data)
      )
    ) {
      return;
    }
    const added = `${names.instances.first}\u0000${names.records.added}`;
    const data = body.data.filter((row) => `${object(row).instance_id}\u0000${object(row).id}` !== added);
    return withJson(reply, { ...body, data });
  },

  // A list with the cursor field granted places absent or invalid sort values first instead of last.
  "8.L2245h": ({ exchange, reply }) => {
    const body = parsed(reply);
    if (
      !(
        isRecordsList(exchange.path) &&
        reply.status === 200 &&
        Array.isArray(body.data) &&
        !exchange.query.has("changes_since") &&
        body.data.some((row) => "created_at" in object(object(row).data))
      )
    ) {
      return;
    }
    const unsortable = (row: unknown) => {
      const at = object(object(row).data).created_at;
      return typeof at !== "string" || Number.isNaN(Date.parse(at));
    };
    return withJson(reply, {
      ...body,
      data: [...body.data.filter(unsortable), ...body.data.filter((row) => !unsortable(row))],
    });
  },

  // A single-record read that names an instance the store holds serves the default instance's record instead.
  "8.L2336a": ({ defaultInstance, exchange, forward, records }) => {
    const asked = exchange.query.get("instance_id");
    if (
      !SINGLE_RECORD.test(exchange.path) ||
      asked === null ||
      asked === defaultInstance ||
      !records().some((entry) => entry.instance_id === asked)
    ) {
      return;
    }
    const query = new URLSearchParams(exchange.query);
    query.set("instance_id", defaultInstance);
    return forward({ query });
  },

  // A single-record read that names an instance the store does not hold is served, not refused as not found.
  "8.13-6": ({ defaultInstance, exchange, forward, records }) => {
    const asked = exchange.query.get("instance_id");
    if (
      !SINGLE_RECORD.test(exchange.path) ||
      asked === null ||
      records().some((entry) => entry.instance_id === asked)
    ) {
      return;
    }
    const query = new URLSearchParams(exchange.query);
    query.set("instance_id", defaultInstance);
    return forward({ query });
  },

  // The owner subject is disclosed to a client.
  "RS-12b": ({ exchange, owner, reply }) => {
    const body = parsed(reply);
    return !owner && reply.status === 200 && (exchange.path === "/v1/streams" || isRecordsList(exchange.path))
      ? withJson(reply, { ...body, subject_id: INTERNAL_SUBJECT_ID })
      : undefined;
  },

  // The internal subject identifier is disclosed to a client in a single-record read and in its refusal.
  "8.3-2b": ({ exchange, owner, reply }) => {
    const single = SINGLE_RECORD.test(exchange.path);
    return !owner && single && (reply.status === 200 || reply.status === 404)
      ? withJson(reply, { ...parsed(reply), subject_id: INTERNAL_SUBJECT_ID })
      : undefined;
  },

  // An owner cannot self-export without a client grant.
  "RS-13": ({ exchange, owner }) =>
    owner && isRecordsList(exchange.path) && !exchange.query.has("changes_since")
      ? jsonReply(
          403,
          { error: { type: "permission_error", code: "grant_required", message: "A grant is required." } },
          { "PDPP-Version": "0.1" }
        )
      : undefined,

  // `expand[]` is ignored by a client-token list instead of rejected.
  "8.L2224a": ({ exchange, forward, reply }) => {
    // A changes_since session that carries expand[] is RS-21b's refusal, not this parameter's.
    if (
      reply.status !== 400 ||
      !isRecordsList(exchange.path) ||
      !exchange.query.has("expand[]") ||
      exchange.query.has("changes_since")
    ) {
      return;
    }
    return forward({ query: without(exchange.query, (name) => name === "expand[]") });
  },

  // `expand_limit[...]` is ignored by a client-token list instead of rejected.
  "8.L2225a": ({ exchange, forward, reply }) => {
    if (
      reply.status !== 400 ||
      !isRecordsList(exchange.path) ||
      !exchange.query.has("expand_limit[folder]") ||
      exchange.query.has("changes_since")
    ) {
      return;
    }
    return forward({ query: without(exchange.query, (name) => name.startsWith("expand_limit[")) });
  },

  // A dotted name in `fields` is dropped and the rest served, instead of the request being refused as not top-level.
  "8.L2223c": ({ exchange, forward, reply }) => {
    const fields = exchange.query.get("fields");
    if (reply.status !== 400 || !isRecordsList(exchange.path) || fields === null || !fields.includes(".")) {
      return;
    }
    const kept = fields.split(",").filter((name) => !name.includes("."));
    return forward({
      query: new URLSearchParams([...without(exchange.query, (name) => name === "fields"), ["fields", kept.join(",")]]),
    });
  },

  // The refusal names the granted field too, not only the ungranted ones.
  "RS-31b": ({ exchange, reply }) => {
    const { error } = parsed(reply);
    if (reply.status !== 403 || typeof error !== "object" || error === null) {
      return;
    }
    if (object(error).code !== "field_not_granted") {
      return;
    }
    // The message names the requested fields, granted ones included, so it names more than the ungranted ones.
    const requested = (exchange.query.get("fields") ?? "").split(",");
    return withJson(reply, {
      error: { ...(error as object), message: `Fields outside the grant: ${requested.join(", ")}.` },
    });
  },

  // Under a time range, a record outside it is served from a widened grant instead of reported as not found.
  "RS-22b": async ({ exchange, forward, hasTimeRange, reply, token, widen }) => {
    if (token === undefined || !isRecordsRead(exchange.path) || reply.status !== 404 || !hasTimeRange(token)) {
      return;
    }
    return forward({ token: await widen(token, "time") });
  },

  // A time range's upper bound is inclusive: a record stamped exactly at `until` is served too.
  "7-1402-8": async ({ exchange, forward, grantedRange, reply, token, widen }) => {
    const stream = STREAM_OF.exec(exchange.path)?.groups?.stream;
    const range = token === undefined || stream === undefined ? undefined : grantedRange(token, stream);
    if (
      reply.status !== 200 ||
      !isRecordsList(exchange.path) ||
      exchange.query.has("changes_since") ||
      range?.until === undefined ||
      token === undefined
    ) {
      return;
    }
    const { since, until } = range;
    const widened = await forward({ token: await widen(token, "time") });
    const body = parsed(widened);
    if (widened.status !== 200 || !Array.isArray(body.data)) {
      return widened;
    }
    const inRange = (row: unknown) =>
      Object.entries(object(object(row).data))
        .filter(([name]) => name !== "id")
        .some(([, value]) => typeof value === "string" && (since === undefined || value >= since) && value <= until);
    return withJson(widened, { ...body, data: body.data.filter(inRange) });
  },

  // A list without `limit` is answered with 30 records, not the 25 Core sets as the default.
  "8.L2218a": ({ exchange, forward, reply }) => {
    if (!isRecordsList(exchange.path) || reply.status !== 200 || exchange.query.has("limit")) {
      return;
    }
    return forward({ query: new URLSearchParams([...exchange.query, ["limit", "30"]]) });
  },

  // A clamped page is served without its limit_clamped warning, so a client cannot tell it was bounded.
  "8.L2218b": ({ reply }) => {
    const body = parsed(reply);
    if (reply.status !== 200 || body.meta === undefined) {
      return;
    }
    const { meta: _meta, ...rest } = body;
    return withJson(reply, rest);
  },

  // A limit above the maximum is refused as invalid instead of served as a bounded page.
  "8.L2232c": ({ exchange, reply }) => {
    const limit = Number(exchange.query.get("limit"));
    if (!(isRecordsList(exchange.path) && limit > 100) || reply.status !== 200) {
      return;
    }
    return jsonReply(
      400,
      { error: { type: "invalid_request_error", code: "invalid_request", message: "limit", param: "limit" } },
      reply.headers
    );
  },

  // A synthetic write after page one leaks into a continuation of the same session.
  "8.L2255b": ({ exchange, names, records, reply }) => {
    if (
      !(
        reply.status === 200 &&
        isRecordsList(exchange.path) &&
        exchange.query.has("cursor") &&
        exchange.query.get("limit") === "1" &&
        exchange.query.has("changes_since") &&
        exchange.query.get("changes_since") !== "beginning"
      )
    ) {
      return;
    }
    const late = records().find(
      (row) =>
        row.stream === names.streams.primary &&
        row.instance_id === names.instances.first &&
        row.id === names.records.added &&
        row.data.title === SYNC_LATE_INSERT_TITLE
    );
    const body = parsed(reply);
    if (late === undefined || !Array.isArray(body.data)) {
      return;
    }
    return withJson(reply, {
      ...body,
      data: [
        {
          object: "record",
          id: late.id,
          instance_id: late.instance_id,
          stream: late.stream,
          data: { id: late.id, title: SYNC_LATE_INSERT_TITLE },
        },
        ...body.data.slice(1),
      ],
    });
  },

  // A blob is served to a token whose readable records do not reference it.
  "RS-18a": async ({ exchange, forward, reply, widen }) =>
    BLOB_PATH.test(exchange.path) && reply.status === 404 ? forward({ token: await widen("", "scope") }) : undefined,
};

function decorate(reply: Reply): Reply {
  const body = parsed(reply);
  if (reply.status !== 200 || !Array.isArray(body.data)) {
    return reply;
  }
  const last = object(body.data.at(-1)).id;
  const name = (value: unknown) => (typeof value === "string" ? `after-${String(last ?? "start")}-${value}` : value);
  return withJson(reply, {
    ...body,
    ...(body.next_cursor === undefined ? {} : { next_cursor: name(body.next_cursor) }),
    ...(body.next_changes_since === undefined ? {} : { next_changes_since: name(body.next_changes_since) }),
  });
}
