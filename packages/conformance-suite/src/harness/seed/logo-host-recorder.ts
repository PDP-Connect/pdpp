// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A listener the run owns on a loopback address, named as the logo host of a client's logo_uri. It answers nothing: it
// only counts the connections made to it, so "the consent page and the product made no request for the client's logo"
// is a record, not an assumption. The product and the page's browser run where this address is reachable, so a request from either reaches it.
// It stands in for no product behaviour.

import { mkdirSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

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
  /** When the listener began listening (ISO-8601); undefined before `origin()` was first awaited. */
  startedAt(): string | undefined;
  /**
   * The positive control: one loopback connection from the run to the listener, outside the page window.
   * Resolves with the connections the listener counted for it (1 for a listener that hears).
   */
  control(): Promise<{ readonly at: string; readonly hits: number }>;
  /** Writes the full log to `<dir>/logo-host-listener.json` and returns the path; undefined when there is no directory. */
  writeArtifact(directory: string | undefined, record: unknown): string | undefined;
  close(): Promise<void>;
}

export function startLogoHostRecorder(): LogoHostRecorder {
  let hits = 0;
  const log: LogoHostConnection[] = [];
  let startedAt: string | undefined;
  const sockets = new Set<Socket>();
  let listening: Promise<string> | undefined;
  let server: Server | undefined;
  return {
    origin() {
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
          startedAt = new Date().toISOString();
          server?.unref();
          const address = server?.address();
          resolve(`https://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`);
        });
      });
      return listening;
    },
    hits: () => hits,
    connections: () => log,
    startedAt: () => startedAt,
    async control() {
      const origin = await this.origin();
      const before = hits;
      const sent = new Date().toISOString();
      // The recorder observes TCP accepts, not HTTP requests. Use one bounded connection to the same listener
      // without depending on the fetch client's port policy, proxy, or TLS negotiation.
      await new Promise<void>((resolve) => {
        const socket = createConnection({ host: "127.0.0.1", port: Number(new URL(origin).port) });
        socket.setTimeout(5000, () => socket.destroy());
        socket.on("error", () => undefined);
        socket.once("close", () => resolve());
      });
      // The control's time is when the listener heard it, not when the fetch was sent.
      const heard = hits > before ? log[log.length - 1]?.at : undefined;
      return { at: heard ?? sent, hits: hits - before };
    },
    writeArtifact(directory, record) {
      if (!directory) {
        return undefined;
      }
      mkdirSync(directory, { recursive: true });
      const path = join(directory, "logo-host-listener.json");
      writeFileSync(path, `${JSON.stringify({ ...(record as object), startedAt, connections: log }, null, 2)}\n`);
      return path;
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
