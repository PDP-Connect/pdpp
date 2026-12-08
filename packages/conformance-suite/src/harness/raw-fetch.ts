// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A `fetch`-shaped transport that sends request header values exactly as given. Fetch strips leading and trailing
// whitespace from a header value before it reaches the wire, so a case about how a receiver treats padded values
// cannot be sent through it; this transport writes the padding to the socket.

import type { IncomingHttpHeaders, IncomingMessage } from "node:http";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

const NULL_BODY_STATUSES = new Set([204, 205, 304]);

function sentHeaders(given: RequestInit["headers"]): Record<string, string> {
  // A plain record keeps its values untouched; `Headers` would trim them.
  if (given && !(given instanceof Headers) && !Array.isArray(given)) {
    return Object.fromEntries(
      Object.entries(given).filter((entry): entry is [string, string] => entry[1] !== undefined)
    );
  }
  return Object.fromEntries(new Headers(given).entries());
}

function receivedHeaders(raw: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(raw)) {
    for (const item of [value ?? []].flat()) {
      headers.append(name, item);
    }
  }
  return headers;
}

function toResponse(res: IncomingMessage, chunks: readonly Buffer[], method: string): Response {
  const status = res.statusCode ?? 0;
  const bodyless = NULL_BODY_STATUSES.has(status) || status < 200 || method === "HEAD";
  return new Response(bodyless ? null : Buffer.concat(chunks), {
    status,
    ...(res.statusMessage ? { statusText: res.statusMessage } : {}),
    headers: receivedHeaders(res.headers),
  });
}

/** Send the request with node's HTTP client, which writes each header value verbatim. Redirects are never followed. */
export const rawHeaderFetch: typeof fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const method = init?.method ?? "GET";
  const send = url.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise<Response>((resolve, reject) => {
    const req = send(url, { method, headers: sentHeaders(init?.headers), signal: init?.signal ?? undefined }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve(toResponse(res, chunks, method)));
    });
    req.on("error", reject);
    if (typeof init?.body === "string") {
      req.write(init.body);
    }
    req.end();
  });
};
