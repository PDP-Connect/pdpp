// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
// biome-ignore-all lint/complexity/noExcessiveCognitiveComplexity: One request-forwarding handler; splitting it would scatter one translation.
//
// A local relay in front of data-connect's resource server.
//
// The resource-family cases name the stand-in's fixed instance handles (`inst-a`, `inst-b`).
// data-connect assigns its own handles and does not let a caller choose one. The relay maps a
// handle's alias to the product's handle in what the case sends, and back in what the product
// answers, and it rewrites the product's own origin to the relay's so every URL the product
// returns (blob `fetch_url`, `Link`, metadata) stays reachable through the relay.
//
// It changes nothing else. In a JSON envelope only typed fields are rewritten: URL fields (`fetch_url`,
// `next`, ...) and handle fields (`instance_id`, `instance_ids`). Record values, blob bytes (any
// response on a blob route) and every status code pass through as the product sent them, and so do
// non-JSON bodies. The `Link` and `Location` headers are rewritten. Handle aliases are plain string
// replacements, so the product's handles must be long enough not to occur by chance; the adapter
// checks that when it registers an alias.

import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const JSON_TYPE = /json/iu;
const BLOB_ROUTE = /^\/v1\/blobs?\//u;
/** URL fields the product fills in; inside a record's `data` only `fetch_url` is the product's own. */
const URL_FIELDS = new Set(["fetch_url", "next", "prev", "previous", "self", "href", "url"]);
const HANDLE_FIELDS = new Set(["instance_id", "instance_ids"]);
const REWRITTEN_HEADERS = ["content-location", "link", "location", "www-authenticate"] as const;
const DROPPED_RESPONSE_HEADERS = new Set(["content-encoding", "content-length", "transfer-encoding", "connection"]);
const DROPPED_REQUEST_HEADERS = new Set(["host", "connection", "content-length", "transfer-encoding"]);

export interface AliasRelay {
  /** Origin the cases use in place of the product's resource server origin. */
  readonly origin: string;
  /** Forget every alias and owner default, so no request is routed by a case that has ended. */
  reset: () => void;
  /** Replace the alias table: alias -> the product's real handle. */
  setAliases: (aliases: Readonly<Record<string, string>>) => void;
  /**
   * Query parameters the product requires on an owner's reads (its deployment-specific owner scope),
   * added to a request that carries this bearer and lacks them. The cases know no such parameters.
   */
  setOwnerDefaults: (bearer: string, params: Readonly<Record<string, string>>) => void;
  stop: () => Promise<void>;
}

function replaceAll(text: string, pairs: readonly (readonly [string, string])[]): string {
  return pairs.reduce((value, [from, to]) => (from ? value.split(from).join(to) : value), text);
}

/** Rewrite only the typed URL and handle fields of a JSON envelope; every other value is left as it is. */
function rewriteEnvelope(
  value: unknown,
  rewriteUrl: (text: string) => string,
  rewriteHandle: (text: string) => string,
  inData = false,
  field = ""
): unknown {
  if (typeof value === "string") {
    if (URL_FIELDS.has(field) && (!inData || field === "fetch_url")) {
      return rewriteUrl(value);
    }
    return HANDLE_FIELDS.has(field) && !inData ? rewriteHandle(value) : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteEnvelope(item, rewriteUrl, rewriteHandle, inData, field));
  }
  if (value && typeof value === "object") {
    // A record's own `data` holds the owner's values; a list envelope's `data` holds records.
    const record = "instance_id" in value || (value as { object?: unknown }).object === "record";
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        rewriteEnvelope(item, rewriteUrl, rewriteHandle, inData || (record && key === "data"), key),
      ])
    );
  }
  return value;
}

export async function startAliasRelay(
  target: string,
  send: typeof fetch = fetch,
  /**
   * Runs before each request is forwarded, so aliases and owner scope are current. If it throws, the
   * request is not forwarded: the relay answers 502 rather than route by stale state.
   */
  before: () => Promise<void> = () => Promise.resolve()
): Promise<AliasRelay> {
  let toReal: [string, string][] = [];
  let toAlias: [string, string][] = [];
  let relayOrigin = "";
  let ownerBearer = "";
  let ownerParams: [string, string][] = [];
  const targetOrigin = new URL(target).origin;

  const server: Server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", async () => {
      try {
        await before();
        let url = replaceAll(incoming.url ?? "/", toReal);
        if (ownerBearer && incoming.headers.authorization === `Bearer ${ownerBearer}`) {
          const parsed = new URL(url, targetOrigin);
          for (const [name, value] of ownerParams) {
            if (!parsed.searchParams.has(name)) {
              parsed.searchParams.set(name, value);
            }
          }
          url = `${parsed.pathname}${parsed.search}`;
        }
        const headers = new Headers();
        for (const [name, value] of Object.entries(incoming.headers)) {
          if (!DROPPED_REQUEST_HEADERS.has(name) && value !== undefined) {
            headers.set(name, replaceAll(Array.isArray(value) ? value.join(", ") : value, toReal));
          }
        }
        const method = incoming.method ?? "GET";
        const body = ["GET", "HEAD"].includes(method) ? undefined : Buffer.concat(chunks);
        const response = await send(`${targetOrigin}${url}`, {
          method,
          headers,
          redirect: "manual",
          ...(body ? { body } : {}),
        });
        const outgoingHeaders: Record<string, string> = {};
        response.headers.forEach((value, name) => {
          if (DROPPED_RESPONSE_HEADERS.has(name)) {
            return;
          }
          const rewrite = REWRITTEN_HEADERS.includes(name as (typeof REWRITTEN_HEADERS)[number]);
          outgoingHeaders[name] = rewrite ? replaceAll(value, [...toAlias, [targetOrigin, relayOrigin]]) : value;
        });
        const bytes = Buffer.from(await response.arrayBuffer());
        const rewriteBody = (raw: Buffer): Buffer => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(raw.toString("utf8"));
          } catch {
            return raw;
          }
          const rewriteUrl = (text: string) => replaceAll(text, [...toAlias, [targetOrigin, relayOrigin]]);
          return Buffer.from(JSON.stringify(rewriteEnvelope(parsed, rewriteUrl, (text) => replaceAll(text, toAlias))));
        };
        const type = response.headers.get("content-type") ?? "";
        const payload =
          JSON_TYPE.test(type) && !BLOB_ROUTE.test(incoming.url?.split("?")[0] ?? "") ? rewriteBody(bytes) : bytes;
        outgoingHeaders["content-length"] = String(payload.length);
        outgoing.writeHead(response.status, outgoingHeaders);
        outgoing.end(payload);
      } catch (error) {
        outgoing.writeHead(502, { "content-type": "text/plain" });
        outgoing.end(`relay did not forward the request: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  relayOrigin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin: relayOrigin,
    setOwnerDefaults(bearer, params) {
      ownerBearer = bearer;
      ownerParams = Object.entries(params);
    },
    reset() {
      toReal = [];
      toAlias = [];
      ownerBearer = "";
      ownerParams = [];
    },
    setAliases(aliases) {
      const entries = Object.entries(aliases);
      for (const [alias, real] of entries) {
        if (real.length < 12) {
          throw new Error(`The product handle for ${alias} is too short to alias safely: ${real}`);
        }
      }
      toReal = entries.map(([alias, real]) => [alias, real]);
      toAlias = entries.map(([alias, real]) => [real, alias]);
    },
    stop: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
