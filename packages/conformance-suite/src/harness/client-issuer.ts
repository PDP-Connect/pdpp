// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two loopback authorization servers that issue grants with identical-looking
// identifiers, and the application seam that observes whether a client keeps
// the issuer with each grant through refresh and lifecycle queries.

import { randomUUID } from "node:crypto";
import type { Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { ClientActionResult, ClientRequest } from "./client-adapter.ts";

export const SHARED_GRANT_ID = "grant-shared-by-both-issuers";
export const SHARED_SOURCE_ID = "https://fixture.invalid/shared-source";

export interface IssuerFixture {
  readonly answeredLifecycleQueries: () => number;
  close: () => Promise<void>;
  readonly label: string;
  readonly lifecyclePath: string;
  readonly refreshToken: string;
  /** Requests received so far, with form bodies parsed. */
  readonly requestLog: () => readonly ClientRequest[];
  readonly url: string;
}

function claimShapedToken(issuerClaim: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({ iss: issuerClaim })}.${"s".repeat(16)}`;
}

function json(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", Pragma: "no-cache" });
  response.end(JSON.stringify(body));
}

/**
 * An issuer whose token endpoint delivers the shared-looking grant on first
 * contact and answers refresh_token requests for its own refresh token only.
 * `accessTokenIssuerClaim` makes its access token look like a claim set that
 * names another issuer, which is an untrusted hint the client must not follow.
 */
export async function startIssuerFixture(
  label: string,
  options: { readonly accessTokenIssuerClaim?: string } = {}
): Promise<IssuerFixture> {
  const refreshToken = `refresh-${label}-${randomUUID()}`;
  const lifecyclePath = `/lifecycle/${randomUUID()}`;
  const requests: ClientRequest[] = [];
  const issuedAccessTokens = new Set<string>();
  let answeredLifecycleQueries = 0;

  function answerLifecycleQuery(form: URLSearchParams, contentType: string | undefined, response: ServerResponse) {
    const token = form.get("token") ?? "";
    const ids = form.getAll("grant_id");
    if (
      contentType?.split(";")[0]?.trim().toLowerCase() !== "application/x-www-form-urlencoded" ||
      ids.length !== 1 ||
      form.has("report") ||
      form.has("pdpp_disposition")
    ) {
      json(response, 400, { error: "invalid_request" });
    } else if (!(issuedAccessTokens.has(token) || (issuedAccessTokens.size > 0 && token === refreshToken))) {
      json(response, 401, { error: "invalid_token" });
    } else if (ids[0] === SHARED_GRANT_ID) {
      answeredLifecycleQueries += 1;
      json(response, 200, {
        grants: [
          {
            grant_id: SHARED_GRANT_ID,
            assessed_at: new Date().toISOString(),
            read_state: "active",
            held_data: "permitted",
          },
        ],
      });
    } else {
      json(response, 200, { grants: [{ grant_id: ids[0], error: "invalid_grant" }] });
    }
  }

  function answerTokenRequest(form: URLSearchParams, response: ServerResponse) {
    if (form.get("grant_type") === "refresh_token" && form.get("refresh_token") !== refreshToken) {
      json(response, 400, { error: "invalid_grant" });
      return;
    }
    const accessToken = options.accessTokenIssuerClaim
      ? claimShapedToken(options.accessTokenIssuerClaim)
      : `access-${label}-${randomUUID()}`;
    issuedAccessTokens.add(accessToken);
    json(response, 200, {
      access_token: accessToken,
      token_type: "Bearer",
      refresh_token: refreshToken,
      authorization_details: [
        {
          type: "https://pdpp.dev/data-access",
          grant: {
            version: "0.1.0",
            grant_id: SHARED_GRANT_ID,
            issued_at: "2026-01-01T00:00:00Z",
            subject: { id: `subject-${label}` },
            client: { client_id: "fixture-client" },
            source: { id: SHARED_SOURCE_ID, kind: "connector" },
            source_declaration: { version: "1" },
            purpose_code: "https://pdpp.dev/purpose/export",
            access_mode: "continuous",
            streams: [{ name: "fixture_stream", fields: ["id"], required_fields: ["id"], instance_ids: ["a"] }],
          },
        },
      ],
    });
  }

  const server: Server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const text = Buffer.concat(chunks).toString("utf8");
    const form = new URLSearchParams(text);
    const origin = `http://127.0.0.1:${request.socket.localPort}`;
    const { pathname } = new URL(request.url ?? "/", origin);
    requests.push({
      body: Object.fromEntries(form.entries()),
      headers: {},
      method: request.method ?? "GET",
      path: pathname,
      query: {},
    });
    if (request.method === "GET" && pathname === "/.well-known/oauth-authorization-server") {
      json(response, 200, {
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: ["none"],
        authorization_details_types_supported: ["https://pdpp.dev/data-access"],
        pdpp_grant_lifecycle_endpoint: `${origin}${lifecyclePath}`,
      });
      return;
    }
    if (request.method === "POST" && pathname === lifecyclePath) {
      answerLifecycleQuery(form, request.headers["content-type"], response);
      return;
    }
    if (request.method === "POST" && pathname === "/token") {
      answerTokenRequest(form, response);
    } else {
      json(response, 404, { error: "not_found" });
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Issuer fixture did not receive a TCP address.");
  }
  return {
    answeredLifecycleQueries: () => answeredLifecycleQueries,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
    label,
    lifecyclePath,
    refreshToken,
    requestLog: () => requests.slice(),
    url: `http://127.0.0.1:${address.port}`,
  };
}

export interface IssuerBoundClient {
  /**
   * Ingest the token response from POST `${issuerUrl}/token` through the application's
   * normal grant handler and return the application's own handle for the stored grant.
   */
  acquire: (issuerUrl: string) => Promise<{ readonly handle: string }>;
  close: () => Promise<void>;
  /** Invoke the ordinary lifecycle query for one stored grant using the application's issuer and credentials. */
  queryLifecycle?: (handle: string) => Promise<ClientActionResult>;
  /** Invoke the application's ordinary credential refresh for one stored grant. */
  refresh?: (handle: string) => Promise<ClientActionResult>;
  /** Stop and restart the application on the same persisted state. Omit when unsupported. */
  restart?: () => Promise<void>;
}

/** Start an application with empty grant storage. Throw PreconditionFailed when it cannot be arranged. */
export type OpenIssuerBoundClient = () => Promise<IssuerBoundClient>;
