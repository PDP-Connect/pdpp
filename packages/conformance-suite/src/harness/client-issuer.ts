// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two loopback authorization servers that issue grants with identical-looking
// identifiers, and the application seam that proves a client keeps the issuer
// with each grant. Nothing here is a security probe: each issuer answers the
// ordinary token and refresh requests a client makes.

import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import { createServer } from "node:http";
import type { ClientActionResult, ClientRequest } from "./client-adapter.ts";

export const SHARED_GRANT_ID = "grant-shared-by-both-issuers";
export const SHARED_SOURCE_ID = "https://fixture.invalid/shared-source";

export interface IssuerFixture {
  close: () => Promise<void>;
  readonly label: string;
  readonly refreshToken: string;
  /** Requests received so far, with form bodies parsed. */
  readonly requestLog: () => readonly ClientRequest[];
  readonly url: string;
}

function claimShapedToken(issuerClaim: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({ iss: issuerClaim })}.${"s".repeat(16)}`;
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
  const requests: ClientRequest[] = [];
  const server: Server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const text = Buffer.concat(chunks).toString("utf8");
    const form = new URLSearchParams(text);
    requests.push({
      body: Object.fromEntries(form.entries()),
      headers: {},
      method: request.method ?? "GET",
      path: new URL(request.url ?? "/", "http://127.0.0.1").pathname,
      query: {},
    });
    const refresh = form.get("grant_type") === "refresh_token";
    if (
      request.method !== "POST" ||
      requests.at(-1)?.path !== "/token" ||
      (refresh && form.get("refresh_token") !== refreshToken)
    ) {
      response.writeHead(refresh ? 400 : 404, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: refresh ? "invalid_grant" : "not_found" }));
      return;
    }
    response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    response.end(
      JSON.stringify({
        access_token: options.accessTokenIssuerClaim
          ? claimShapedToken(options.accessTokenIssuerClaim)
          : `access-${label}-${randomUUID()}`,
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
      })
    );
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
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
    label,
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
  /** Invoke the application's ordinary credential refresh for one stored grant. */
  refresh: (handle: string) => Promise<ClientActionResult>;
  /** Stop and restart the application on the same persisted state. Omit when unsupported. */
  restart?: () => Promise<void>;
}

/** Start an application with empty grant storage. Throw PreconditionFailed when it cannot be arranged. */
export type OpenIssuerBoundClient = () => Promise<IssuerBoundClient>;
