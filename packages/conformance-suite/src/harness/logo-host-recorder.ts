// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A listener the run owns on a loopback address, named as the logo host of a client's logo_uri. It answers nothing: it
// only counts the connections made to it, so "the consent page and the product made no request for the client's logo"
// is a record, not an assumption. The product and the page's browser run on the same machine as the run, so a request
// from either reaches this address. It stands in for no product behaviour. (Ported from the earlier code adapter's
// logo host recorder; the kit declares no part of it.)

import { createConnection, createServer, type Server, type Socket } from "node:net";

/** One connection the listener accepted. */
export interface LogoHostConnection {
  readonly at: string;
  readonly peerPort: number | undefined;
}

export interface LogoHostRecorder {
  /** The https origin a client names as its logo host (https is what client_display validation accepts). */
  origin(): Promise<string>;
  /** Connections accepted so far. */
  hits(): number;
  /** Every connection accepted so far, in order, with its time. */
  connections(): readonly LogoHostConnection[];
  /**
   * The positive control: one TCP connection from the run, outside the page window. Only the listener's count matters.
   */
  control(): Promise<{ readonly at: string; readonly hits: number }>;
  close(): Promise<void>;
}

/** A recorder count is attributable only across a stable observation window. */
export function witnessedLogoHostHits(before: string | undefined, after: string | undefined, count: number): number | undefined {
  return before !== undefined && before === after ? count : undefined;
}

export function startLogoHostRecorder(): LogoHostRecorder {
  let hits = 0;
  const log: LogoHostConnection[] = [];
  const sockets = new Set<Socket>();
  let listening: Promise<string> | undefined;
  let server: Server | undefined;
  const origin = (): Promise<string> => {
    listening ??= new Promise<string>((resolve, reject) => {
      server = createServer((socket) => {
        hits += 1;
        log.push({ at: new Date().toISOString(), peerPort: socket.remotePort });
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        socket.on("error", () => undefined);
        socket.destroy();
      });
      server.on("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server?.unref();
        const address = server?.address();
        resolve(`https://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`);
      });
    });
    return listening;
  };
  return {
    origin,
    hits: () => hits,
    connections: () => log,
    async control() {
      const bound = await origin();
      const before = hits;
      const sent = new Date().toISOString();
      await new Promise<void>((resolve) => {
        const socket = createConnection({ host: "127.0.0.1", port: Number(new URL(bound).port) });
        socket.setTimeout(5000, () => socket.destroy());
        socket.on("error", () => undefined);
        socket.once("close", () => resolve());
      });
      // The control's time is when the listener heard the connection.
      const heard = hits > before ? log.at(-1)?.at : undefined;
      return { at: heard ?? sent, hits: hits - before };
    },
    async close() {
      for (const socket of sockets) {
        socket.destroy();
      }
      const open = server;
      if (open?.listening) {
        await new Promise<void>((resolve) => open.close(() => resolve()));
      }
    },
  };
}
