// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two loopback authorization servers that issue grants with identical-looking
// identifiers, and the application seam that observes whether a client keeps
// the issuer with each grant through refresh, lifecycle queries and reports.

import { randomUUID } from "node:crypto";
import type { Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { ClientActionResult, ClientRequest } from "./client-adapter.ts";

export const SHARED_GRANT_ID = "grant-shared-by-both-issuers";
export const SHARED_SOURCE_ID = "https://fixture.invalid/shared-source";

export interface IssuerFixture {
  readonly acceptedLifecycleReports: () => number;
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
  options: { readonly accessTokenIssuerClaim?: string; readonly erasureReportTrial?: boolean } = {}
): Promise<IssuerFixture> {
  const refreshToken = `refresh-${label}-${randomUUID()}`;
  const lifecyclePath = `/lifecycle/${randomUUID()}`;
  const requests: ClientRequest[] = [];
  const issuedAccessTokens = new Set<string>();
  let erasure: { instruction_id: string; accepted_at: string; effective_at: string; stop_use_by: string } | undefined;
  let acceptedLifecycleReports = 0;
  let answeredLifecycleQueries = 0;

  function reportError(form: URLSearchParams, report: string, now: number, currentRefresh: boolean) {
    const reportedAt = Date.parse(form.get("reported_at") ?? "");
    if (form.getAll("report").length !== 1 || !(reportedAt <= now)) {
      return "invalid_request";
    }
    if (report === "retained") {
      const retainedUntil = form.get("retained_until") ?? "";
      const hasEvent = retainedUntil.startsWith("event:") && retainedUntil.slice(6).trim().length > 0;
      if (!(retainedUntil === "unknown" || hasEvent || Date.parse(retainedUntil) >= reportedAt)) {
        return "invalid_request";
      }
    } else if (report !== "received" && report !== "completed") {
      return "invalid_request";
    }
    if (!currentRefresh) {
      return "current_authentication_required";
    }
    return !erasure || form.get("instruction_id") !== erasure.instruction_id ? "invalid_instruction" : undefined;
  }

  function recordLifecycleReport(
    form: URLSearchParams,
    report: string,
    now: number,
    currentRefresh: boolean,
    response: ServerResponse
  ): boolean {
    const error = reportError(form, report, now, currentRefresh);
    if (error === "invalid_request") {
      json(response, 400, { error });
      return false;
    }
    if (error) {
      json(response, 200, { grants: [{ grant_id: SHARED_GRANT_ID, error }] });
      return false;
    }
    acceptedLifecycleReports += 1;
    return true;
  }

  function answerLifecycle(form: URLSearchParams, contentType: string | undefined, response: ServerResponse) {
    const token = form.get("token") ?? "";
    const ids = form.getAll("grant_id");
    const report = form.get("report");
    const unexpectedReport = report !== null && !options.erasureReportTrial;
    if (
      contentType?.split(";")[0]?.trim().toLowerCase() !== "application/x-www-form-urlencoded" ||
      ids.length !== 1 ||
      unexpectedReport ||
      form.has("pdpp_disposition")
    ) {
      json(response, 400, { error: "invalid_request" });
      return;
    }
    const currentRefresh = issuedAccessTokens.size > 0 && token === refreshToken;
    if (!(issuedAccessTokens.has(token) || currentRefresh)) {
      json(response, 401, { error: "invalid_token" });
      return;
    }
    if (ids[0] !== SHARED_GRANT_ID) {
      json(response, 200, { grants: [{ grant_id: ids[0], error: "invalid_grant" }] });
      return;
    }
    const now = Date.now();
    if (report === null) {
      answeredLifecycleQueries += 1;
    } else if (!recordLifecycleReport(form, report, now, currentRefresh, response)) {
      return;
    }
    // The first successful query witnesses synthetic grant expiry and erasure.
    // The access token still authenticates queries, and the family stays current.
    if (options.erasureReportTrial && !erasure) {
      const nowIso = new Date(now).toISOString();
      erasure = {
        instruction_id: `instruction-${label}-${randomUUID()}`,
        accepted_at: nowIso,
        effective_at: nowIso,
        stop_use_by: new Date(now + 48 * 60 * 60 * 1000).toISOString(),
      };
    }
    const lifecycle = erasure
      ? { read_state: "expired", ended_at: erasure.effective_at, held_data: "erase", erasure }
      : { read_state: "active", held_data: "permitted" };
    json(response, 200, {
      grants: [{ grant_id: SHARED_GRANT_ID, assessed_at: new Date(now).toISOString(), ...lifecycle }],
    });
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
      answerLifecycle(form, request.headers["content-type"], response);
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
    acceptedLifecycleReports: () => acceptedLifecycleReports,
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
  /** Drive the ordinary lifecycle query and reporting for this grant. Wait for any report attempt to settle. */
  reportLifecycle?: (handle: string) => Promise<void>;
  /** Stop and restart the application on the same persisted state. Omit when unsupported. */
  restart?: () => Promise<void>;
}

/** Start an application with empty grant storage. Throw PreconditionFailed when it cannot be arranged. */
export type OpenIssuerBoundClient = () => Promise<IssuerBoundClient>;
