// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One fault per requirement. Each changes the one observed behavior its case
// asserts and leaves every other exchange as the conforming stand-in served it.

import type { ClientFixtureRecord } from "../client-resources.ts";
import type { ResourceFault } from "../families/resources.ts";
import { compareRecordSortValues } from "../record-order.ts";
import { STREAM_FIXTURES } from "./resources-data.ts";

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
  readonly exchange: Exchange;
  readonly forward: (change: Partial<Exchange>) => Promise<Reply>;
  readonly frontUrl: string;
  /** Whether the presented grant froze a time range on any stream. */
  readonly hasTimeRange: (token: string) => boolean;
  readonly peerUrl: string;
  /** What the store holds now. */
  readonly records: () => readonly ClientFixtureRecord[];
  readonly reply: Reply;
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
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const withJson = (reply: Reply, body: unknown): Reply => jsonReply(reply.status, body, reply.headers);

const isRecordsList = (path: string) => /^\/v1\/streams\/[^/]+\/records$/u.test(path);
const isRecordsRead = (path: string) => /^\/v1\/streams\/[^/]+\/records(?:\/[^/]+)?$/u.test(path);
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

export const FAULTS: Readonly<Record<ResourceFault, Fault>> = {
  // The delete route answers 404 inside the stand-in itself.
  "RS-1": () => undefined,

  // Enforcement uses a grant over every stream, instance and resource (the grant's own fields
  // and time range are kept: those are different requirements).
  "RS-2": async ({ exchange, forward, token, widen }) => {
    if (token === undefined || !isRecordsRead(exchange.path)) {
      return undefined;
    }
    return forward({ token: await widen(token, "scope") });
  },

  // The filter on a declared field is evaluated instead of rejected.
  "RS-5": async ({ exchange, forward, reply }) => {
    const declared = [...exchange.query.keys()].some((name) => DECLARED_FIELDS.has(FILTER.exec(name)?.groups?.field ?? ""));
    if (!(isRecordsList(exchange.path) && declared && reply.status === 400)) {
      return undefined;
    }
    return forward({ query: without(exchange.query, (name) => FILTER.test(name)) });
  },

  // Errors lose their `type`.
  "RS-6": ({ reply }) => {
    const error = parsed(reply).error;
    if (reply.status < 400 || typeof error !== "object" || error === null) {
      return undefined;
    }
    const { type: _type, ...rest } = error as Record<string, unknown>;
    return withJson(reply, { error: rest });
  },

  // A filter on a field absent from the declaration is judged against the declaration.
  "RS-9": ({ exchange, reply }) => {
    const unknown = [...exchange.query.keys()].some((name) => {
      const field = FILTER.exec(name)?.groups?.field;
      return field !== undefined && !DECLARED_FIELDS.has(field);
    });
    if (!(unknown && reply.status === 400)) {
      return undefined;
    }
    const error = parsed(reply).error;
    return withJson(reply, { error: { ...(error as object), code: "unknown_field" } });
  },

  // Unrecognized parameters are ignored instead of rejected.
  "RS-10": async ({ exchange, forward, reply }) => {
    const unknown = (name: string) => name === "bogus" || name === "view" || name.startsWith("expand");
    if (reply.status !== 400 || ![...exchange.query.keys()].some(unknown)) {
      return undefined;
    }
    return forward({ query: without(exchange.query, unknown) });
  },

  // `0.1.0` is treated as an alias for `0.1`.
  "RS-11": async ({ exchange, forward }) =>
    exchange.headers["pdpp-version"] === "0.1.0" ? forward({ headers: { ...exchange.headers, "pdpp-version": "0.1" } }) : undefined,

  // Client stream metadata discloses current declaration facts.
  "RS-15": ({ exchange, reply }) => {
    if (!/^\/v1\/streams\/[^/]+$/u.test(exchange.path) || reply.status !== 200) {
      return undefined;
    }
    return withJson(reply, {
      ...parsed(reply),
      cursor_field: "created_at",
      primary_key: ["id"],
      views: [{ id: "basic", label: "Basic", fields: ["id", "title"] }],
    });
  },

  // The metadata document keeps its resource and loses a required member.
  "RS-16": ({ exchange, reply }) => {
    if (!exchange.path.startsWith("/.well-known/oauth-protected-resource")) {
      return undefined;
    }
    const { pdpp_core_query_base: _base, authorization_servers: _issuers, ...rest } = parsed(reply);
    return withJson(reply, rest);
  },

  // The grant's frozen time range is dropped, so values are no longer judged against it.
  "RS-22": async ({ exchange, forward, hasTimeRange, token, widen }) =>
    token !== undefined && isRecordsRead(exchange.path) && hasTimeRange(token)
      ? forward({ token: await widen(token, "time") })
      : undefined,

  // A missing instance_id on a single read or blob fetch is filled in instead of rejected.
  "RS-23": ({ exchange, forward, reply }) => {
    const read = /^\/v1\/(?:streams\/[^/]+\/records\/[^/]+|blobs\/[^/]+)$/u.test(exchange.path);
    if (!read || reply.status !== 400 || exchange.query.has("instance_id")) {
      return undefined;
    }
    const query = new URLSearchParams(exchange.query);
    query.set("instance_id", "inst-a");
    return forward({ query });
  },

  // Withheld members are disclosed as nulls.
  "RS-26": ({ exchange, reply }) => {
    if (!(isRecordsRead(exchange.path) && reply.status === 200)) {
      return undefined;
    }
    const body = parsed(reply);
    const fill = (record: unknown) => {
      const row = object(record);
      const fields = STREAM_FIXTURES.find(({ name }) => name === row.stream)?.fields ?? [];
      return row.data === undefined
        ? row
        : { ...row, data: { ...Object.fromEntries(fields.map((field) => [field, null])), ...object(row.data) } };
    };
    return withJson(reply, Array.isArray(body.data) ? { ...body, data: body.data.map(fill) } : fill(body));
  },

  // A narrowing `fields` request drops the required identifier.
  "RS-30": ({ exchange, reply }) => {
    if (!(isRecordsRead(exchange.path) && reply.status === 200 && exchange.query.has("fields"))) {
      return undefined;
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
  "RS-31": async ({ exchange, forward, reply }) => {
    const error = object(parsed(reply).error);
    if (!(isRecordsList(exchange.path) && reply.status === 403 && error.code === "field_not_granted")) {
      return undefined;
    }
    const refused = String(error.message ?? "").replace(/^.*:\s*/u, "").replace(/\.$/u, "").split(/,\s*/u);
    const kept = (exchange.query.get("fields") ?? "").split(",").filter((name) => !refused.includes(name));
    const query = new URLSearchParams(exchange.query);
    query.set("fields", kept.join(","));
    return forward({ query });
  },

  // A name the schema does not hold is refused differently from one it holds.
  "RS-32": ({ reply }) => {
    const error = object(parsed(reply).error);
    if (!(reply.status === 403 && error.code === "field_not_granted")) {
      return undefined;
    }
    const names = String(error.message ?? "").replace(/^.*:\s*/u, "").replace(/\.$/u, "").split(/,\s*/u);
    return names.every((name) => !DECLARED_FIELDS.has(name))
      ? withJson({ ...reply, status: 400 }, { error: { ...error, type: "invalid_request_error", code: "unknown_field" } })
      : undefined;
  },

  // Order follows the current cursor field even when the grant omits it.
  "RS-33": ({ exchange, records, reply }) => {
    const body = parsed(reply);
    if (!(isRecordsList(exchange.path) && reply.status === 200 && Array.isArray(body.data) && !exchange.query.has("changes_since"))) {
      return undefined;
    }
    const direction = exchange.query.get("order") === "asc" ? 1 : -1;
    const created = (record: unknown) => {
      const row = object(record);
      return records().find((entry) => entry.stream === row.stream && entry.instance_id === row.instance_id && entry.id === row.id)
        ?.data.created_at;
    };
    const data = [...body.data].sort((a, b) => compareRecordSortValues(created(a), created(b), direction));
    return withJson(reply, { ...body, data });
  },
};
