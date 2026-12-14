// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Resources-family fixture helpers for tests that edit or proxy stand-in traffic.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { ResourcesFamily } from "../../src/harness/families/resources.ts";
import { closeLoopback, listenLoopback } from "../../src/harness/loopback.ts";
import type { startResourceStandIn } from "../../src/harness/standins/resources.ts";
import { startResourceStandIn as startResources } from "../../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../../src/tests/resource-family.ts";
import type { Answer, Edit, Exchange } from "./edit-proxy.ts";
import { startEditProxy } from "./edit-proxy.ts";

export interface FrontEdit {
  /** Rewrites a forwarded reply body; the URL is the stand-in URL that was asked. */
  readonly reply?: (body: string, url: URL, authorization: string) => string;
  /** Answers the request itself; undefined forwards it to the stand-in. */
  readonly request?: (url: URL, method: string, authorization: string) => Response | undefined;
}

/** Forwards to the stand-in, letting a test change a request or a reply on the way. */
export async function resourceFront(peer: Awaited<ReturnType<typeof startResourceStandIn>>, edit: FrontEdit) {
  const { origin } = new URL(peer.queryBase);
  const server = createServer(async (incoming, outgoing) => {
    const url = new URL(incoming.url ?? "/", origin);
    const authorization = incoming.headers.authorization ?? "";
    const refused = edit.request?.(url, incoming.method ?? "GET", authorization);
    if (refused) {
      outgoing.writeHead(refused.status, { "content-type": refused.headers.get("content-type") ?? "application/json" });
      outgoing.end(await refused.text());
      return;
    }
    const forwarded = await fetch(url, { method: incoming.method ?? "GET", headers: { authorization } });
    const upstream = await forwarded.text();
    const edited = edit.reply ? edit.reply(upstream, url, authorization) : upstream;
    const body = edited.replaceAll(origin, `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    // The reply keeps the stand-in's headers (Request-Id, PDPP-Version, Cache-Control) except the hop-by-hop ones and
    // the length of the body this front may have edited.
    const kept = [...forwarded.headers].filter(
      // A HEAD reply's Content-Length describes the GET representation, not an edited body, so it is kept.
      ([name]) =>
        !["content-length", "transfer-encoding", "connection"].includes(name) ||
        (incoming.method === "HEAD" && name === "content-length")
    );
    outgoing.writeHead(forwarded.status, Object.fromEntries(kept));
    outgoing.end(body);
  });
  const { port } = await listenLoopback(server);
  return {
    family: { ...peer, queryBase: `http://127.0.0.1:${port}/v1`, resource: `http://127.0.0.1:${port}` },
    close: () => closeLoopback(server),
  };
}

export const byId = (id: string) => {
  const found = RESOURCE_CASES.find(({ requirements }) => requirements[0]?.id === id);
  assert.ok(found, id);
  return found;
};

/** The stand-in behind a front that a test edits, and the family a case reads through it. */
export async function behind(
  edit: Edit | ((peer: ResourcesFamily) => Edit),
  judge: (family: ResourcesFamily, peer: ResourcesFamily) => Promise<void>
) {
  const peer = await startResources();
  const front = await startEditProxy(peer.queryBase, typeof edit === "function" ? edit(peer) : edit);
  try {
    // A reread the case opens (for example a replay after an expired cursor) goes through the same edit, as a real
    // product would answer every connection the same way.
    const reopen = peer.openRecordReads;
    const family: ResourcesFamily = {
      ...peer,
      queryBase: `${front.origin}/v1`,
      resource: front.origin,
      ...(reopen && {
        openRecordReads: async () => {
          const fresh = await reopen();
          const again = await startEditProxy(
            fresh.family.queryBase,
            typeof edit === "function" ? edit(fresh.family) : edit
          );
          return {
            family: { ...fresh.family, queryBase: `${again.origin}/v1`, resource: again.origin },
            close: async () => {
              await again.close();
              await fresh.close();
            },
          };
        },
      }),
    };
    await judge(family, peer);
  } finally {
    await front.close();
    await peer.close();
  }
}

export const json = (answer: Answer, body: unknown): Answer => ({ ...answer, body: JSON.stringify(body) });
export const parsed = (answer: Answer): Record<string, unknown> => {
  try {
    return JSON.parse(answer.body) as Record<string, unknown>;
  } catch {
    return {};
  }
};
export const rowsOf = (body: Record<string, unknown>): Record<string, unknown>[] =>
  Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : [];
export const sinceOf = (exchange: Exchange) => exchange.url.searchParams.get("changes_since");
export const beginsSync = (exchange: Exchange) => sinceOf(exchange) === "beginning";
export const bearer = (exchange: Exchange) => exchange.headers.authorization?.replace("Bearer ", "");
