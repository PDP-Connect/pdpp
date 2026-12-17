// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A forwarding proxy for a throwaway server. It touches no product code and none of the product's stored data.
// It copies each request to the upstream server and each answer back to the caller (bodies whole; hop-by-hop fields
// dropped; a length is added when the body was chunked), and keeps a record of both. `receivedAt` is ingress only;
// `forwardedAt` is set once the upstream began to answer. It never answers for the product: every status a case reads is the product's own.
//
// `hold` pauses the next matching request after it arrives at the proxy and before it is forwarded, so a case can
// act through an ordinary route while that request is still undecided. `release` forwards it unchanged, and `written`
// settles once its bytes were handed to the upstream connection, so a caller can time an act from that point.
//
// `cutOver` ends the upstream's current generation (a restart stops one process and starts another at the same
// address). A request that arrived before the cut and is not yet answered is never answered: a held one is not
// forwarded, an in-flight one is cancelled, and neither gets a status. So no answer is credited across a restart.

import { type ClientRequest, createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedExchange {
  readonly id: number;
  readonly method: string;
  readonly path: string;
  readonly requestHeaders: IncomingHttpHeaders;
  readonly requestBody: Buffer;
  /** When the request reached the proxy. This is ingress only: it says nothing about the server having seen it. */
  readonly receivedAt: number;
  /** The upstream generation the request arrived in. Only that generation's process can answer it. */
  readonly generation: number;
  /** Absent until the upstream accepted the request (its answer began). A request that never reached it has none. */
  readonly forwardedAt?: number;
  /** Absent until the upstream answered. */
  readonly status?: number;
  readonly responseHeaders?: IncomingHttpHeaders;
  readonly responseBody?: Buffer;
  readonly respondedAt?: number;
}

export interface RequestHold {
  /** True when a matching request arrived within the bound, false when none did. */
  readonly started: Promise<boolean>;
  readonly release: () => Promise<void>;
  /**
   * True once the released request was written whole to the upstream connection (its bytes handed to the server's
   * socket), false if it was never forwarded or the upstream failed before that.
   */
  readonly written: Promise<boolean>;
}

export interface RecordingProxy {
  readonly url: string;
  /** The origin the proxy now forwards to: the server itself, not the proxy. A caller that must not wait on this process's own event loop reads there. */
  readonly upstream: () => string;
  readonly exchanges: () => readonly RecordedExchange[];
  readonly hold: (match: (request: Pick<RecordedExchange, "method" | "path" | "requestBody"> & {
    /** The raw `[name, value, ...]` the proxy would send on: hop-by-hop fields dropped, length added. */
    readonly forwardedHeaders: readonly string[];
  }) => boolean, waitMs?: number) => RequestHold;
  /**
   * Run `hook` once the product has answered the next request `match` selects, before the answer is passed on. The hook
   * says whether the answer then goes to the caller ("relay") or is dropped ("drop": the caller's connection is cut with
   * no status, as when the process behind it died). The product's answer is never edited. One-shot; `done` is true once
   * the hook ran, false if it was disarmed or the proxy closed first.
   */
  readonly afterNextAnswer: (
    match: Parameters<RecordingProxy["hold"]>[0],
    hook: (answer: { readonly status: number }) => Promise<"relay" | "drop">,
  ) => { readonly done: Promise<boolean>; readonly disarm: () => void };
  /** End the current upstream generation; see the header. */
  readonly cutOver: () => void;
  /** Stop listening, cancel every held and in-flight request, and settle every armed hold as not started. */
  readonly close: () => Promise<void>;
}

interface Pending {
  readonly match: Parameters<RecordingProxy["hold"]>[0];
  readonly arrived: (forward: () => Promise<boolean>) => void;
  readonly cancel: () => void;
}

// Hop-by-hop fields (RFC 9110 section 7.6.1) belong to one connection, so a transparent proxy does not pass them on.
// The fields a Connection header names are hop-by-hop too. Content-Length is set again from the buffered body.
const HOP_BY_HOP = new Set([
  "connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer",
  "transfer-encoding", "upgrade",
]);

/**
 * Raw `[name, value, name, value, ...]` as received: duplicate fields stay separate and each name keeps its case.
 * Hop-by-hop fields are dropped. The body was buffered whole, so a chunked message goes on with its length instead.
 */
export function forwardableRawHeaders(raw: readonly string[], bodyLength: number): string[] {
  const named = new Set<string>();
  for (let i = 0; i + 1 < raw.length; i += 2)
    if (raw[i]!.toLowerCase() === "connection")
      for (const token of raw[i + 1]!.split(",")) named.add(token.trim().toLowerCase());
  const out: string[] = [];
  let hasLength = false;
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const name = raw[i]!;
    const key = name.toLowerCase();
    if (HOP_BY_HOP.has(key) || named.has(key)) continue;
    if (key === "content-length") hasLength = true;
    out.push(name, raw[i + 1]!);
  }
  if (!hasLength && bodyLength > 0) out.push("Content-Length", String(bodyLength));
  return out;
}

