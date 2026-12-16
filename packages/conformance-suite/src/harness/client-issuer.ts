// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Two loopback authorization servers that issue grants with identical-looking
// identifiers, and the application seam that observes whether a client keeps
// the issuer with each grant through refresh, lifecycle queries and reports.

import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { ClientActionResult, ClientRequest } from "./client-adapter.ts";
import { registerCapturedClientSession, requestHeaders, responseVersionShape } from "./client-adapter.ts";
import type { ClientFixtureRegistration } from "./client-authentication.ts";
import { oauthJson } from "./client-grants.ts";
import { createFixtureAuthorization, createFixtureAuthorizationPool, FIXTURE_AS_PATHS } from "./client-oauth.ts";
import { createFixtureResources, rejectBearer, resourcePath, selectResourceVersion } from "./client-resources.ts";
import type { ClientFixtureSource, FixtureGrant } from "./client-selection.ts";
import { CORE_QUERY_BASE, RESOURCE_METADATA_PATH } from "./evidence-routes.ts";
import { closeLoopback, listenLoopback } from "./loopback.ts";

export const SHARED_GRANT_ID = "grant-shared-by-both-issuers";
export const SHARED_SOURCE_ID = "https://fixture.invalid/shared-source";

export interface IssuerFixture {
  readonly acceptedLifecycleReports: () => number;
  readonly answeredLifecycleQueries: () => number;
  close: () => Promise<void>;
  /** What this issuer itself registered and issued, read from its own state and never from a client request. */
  readonly issuance: () => IssuerIssuance;
  readonly label: string;
  readonly lifecyclePath: string;
  readonly refreshToken: string;
  /** Requests received so far, with form bodies parsed. */
  readonly requestLog: () => readonly ClientRequest[];
  readonly url: string;
}

/** The registration and grants of one issuer, as the issuer holds them. */
export interface IssuerIssuance {
  readonly clientId: string;
  readonly grantIds: readonly string[];
  /** The token endpoint method the issuer registered the client for; absent for a public client. */
  readonly registeredAuthMethod?: string;
}

export interface LiveIssuerFixture {
  readonly endGrantForReport: (grantId: string) => void;
  readonly expireAccess: () => void;
  readonly issuedGrantIds: () => readonly string[];
}

interface LiveIssuerSetup {
  readonly registration: ClientFixtureRegistration;
  readonly registrations?: readonly ClientFixtureRegistration[];
  readonly keepSelfTestBootstrap?: boolean;
  readonly source: ClientFixtureSource;
}

const liveIssuers = new Map<string, (setup: LiveIssuerSetup) => LiveIssuerFixture>();

/** Opt an existing two-issuer case fixture into ordinary client registration and authorization-code issuance. */
export function useLiveIssuer(url: string, setup: LiveIssuerSetup): LiveIssuerFixture | undefined {
  return liveIssuers.get(url)?.(setup);
}

const LIVE_ACCESS_SECONDS = 120;

