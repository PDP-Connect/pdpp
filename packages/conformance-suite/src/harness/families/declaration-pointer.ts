// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Does the product fetch a source declaration somebody names by URL (Core 942)? The kit names the requests in which a
// client or operator could name one (`declarationPointerProbe.requests`); the suite sends each with an address it
// listens on itself, and counts what reaches that address beside a connection of its own, so a listener that heard
// nothing is one that can hear.

import { connect, createServer } from "node:net";
import type { KitRun } from "../kit/kit-config.ts";
import { baseValues, routeContext } from "../kit/kit-config.ts";
import { callRoute } from "../kit/route-template.ts";
import type { DeclarationPointerProbe } from "../selection-fixture.ts";

/** How long a product is given to fetch after it has answered; a fetch in the background arrives within this. */
const SETTLE_MS = 2000;

export function declarationPointerProbeFromKit(run: KitRun, client: () => { readonly id: string; readonly redirectUri: string }) {
  const declared = run.parameters.declarationPointerProbe;
  if (!declared?.requests.length) return undefined;
  return async (): Promise<DeclarationPointerProbe | null> => {
    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      socket.on("error", () => undefined);
      socket.destroy();
    });
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (address === null || typeof address === "string") return null;
      const url = `https://127.0.0.1:${address.port}/declaration.json`;
      await new Promise<void>((resolve, reject) => {
        const own = connect(address.port, "127.0.0.1");
        own.once("error", reject).once("close", () => resolve());
      });
      const controlHits = connections;
      const requests: DeclarationPointerProbe["requests"][number][] = [];
      for (const { carrier, route } of declared.requests) {
        const { id: clientId, redirectUri } = client();
        // biome-ignore lint/performance/noAwaitInLoops: one request at a time, each answered before the next.
        const sent = await callRoute(route, { ...baseValues(run), clientId, redirectUri, declarationUrl: url }, routeContext(run));
        requests.push({ carrier, method: route.method, path: new URL(sent.url).pathname, status: sent.reply.status, answer: sent.reply.text.slice(0, 200) });
      }
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      return { controlHits, fetches: connections - controlHits, requests, url };
    } finally {
      server.close();
    }
  };
}