/** The upstream may be named after the proxy starts: the proxy is up before the server it fronts has a port. */
export async function startRecordingProxy(upstream: string | (() => string), port = 0): Promise<RecordingProxy> {
  const log: RecordedExchange[] = [];
  const pending: Pending[] = [];
  interface AfterAnswer {
    readonly match: Parameters<RecordingProxy["hold"]>[0];
    readonly hook: (answer: { readonly status: number }) => Promise<"relay" | "drop">;
    readonly settle: (ran: boolean) => void;
  }
  const afterAnswers: AfterAnswer[] = [];
  /** Requests sent upstream and not yet answered, with the generation each belongs to. */
  const inFlight = new Map<ClientRequest, number>();
  let nextId = 0;
  let generation = 0;
  let closed = false;

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      const id = nextId++;
      const method = req.method ?? "GET";
      const path = req.url ?? "/";
      const entry: { -readonly [K in keyof RecordedExchange]: RecordedExchange[K] } = {
        id, method, path, requestHeaders: req.headers, requestBody: body, receivedAt: Date.now(), generation,
      };
      log.push(entry);
      // The next matching request carries its after-answer hook with it, so the order of arrival decides which one.
      const view = { method, path, forwardedHeaders: forwardableRawHeaders(req.rawHeaders, body.length), requestBody: body };
      const afterAt = afterAnswers.findIndex((armed) => armed.match(view));
      const after = afterAt === -1 ? undefined : afterAnswers.splice(afterAt, 1)[0];
      // Settles true once the request was written whole to the upstream connection, false if it never was.
      const forward = (): Promise<boolean> => {
        // After close, or once its generation was cut over, the request fails alone with no status.
        if (closed || entry.generation !== generation) { res.destroy(); return Promise.resolve(false); }
        // A request that reaches the proxy before the server it fronts is named fails alone; the proxy stays up.
        let target: URL;
        try { target = new URL(typeof upstream === "string" ? upstream : upstream()); } catch { res.destroy(); return Promise.resolve(false); }
        const out = httpRequest(
          { host: target.hostname, port: target.port, method, path, headers: forwardableRawHeaders(req.rawHeaders, body.length) },
          (answer) => {
            entry.forwardedAt ??= Date.now();
            const parts: Buffer[] = [];
            answer.on("data", (chunk: Buffer) => parts.push(chunk));
            answer.on("error", () => { res.destroy(); });
            answer.on("end", () => {
              inFlight.delete(out);
              // An answer cut short (its process stopped mid-response) is no answer.
              if (!answer.complete) { res.destroy(); return; }
              const payload = Buffer.concat(parts);
              entry.status = answer.statusCode ?? 502;
              entry.responseHeaders = answer.headers;
              entry.responseBody = payload;
              entry.respondedAt = Date.now();
              const relay = () => {
                res.writeHead(answer.statusCode ?? 502, forwardableRawHeaders(answer.rawHeaders, payload.length));
                res.end(payload);
              };
              if (!after) { relay(); return; }
              // The product has answered. What the hook does next (stop a process, release a mount) happens before
              // the caller sees anything, so the caller cannot act on the answer first.
              after.hook({ status: entry.status }).then(
                (verdict) => { after.settle(true); if (verdict === "drop") res.destroy(); else relay(); },
                () => { after.settle(true); res.destroy(); },
              );
            });
          },
        );
        inFlight.set(out, entry.generation);
        return new Promise<boolean>((written) => {
          out.on("error", () => { inFlight.delete(out); res.destroy(); written(false); });
          out.end(body, () => written(true));
        });
      };
      const index = pending.findIndex((hold) => hold.match({ method, path, forwardedHeaders: forwardableRawHeaders(req.rawHeaders, body.length), requestBody: body }));
      if (index === -1) { void forward(); return; }
      const [hold] = pending.splice(index, 1);
      hold?.arrived(forward);
    });
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", ok);
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    upstream: () => (typeof upstream === "string" ? upstream : upstream()),
    exchanges: () => log,
    hold: (match, waitMs = 10_000) => {
      let forward: (() => Promise<boolean>) | undefined;
      let wrote!: (done: boolean) => void;
      const written = new Promise<boolean>((resolve) => { wrote = resolve; });
      let settled = false;
      let released = false;
      let arrive!: (arrived: boolean) => void;
      const started = new Promise<boolean>((resolve) => { arrive = resolve; });
      const disarm = () => {
        const at = pending.indexOf(entry);
        if (at !== -1) pending.splice(at, 1);
      };
      const settle = (arrived: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        arrive(arrived);
      };
      const entry: Pending = {
        match,
        arrived: (go) => { forward = go; settle(true); },
        // Close: the hold settles as not started if nothing arrived, and a held request is never forwarded.
        cancel: () => { released = true; disarm(); settle(false); forward = undefined; wrote(false); },
      };
      pending.push(entry);
      const timer = setTimeout(() => { if (!settled) { disarm(); settle(false); wrote(false); } }, waitMs);
      return {
        started,
        written,
        // One-shot: the held request is forwarded at most once, however often this is called. A release before any
        // request arrived disarms the hold, so that request passes unheld and `started` is false at once.
        release: async () => {
          if (released) return;
          released = true;
          disarm();
          settle(false);
          const go = forward;
          forward = undefined;
          wrote(go ? await go() : false);
        },
      };
    },
    afterNextAnswer: (match, hook) => {
      let settle!: (ran: boolean) => void;
      const done = new Promise<boolean>((resolve) => { settle = resolve; });
      const armed: AfterAnswer = { match, hook, settle };
      afterAnswers.push(armed);
      return {
        done,
        disarm: () => {
          const at = afterAnswers.indexOf(armed);
          if (at !== -1) afterAnswers.splice(at, 1);
          settle(false);
        },
      };
    },
    cutOver: () => {
      const ended = generation;
      generation += 1;
      for (const [out, of] of inFlight) if (of === ended) { inFlight.delete(out); out.destroy(); }
    },
    close: () => {
      closed = true;
      for (const hold of [...pending]) hold.cancel();
      for (const armed of afterAnswers.splice(0)) armed.settle(false);
      for (const out of inFlight.keys()) out.destroy();
      inFlight.clear();
      return new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); });
    },
  };
}
