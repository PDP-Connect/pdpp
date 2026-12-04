// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One fault per requirement. Each changes the one observed behavior its case
// asserts and leaves every other exchange as the conforming stand-in served it.

import type { ResourceFault } from "../families/resources.ts";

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
  readonly peerUrl: string;
  readonly reply: Reply;
  /** The bearer the client presented, if any. */
  readonly token: string | undefined;
  /** A bearer over the whole store that keeps the presented grant's time ranges only when `keepTime`. */
  readonly widen: (token: string, keepTime: boolean) => Promise<string>;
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

  // Enforcement uses a grant over the whole store, so each granted constraint stops holding
  // (the grant's own time range is kept: time is a different requirement).
  "RS-2": async ({ exchange, forward, token, widen }) => {
    if (token === undefined || !isRecordsRead(exchange.path)) {
      return undefined;
    }
    return forward({ token: await widen(token, true) });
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
};
