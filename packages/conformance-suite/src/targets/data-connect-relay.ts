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
// It changes nothing else. Only JSON and text responses and the `Link`/`Location` headers are
// rewritten; blob bytes and every status code pass through untouched. Every alias is a plain
// string replacement, so the product's handles must be long enough not to occur by chance; the
// adapter checks that when it registers an alias.

import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const REWRITTEN_TYPES = /json|text\//iu;
const REWRITTEN_HEADERS = ["link", "location"] as const;
const DROPPED_RESPONSE_HEADERS = new Set(["content-encoding", "content-length", "transfer-encoding", "connection"]);
const DROPPED_REQUEST_HEADERS = new Set(["host", "connection", "content-length", "transfer-encoding"]);

export interface AliasRelay {
  /** Origin the cases use in place of the product's resource server origin. */
  readonly origin: string;
  /** Replace the alias table: alias -> the product's real handle. */
  setAliases: (aliases: Readonly<Record<string, string>>) => void;
  /**
   * Query parameters the product requires on an owner's reads (its deployment-specific owner scope),
   * added to a request that carries this bearer and lacks them. The cases know no such parameters.
   */
  setOwnerDefaults: (bearer: string, params: Readonly<Record<string, string>>) => void;
  /** Forget every alias and owner default, so no request is routed by a case that has ended. */
  reset: () => void;
  stop: () => Promise<void>;
}

function replaceAll(text: string, pairs: readonly (readonly [string, string])[]): string {
  return pairs.reduce((value, [from, to]) => (from ? value.split(from).join(to) : value), text);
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
        const type = response.headers.get("content-type") ?? "";
        const payload = REWRITTEN_TYPES.test(type)
          ? Buffer.from(replaceAll(bytes.toString("utf8"), [...toAlias, [targetOrigin, relayOrigin]]))
          : bytes;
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
