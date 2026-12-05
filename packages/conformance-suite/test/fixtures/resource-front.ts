// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A front for the resource stand-in that lets a test change a request or a reply on the way, as a defective target would.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { startResourceStandIn } from "../../src/harness/standins/resources.ts";

export interface FrontEdit {
  /** Answers the request itself; undefined forwards it to the stand-in. */
  readonly request?: (url: URL, method: string, authorization: string) => Response | undefined;
  /** Rewrites a forwarded reply body; the URL is the stand-in URL that was asked. */
  readonly reply?: (body: string, url: URL, authorization: string) => string;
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
    outgoing.writeHead(forwarded.status, {
      "content-type": forwarded.headers.get("content-type") ?? "application/json",
    });
    outgoing.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    family: { ...peer, queryBase: `http://127.0.0.1:${port}/v1`, resource: `http://127.0.0.1:${port}` },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
