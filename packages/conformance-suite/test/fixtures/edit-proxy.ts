// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A loopback front that forwards to a real target and lets a test change one exchange: the reply a
// defective server would give. It forwards the method, the authorization header and the PDPP-Version header.

import type { Server } from "node:http";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export interface Exchange {
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly method: string;
  readonly url: URL;
}

export interface Answer {
  readonly body: string;
  readonly headers: Record<string, string>;
  readonly status: number;
}

export interface Edit {
  /** Answers instead of forwarding. */
  readonly answer?: (exchange: Exchange) => Answer | undefined;
  /** Changes the forwarded exchange's answer. */
  readonly edit?: (exchange: Exchange, answer: Answer) => Answer;
  /** Changes the request that is forwarded. */
  readonly forward?: (exchange: Exchange) => Exchange;
}

export interface EditProxy {
  readonly close: () => Promise<void>;
  readonly origin: string;
  readonly seen: Exchange[];
  readonly server: Server;
}

const HOP = new Set(["content-encoding", "content-length", "transfer-encoding", "connection"]);

export async function startEditProxy(upstream: string, edit: Edit): Promise<EditProxy> {
  const seen: Exchange[] = [];
  const upstreamOrigin = new URL(upstream).origin;
  let origin = "";
  const server = createServer(async (incoming, outgoing) => {
    const headers = Object.fromEntries(
      Object.entries(incoming.headers).map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : value])
    );
    const exchange: Exchange = {
      method: incoming.method ?? "GET",
      url: new URL(incoming.url ?? "/", upstream),
      headers,
    };
    seen.push(exchange);
    const direct = edit.answer?.(exchange);
    if (direct) {
      outgoing.writeHead(direct.status, direct.headers).end(direct.body);
      return;
    }
    const sent = edit.forward ? edit.forward(exchange) : exchange;
    const forwardedHeaders = Object.fromEntries(
      Object.entries(sent.headers).flatMap(([key, value]) =>
        typeof value === "string" && key !== "host" ? [[key, value]] : []
      )
    );
    const reply = await fetch(sent.url, { headers: forwardedHeaders, method: sent.method, redirect: "manual" });
    // Links the target wrote (a blob's fetch_url) point back through this front.
    const body = sent.method === "HEAD" ? "" : (await reply.text()).replaceAll(upstreamOrigin, origin);
    const answer: Answer = {
      status: reply.status,
      headers: Object.fromEntries([...reply.headers.entries()].filter(([key]) => !HOP.has(key))),
      body,
    };
    const changed = edit.edit ? edit.edit(exchange, answer) : answer;
    outgoing.writeHead(changed.status, changed.headers).end(changed.body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    server,
    seen,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
