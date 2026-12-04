// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { once } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { TestContext } from "node:test";
import { sha256 } from "../../src/source/target.ts";

export const OWNER_TOKEN = "source-fixture-token";
export const PRIVATE_RECORD_VALUE = "source-fixture-private-value";
export const CURSOR = "opaque: /cursor+value";

const SELECTION = { fields: true, resources: false };
export function sourceDeclaration() {
  return {
    protocol_version: "0.1.0",
    source: { kind: "connector", id: "urn:example:source:library" },
    publisher: { id: "urn:example:publisher:library" },
    declaration_version: "library-r7",
    display: { name: { EN: "Library", es: "Biblioteca" }, default_language: "en" },
    selection_presets: [{ id: "all-books", label: { en: "Books" }, streams: [{ name: "books", fields: ["*"] }] }],
    streams: [
      {
        name: "books",
        semantics: "mutable_state",
        selection: SELECTION,
        primary_key: ["id"],
        consent_time_field: "checked_out",
        consent_time_content_may_exceed: true,
        display: { fields: { title: { meaning: { en: "Book title" } } } },
        schema: {
          type: "object",
          additionalProperties: false,
          properties: {
            id: { type: "string" },
            title: { $ref: "#/$defs/title" },
            checked_out: { type: ["string", "null"], format: "date" },
          },
          required: ["id", "title"],
          $defs: { title: { type: "string", minLength: 1 } },
          examples: [{ $ref: "https://example.test/literal-example" }],
        },
      },
      {
        name: "loans",
        semantics: "append_only",
        selection: SELECTION,
        primary_key: ["id", "copy_id"],
        schema: {
          type: "object",
          properties: { id: { type: "string" }, copy_id: { type: "string" }, days: { type: "integer" } },
          required: ["id", "copy_id", "days"],
        },
      },
    ],
  };
}

export function json(response: ServerResponse, value: unknown): void {
  response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(value));
}

export function booksRecord(data: Record<string, unknown> = { id: "book-1", title: PRIVATE_RECORD_VALUE }) {
  return {
    object: "record",
    stream: "books",
    instance_id: "source-fixture-instance",
    id: "book-1",
    emitted_at: "2026-01-01T00:00:00Z",
    data,
  };
}

export function page(data: unknown[], cursor?: string) {
  return {
    object: "list",
    data,
    has_more: cursor !== undefined,
    ...(cursor === undefined ? {} : { next_cursor: cursor }),
  };
}

interface SourceFixtureOptions {
  declaration?: unknown;
  /** Serve these exact bytes instead of serializing `declaration`, to pin text a parsed value cannot carry. */
  declarationText?: string;
  recordVersion?: (url: URL) => string | string[] | null;
  serve?: (request: IncomingMessage, response: ServerResponse, url: URL) => boolean;
}

export async function sourceFixture(t: TestContext, options: SourceFixtureOptions = {}) {
  const declarationBody =
    options.declarationText ??
    JSON.stringify(Object.hasOwn(options, "declaration") ? options.declaration : sourceDeclaration());
  const requests: Array<{ method: string | undefined; url: URL; authorization: string | undefined; version: unknown }> =
    [];
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push({
      url,
      method: request.method,
      authorization: request.headers.authorization,
      version: request.headers["pdpp-version"],
    });
    if (url.pathname.startsWith("/core/streams/")) {
      const version = options.recordVersion ? options.recordVersion(url) : "0.1";
      if (version !== null) {
        response.setHeader("PDPP-Version", version);
      }
    }
    if (options.serve?.(request, response, url)) {
      return;
    }
    switch (url.pathname) {
      case "/source.json":
        response.writeHead(200, { "Content-Type": "application/json" }).end(declarationBody);
        break;
      case "/public":
        response.writeHead(204).end();
        break;
      case "/core/streams/books/records":
        json(
          response,
          url.searchParams.has("cursor")
            ? page([{ ...booksRecord({ id: "book-2", title: "Second book" }), id: "book-2" }])
            : page([booksRecord()], CURSOR)
        );
        break;
      case "/core/streams/loans/records":
        json(
          response,
          page([
            {
              ...booksRecord(),
              stream: "loans",
              id: '["loan-1","copy-1"]',
              data: { id: "loan-1", copy_id: "copy-1", days: 6 },
            },
          ])
        );
        break;
      default:
        response.writeHead(404).end();
    }
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;
  t.after(async () => {
    const closed = once(server, "close");
    server.close();
    await closed;
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("The fixture did not bind to loopback.");
  }
  const origin = `http://127.0.0.1:${address.port}`;
  const manifest = {
    declaration: { url: `${origin}/source.json`, sha256: sha256(declarationBody) },
    data: "synthetic",
    deployment_revision: "local-fixture-r7",
    endpoint_inventory: {
      complete: true,
      endpoints: [{ url: `${origin}/public`, method: "HEAD", public: true }],
    },
    query_base: `${origin}/core`,
  };
  return { manifest, requests, origin };
}
