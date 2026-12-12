// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A transport that sends one request header as several field lines. `fetch` folds repeated values of a header into one
// comma-joined line, so a request built through it cannot carry duplicate field lines. Core 2442 names duplicate
// `PDPP-Version` field lines as their own invalid form, distinct from a comma-separated value, so the case that checks
// that form sends it through this transport. Everything else about the request (method, other headers, body, no redirect
// following) is as the caller asked; the reply is handed back as the target sent it.

import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/** A `fetch` for one request whose `name` header goes out as one field line per value in `values`. */
export function repeatedFieldFetch(name: string, values: readonly string[]): typeof fetch {
  const lower = name.toLowerCase();
  return (input, init) =>
    new Promise<Response>((resolve, reject) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const send = url.protocol === "https:" ? httpsRequest : httpRequest;
      const outgoing = send(url, { method: init?.method ?? "GET", signal: init?.signal ?? undefined }, (reply) => {
        const chunks: Buffer[] = [];
        reply.on("data", (chunk: Buffer) => chunks.push(chunk));
        reply.on("error", reject);
        reply.on("end", () => {
          const headers = new Headers();
          const raw = reply.rawHeaders;
          for (let index = 0; index + 1 < raw.length; index += 2) {
            headers.append(raw[index] as string, raw[index + 1] as string);
          }
          const status = reply.statusCode ?? 0;
          const empty = status === 204 || status === 304 || init?.method === "HEAD";
          resolve(new Response(empty ? null : Buffer.concat(chunks), { status, headers }));
        });
      });
      outgoing.on("error", reject);
      for (const [key, value] of new Headers(init?.headers).entries()) {
        if (key !== lower) {
          outgoing.setHeader(key, value);
        }
      }
      // An array value is written as one field line per element.
      outgoing.setHeader(name, [...values]);
      outgoing.end(typeof init?.body === "string" ? init.body : undefined);
    });
}
