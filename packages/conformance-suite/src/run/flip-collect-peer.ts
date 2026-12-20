// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The upstream peer of a collection run (contract section 4.10). The suite serves the kit's recorded responses on a
// listener it owns and writes down exactly what it served: every request, the status it answered, the bytes it sent and
// when. The comparison afterwards reads this record, never what the runtime says it fetched.
//
// A fault run uses the same inputs and breaks the answer at the HTTP layer: an error status, a rate limit, a dropped
// connection or a truncated page. The runtime is judged on how it signals that (flip-collect-executor.ts).
//
// The input layout is a row the contract leaves open (C5). This peer reads it one way: the path of a file under the
// inputs folder, relative, is the path the peer answers. `calendar.ics` answers `GET /calendar.ics`; `a/b.json` answers
// `GET /a/b.json`. A query string is ignored. A path with no file answers 404 and is written down as such.

import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join } from "node:path";

export const FAULTS = ["error-status", "rate-limit", "dropped-connection", "truncated-page"] as const;
export type Fault = (typeof FAULTS)[number];

/** What a fault does to an answer, in words, for the result folder. */
export const FAULT_TEXT: Readonly<Record<Fault, string>> = {
  "error-status": "every request is answered 503",
  "rate-limit": "every request is answered 429 with Retry-After",
  "dropped-connection": "the connection is closed before any answer",
  "truncated-page": "the answer promises the whole file and stops after half of it",
};

const MAX_TOTAL = 64 * 1024 * 1024;
const TYPES: Readonly<Record<string, string>> = {
  ".csv": "text/csv",
  ".html": "text/html; charset=utf-8",
  ".ics": "text/calendar; charset=utf-8",
  ".json": "application/json",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
};

export interface Served {
  /** Milliseconds since the peer started. */
  readonly atMs: number;
  /** The bytes the peer wrote to the socket as the body (a truncated answer: the part it sent). */
  readonly body: Buffer;
  readonly fault?: Fault;
  readonly method: string;
  readonly path: string;
  readonly sha256: string;
  readonly status: number | "dropped";
}

export interface UpstreamPeer {
  readonly close: () => Promise<void>;
  /** Everything the peer answered so far, in order. */
  readonly served: () => readonly Served[];
  /** `http://127.0.0.1:<port>`, no trailing slash. */
  readonly url: string;
}

/** The files of the inputs folder by the path they are served at. A link, a special file or an over-large folder is refused. */
export function loadInputs(directory: string): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  let total = 0;
  const walk = (folder: string, prefix: string) => {
    for (const name of readdirSync(folder).sort()) {
      const path = join(folder, name);
      const info = lstatSync(path);
      if (info.isSymbolicLink()) {
        throw new Error(`the inputs folder holds a link (${prefix}${name}); a recorded input is a plain file`);
      }
      if (info.isDirectory()) {
        walk(path, `${prefix}${name}/`);
      } else if (info.isFile()) {
        total += info.size;
        if (total > MAX_TOTAL) {
          throw new Error("the inputs folder holds more than 64 MiB");
        }
        files.set(`/${prefix}${name}`, readFileSync(path));
      } else {
        throw new Error(`the inputs folder holds a file that is neither plain nor a folder (${prefix}${name})`);
      }
    }
  };
  walk(directory, "");
  return files;
}

const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** Start a peer for one run. With `fault`, every answer is broken the way the fault says. */
export async function startUpstreamPeer(inputs: ReadonlyMap<string, Buffer>, fault?: Fault): Promise<UpstreamPeer> {
  const started = Date.now();
  const served: Served[] = [];
  const sockets = new Set<import("node:net").Socket>();
  const write = (request: IncomingMessage, response: ServerResponse, path: string) => {
    const note = (status: Served["status"], body: Buffer) =>
      served.push({ atMs: Date.now() - started, body, method: request.method ?? "GET", path, sha256: digest(body), status, ...(fault && { fault }) });
    if (fault === "dropped-connection") {
      note("dropped", Buffer.alloc(0));
      request.socket.destroy();
      return;
    }
    if (fault === "error-status") {
      const body = Buffer.from("upstream fault\n");
      note(503, body);
      response.writeHead(503, { "content-type": "text/plain", "content-length": body.length }).end(body);
      return;
    }
    if (fault === "rate-limit") {
      const body = Buffer.from("rate limited\n");
      note(429, body);
      response.writeHead(429, { "content-type": "text/plain", "content-length": body.length, "retry-after": "1" }).end(body);
      return;
    }
    const file = request.method === "GET" || request.method === "HEAD" ? inputs.get(path) : undefined;
    if (!file) {
      const body = Buffer.from("not found\n");
      note(404, body);
      response.writeHead(404, { "content-type": "text/plain", "content-length": body.length }).end(body);
      return;
    }
    const headers = { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "content-length": file.length };
    if (fault === "truncated-page") {
      const part = file.subarray(0, Math.max(1, Math.floor(file.length / 2)));
      note(200, part);
      response.writeHead(200, headers);
      response.write(part, () => request.socket.destroy());
      return;
    }
    note(200, request.method === "HEAD" ? Buffer.alloc(0) : file);
    response.writeHead(200, headers).end(request.method === "HEAD" ? undefined : file);
  };
  const server: Server = createServer((request, response) => {
    let path: string;
    try {
      path = decodeURIComponent(new URL(request.url ?? "/", "http://peer.invalid").pathname);
    } catch {
      path = "/\u0000";
    }
    write(request, response, path);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    served: () => served,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        server.close(() => resolve());
      }),
  };
}
