// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The AS-52 measurement: a request that names a source the deployment has not accepted must not make the server retrieve
// a declaration from the authority it names, and must not make the server accept that authority (Core 934, 1224).
//
// Vana's server publishes no retrieval audit and no route that lists the accepted declarations, so the run supplies both
// sides of the measurement itself:
//
//   Canary    The request names a source whose authority and declaration address are a TCP listener this process
//             opens (127.0.0.1, an ephemeral port). A server that retrieved the declaration, or fetched anything from
//             the named authority, would connect to it. The listener hears connections whatever protocol they speak.
//   Control   Each snapshot makes one connection of its own and reports it, so the suite can tell a listener that
//             cannot hear (control count 0) from one that heard nothing because nothing came.
//   Accepted  The server's own unauthenticated answer to `GET /pdpp/connections?source_id=<source>`: 404 "Source
//             declaration not found" for a source it has not accepted (packages/server/src/routes/pdpp-connections.ts,
//             answered before any credential check), any other status for one it holds.
//
// Limit, stated so a pass is not over-read: the listener is on a loopback address. A server whose network policy refused
// private addresses before connecting would also leave it silent. Vana has no retrieval at all
// (vana-ps-inapplicable.ts, NO_DECLARATION_RETRIEVAL), so for this target the silence is the whole answer; the
// control, the named request and the accepted-source probe are still the ordinary routes.

import { connect, createServer, type Server } from "node:net";
import type { DeclarationActivity, SelectionFixture } from "@pdpp/conformance-suite";

type Fetch = typeof fetch;

export interface RetrievalCanary {
  /** The source id the request names: an `https` URL at the listener. */
  readonly source: () => Promise<string>;
  /** The trust-record and retrieval snapshot the suite reads before and after the request. */
  readonly activity: () => Promise<DeclarationActivity>;
  readonly close: () => Promise<void>;
}

const HOST = "127.0.0.1";
const CONTROL_WAIT_MS = 2000;

export function createRetrievalCanary(options: { readonly baseUrl: string; readonly http?: Fetch }): RetrievalCanary {
  const http = options.http ?? fetch;
  let listening: Promise<{ readonly server: Server; readonly port: number }> | undefined;
  /** Every connection the listener has accepted, by the peer's port. */
  const heard: number[] = [];
  /** The peer ports this process used for its own control connections. */
  const control = new Set<number>();

  const listener = () =>
    (listening ??= new Promise((resolve, reject) => {
      const server = createServer((socket) => {
        heard.push(socket.remotePort ?? -1);
        socket.on("error", () => {});
        socket.destroy();
      });
      server.unref();
      server.once("error", reject);
      server.listen(0, HOST, () => {
        const address = server.address();
        if (address && typeof address === "object") {
          resolve({ server, port: address.port });
        } else {
          reject(new Error("the retrieval canary listener has no address"));
        }
      });
    }));

  const origin = async () => `https://${HOST}:${(await listener()).port}`;
  const source = async () => `${await origin()}/source/named-by-request-only`;

  /** One connection of the run's own; how many connections the listener registered from it. */
  async function controlHits(port: number): Promise<number> {
    const client = connect({ host: HOST, port });
    client.on("error", () => {});
    try {
      const peer = await new Promise<number>((resolve, reject) => {
        client.once("connect", () => resolve(client.localPort ?? -1));
        client.once("error", reject);
      });
      control.add(peer);
      const deadline = Date.now() + CONTROL_WAIT_MS;
      while (!heard.includes(peer) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return heard.filter((remote) => remote === peer).length;
    } finally {
      client.destroy();
    }
  }

  async function acceptedFor(named: string): Promise<string[]> {
    const answer = await http(`${options.baseUrl}/pdpp/connections?source_id=${encodeURIComponent(named)}`, {
      method: "GET",
      redirect: "error",
    });
    await answer.arrayBuffer();
    return answer.status === 404 ? [] : [named];
  }

  return {
    source,
    async activity() {
      const { port } = await listener();
      const named = await source();
      const controlCount = await controlHits(port);
      const accepted = await acceptedFor(named);
      const retrievals = heard.filter((remote) => !control.has(remote)).map(() => `${originOf(port)}/`);
      return { accepted, retrievals, listener: { controlHits: controlCount } };
    },
    async close() {
      if (!listening) {
        return;
      }
      const { server } = await listening;
      listening = undefined;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const originOf = (port: number) => `https://${HOST}:${port}`;

/** Adds the canary's two members to the selection fixture, unless the fixture already has its own retrieval audit. */
export function withRetrievalCanary(
  fixture: () => Promise<SelectionFixture | null>,
  canary: RetrievalCanary
): () => Promise<SelectionFixture | null> {
  return async () => {
    const base = await fixture();
    if (!base || base.declarationActivity) {
      return base;
    }
    return { ...base, declarationActivity: canary.activity, unacceptedSource: canary.source };
  };
}
