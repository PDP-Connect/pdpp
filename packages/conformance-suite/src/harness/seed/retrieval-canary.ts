// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The AS-52 measurement for a product with no retrieval audit of its own: a request that names a source the product has not
// accepted must not make it retrieve a declaration from the authority the request names, nor accept that authority.
//
//   Canary    The request names a source whose authority is a TCP listener the run opens (127.0.0.1, an ephemeral port). A
//             product that connected to the named authority would connect to it. The listener hears any protocol.
//   Control   Each snapshot makes one connection of its own and reports it, so a listener that cannot hear (control count 0)
//             is told from one that heard nothing because nothing came.
//   Accepted  The product's own answer on the kit's `sourceAcceptance` route for the named source (404: not accepted).
//
// Stated so a pass is not over-read: the listener is on a loopback address, and a product whose network policy refused
// private addresses before connecting would also leave it silent.

import { connect, createServer, type Server } from "node:net";
import type { DeclarationActivity } from "../selection-fixture.ts";

const HOST = "127.0.0.1";
const CONTROL_WAIT_MS = 2000;

export interface RetrievalCanary {
  readonly activity: () => Promise<DeclarationActivity>;
  readonly close: () => Promise<void>;
  /** The source id the request names: an `https` URL at the listener. */
  readonly source: () => Promise<string>;
}

/** `accepted(source)` is the product's answer on its acceptance route: true when it holds an accepted declaration for it. */
export function createRetrievalCanary(accepted: (source: string) => Promise<boolean>): RetrievalCanary {
  let listening: Promise<{ readonly server: Server; readonly port: number }> | undefined;
  const heard: number[] = [];
  const control = new Set<number>();
  const listener = () =>
    (listening ??= new Promise((resolve, reject) => {
      const server = createServer((socket) => {
        heard.push(socket.remotePort ?? -1);
        socket.on("error", () => undefined);
        socket.destroy();
      });
      server.unref();
      server.once("error", reject);
      server.listen(0, HOST, () => {
        const address = server.address();
        if (address && typeof address === "object") resolve({ server, port: address.port });
        else reject(new Error("the retrieval canary listener has no address"));
      });
    }));
  const source = async () => `https://${HOST}:${(await listener()).port}/source/named-by-request-only`;

  async function controlHits(port: number): Promise<number> {
    const client = connect({ host: HOST, port });
    client.on("error", () => undefined);
    try {
      const peer = await new Promise<number>((resolve, reject) => {
        client.once("connect", () => resolve(client.localPort ?? -1));
        client.once("error", reject);
      });
      control.add(peer);
      const deadline = Date.now() + CONTROL_WAIT_MS;
      while (!heard.includes(peer) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
      return heard.filter((remote) => remote === peer).length;
    } finally {
      client.destroy();
    }
  }

  return {
    source,
    async activity() {
      const { port } = await listener();
      const named = await source();
      const hits = await controlHits(port);
      const isAccepted = await accepted(named);
      const retrievals = heard.filter((remote) => !control.has(remote)).map(() => `https://${HOST}:${port}/`);
      return { accepted: isAccepted ? [named] : [], retrievals, listener: { controlHits: hits } };
    },
    async close() {
      if (!listening) return;
      const { server } = await listening;
      listening = undefined;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