const CLIENT_ID = "fixture-client";
export const LIFECYCLE_CLIENT_SECRET = "fixture-lifecycle-secret";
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
  options: { readonly accessTokenIssuerClaim?: string; readonly erasureReportTrial?: boolean; readonly allowSeedBootstrap?: boolean } = {}
): Promise<IssuerFixture> {
  const refreshToken = `refresh-${label}-${randomUUID()}`;
  const lifecyclePath = `/lifecycle/${randomUUID()}`;
  const requests: ClientRequest[] = [];
  registerCapturedClientSession(() => requests.slice());
  let bootstrap = options.allowSeedBootstrap !== false;
  let registeredPool: ReturnType<typeof createFixtureAuthorizationPool> | undefined;
  let mintSeedRefresh = false;
  const seededGrantIds: string[] = [];
  const mintToken = (kind: "access" | "refresh") => {
    if (kind === "refresh" && mintSeedRefresh) {
      mintSeedRefresh = false;
      return refreshToken;
    }
    return kind === "access" && options.accessTokenIssuerClaim
      ? claimShapedToken(options.accessTokenIssuerClaim)
      : randomUUID();
  };
  let authorization = createFixtureAuthorization(
    {
      clientId: CLIENT_ID,
      ...(options.erasureReportTrial ? { clientSecret: LIFECYCLE_CLIENT_SECRET } : {}),
    },
    { sources: [{ id: SHARED_SOURCE_ID, kind: "connector", version: "1", streams: [STREAM] }] },
    { lifecyclePath, mintToken }
  );
  let resources: ReturnType<typeof createFixtureResources> | undefined;

  function configureLive({ registration, registrations, source, keepSelfTestBootstrap }: LiveIssuerSetup): LiveIssuerFixture {
    if (registeredPool || seededGrantIds.length > 0 || source.id !== SHARED_SOURCE_ID) {
      throw new Error("Live issuer registration requires an unused fixture and the shared source.");
    }
    bootstrap = keepSelfTestBootstrap === true && options.allowSeedBootstrap === true;
    let offsetMs = 0;
    let issuedFirstGrant = false;
    registeredPool = createFixtureAuthorizationPool(
      registrations ?? [registration],
      {
        accessTokenSeconds: LIVE_ACCESS_SECONDS,
        clock: () => Date.now() + offsetMs,
        grantId: () => {
          if (issuedFirstGrant) {
            return randomUUID();
          }
          issuedFirstGrant = true;
          return SHARED_GRANT_ID;
        },
        sources: [source],
      },
      { lifecyclePath, mintToken }
    );
    authorization = registeredPool.primary;
    resources = createFixtureResources(
      CORE_QUERY_BASE,
      [source],
      [
        {
          data: { id: `row-${label}`, title: `Record at issuer ${label}` },
          id: `row-${label}`,
          instance_id: source.streams[0]?.instanceIds[0] ?? "a",
          sourceId: source.id,
          stream: STREAM.name,
        },
      ]
    );
    return {
      endGrantForReport: (grantId) => authorization.grants.endGrant(grantId, "delete"),
      expireAccess: () => {
        offsetMs += (LIVE_ACCESS_SECONDS + 1) * 1000;
      },
      issuedGrantIds: () => (registeredPool ?? authorization).issuedAuthorizations().map(({ grant }) => grant.grant_id),
    };
  }

  function serveResources(
    method: string,
    url: URL,
    response: ServerResponse,
    headers: Readonly<Partial<Record<string, string>>>
  ): boolean {
    if (!resources || method !== "GET") {
      return false;
    }
    if (url.pathname === RESOURCE_METADATA_PATH) {
      oauthJson(response, 200, {
        authorization_servers: [url.origin],
        pdpp_core_query_base: `${url.origin}${CORE_QUERY_BASE}`,
        pdpp_provider_connect_version: "0.1",
        pdpp_self_export_supported: false,
        pdpp_token_kinds_supported: ["client"],
        resource: url.origin,
      });
      return true;
    }
    const path = resourcePath(CORE_QUERY_BASE, url.pathname);
    if (!path) {
      return false;
    }
    if (selectResourceVersion(headers["pdpp-version"], response)) {
      const bearer = headers.authorization;
      const token = bearer?.startsWith("Bearer ") ? bearer.slice("Bearer ".length) : "";
      const access = authorization.grants.readAccess(token);
      if (access.grant) {
        resources.serve(url, path, access.grant, response);
      } else {
        rejectBearer(bearer, url.origin, response, access.error);
      }
    }
    return true;
  }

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
    seededGrantIds.push(grant.grant_id);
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
      receivedAtMs: performance.now(),
    };
    const index = requests.push(captured) - 1;
    response.once("finish", () => {
      const prior = requests[index];
      if (prior) {
        requests[index] = {
          ...prior,
          respondedAtMs: performance.now(),
          responseStatus: response.statusCode,
          responseVersion: responseVersionShape(response.getHeader("pdpp-version")),
        };
      }
    });
    if (method === "POST" && url.pathname === FIXTURE_AS_PATHS.token && !body && bootstrap) {
      oauthJson(response, 200, seedGrant());
      return;
    }
    const forRequest = registeredPool ? registeredPool.select(url, body, request.headers.authorization) : authorization;
    if (!forRequest) {
      oauthJson(response, 401, { error: "invalid_client" });
      return;
    }
    const handled = forRequest.handle(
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
    if (!(handled || serveResources(method, url, response, captured.headers))) {
      oauthJson(response, 404, { error: "not_found" });
    }
  });

  const address = await listenLoopback(server);
  const fixtureUrl = `http://127.0.0.1:${address.port}`;
  liveIssuers.set(fixtureUrl, configureLive);
  return {
    acceptedLifecycleReports: () => authorization.grants.acceptedReports(),
    answeredLifecycleQueries: () => authorization.grants.answeredQueries(),
    close: () => {
      liveIssuers.delete(fixtureUrl);
      return closeLoopback(server);
    },
    issuance: () => ({
      clientId: CLIENT_ID,
      grantIds: [
        ...new Set([...seededGrantIds, ...authorization.issuedAuthorizations().map(({ grant }) => grant.grant_id)]),
      ],
      ...(options.erasureReportTrial ? { registeredAuthMethod: "client_secret_basic" } : {}),
    }),
    label,
    lifecyclePath,
    refreshToken,
    requestLog: () => requests.slice(),
    url: fixtureUrl,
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
  /** Approve a narrower grant at the issuer bound to this handle. */
  reapprove?: (handle: string) => Promise<{ readonly handle: string }>;
  /** Invoke the application's ordinary credential refresh for one stored grant. */
  refresh?: (handle: string) => Promise<ClientActionResult>;
  /** Drive the ordinary lifecycle query and reporting for this grant. Wait for any report attempt to settle. */
  reportLifecycle?: (handle: string) => Promise<void>;
  /** Stop and restart the application on the same persisted state. Omit when unsupported. */
  restart?: () => Promise<void>;
}

/** Start an application with empty grant storage. Throw `stop.control` when it cannot be arranged. */
export type OpenIssuerBoundClient = () => Promise<IssuerBoundClient>;
