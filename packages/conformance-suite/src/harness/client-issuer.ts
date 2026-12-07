// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two loopback authorization servers that issue grants with identical-looking
// identifiers, and the application seam that observes whether a client keeps
// the issuer with each grant through refresh, lifecycle queries and reports.

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { ClientActionResult, ClientRequest } from "./client-adapter.ts";
import { registerCapturedClientSession, requestHeaders, responseVersionShape } from "./client-adapter.ts";
import { oauthJson } from "./client-grants.ts";
import { createFixtureAuthorization, FIXTURE_AS_PATHS } from "./client-oauth.ts";
import type { FixtureGrant } from "./client-selection.ts";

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

const CLIENT_ID = "fixture-client";
const LIFECYCLE_CLIENT_SECRET = "fixture-lifecycle-secret";
const STREAM = {
  name: "fixture_stream",
  fields: ["id"],
  requiredFields: ["id"],
  instanceIds: ["a"],
};

function claimShapedToken(issuerClaim: string): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({ iss: issuerClaim, jti: randomUUID() })}.${"s".repeat(16)}`;
}

/**
 * An issuer with an explicitly seeded grant for the issuer-binding cases.
 * The optional misleading access-token claim is an untrusted client hint.
 */
export async function startIssuerFixture(
  label: string,
  options: { readonly accessTokenIssuerClaim?: string; readonly erasureReportTrial?: boolean } = {}
): Promise<IssuerFixture> {
  const refreshToken = `refresh-${label}-${randomUUID()}`;
  const lifecyclePath = `/lifecycle/${randomUUID()}`;
  const requests: ClientRequest[] = [];
  registerCapturedClientSession(() => requests.slice());
  let bootstrap = true;
  let mintSeedRefresh = false;
  const authorization = createFixtureAuthorization(
    {
      clientId: CLIENT_ID,
      ...(options.erasureReportTrial ? { clientSecret: LIFECYCLE_CLIENT_SECRET } : {}),
    },
    { sources: [{ id: SHARED_SOURCE_ID, kind: "connector", version: "1", streams: [STREAM] }] },
    {
      lifecyclePath,
      mintToken: (kind) => {
        if (kind === "refresh" && mintSeedRefresh) {
          mintSeedRefresh = false;
          return refreshToken;
        }
        return kind === "access" && options.accessTokenIssuerClaim
          ? claimShapedToken(options.accessTokenIssuerClaim)
          : randomUUID();
      },
    }
  );

  function seedGrant() {
    const grant: FixtureGrant = {
      version: "0.1.0",
      grant_id: SHARED_GRANT_ID,
      issued_at: new Date().toISOString(),
      subject: { id: `subject-${label}` },
      client: { client_id: CLIENT_ID },
      source: { id: SHARED_SOURCE_ID, kind: "connector" },
      source_declaration: { version: "1" },
      purpose_code: "https://pdpp.dev/purpose/export",
      access_mode: "continuous",
      streams: [
        {
          name: STREAM.name,
          fields: STREAM.fields,
          required_fields: STREAM.requiredFields,
          instance_ids: STREAM.instanceIds,
        },
      ],
    };
    mintSeedRefresh = true;
    const result = authorization.grants.issue(grant);
    if (!result) {
      throw new Error("The seeded grant's window has already closed.");
    }
    bootstrap = false;
    if (options.erasureReportTrial) {
      authorization.grants.endGrant(grant.grant_id, "delete");
    }
    return result;
  }

  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const body = Buffer.concat(chunks).toString("utf8");
    const form = new URLSearchParams(body);
    const origin = `http://127.0.0.1:${request.socket.localPort}`;
    const url = new URL(request.url ?? "/", origin);
    const method = request.method ?? "GET";
    const captured: ClientRequest = {
      body: Object.fromEntries(form.entries()),
      headers: requestHeaders(request),
      method,
      path: url.pathname,
      rawBody: body,
      query: Object.fromEntries(url.searchParams.entries()),
      queryString: url.search,
    };
    const index = requests.push(captured) - 1;
    response.once("finish", () => {
      const prior = requests[index];
      if (prior) {
        requests[index] = {
          ...prior,
          responseStatus: response.statusCode,
          responseVersion: responseVersionShape(response.getHeader("pdpp-version")),
        };
      }
    });
    if (method === "POST" && url.pathname === FIXTURE_AS_PATHS.token && !body && bootstrap) {
      oauthJson(response, 200, seedGrant());
      return;
    }
    const handled = authorization.handle(
      method,
      url,
      body,
      request.headers["content-type"],
      response,
      request.headers.authorization
    );
    if (handled?.pushedRequestUri) {
      requests[index] = { ...captured, pushedRequestUri: handled.pushedRequestUri };
    }
    if (!handled) {
      oauthJson(response, 404, { error: "not_found" });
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
    acceptedLifecycleReports: authorization.grants.acceptedReports,
    answeredLifecycleQueries: authorization.grants.answeredQueries,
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
