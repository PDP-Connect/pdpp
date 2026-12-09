// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A neutral adapter that carries the suite's grant cases to a loopback OAuth server over real HTTP.
//
// Some oracles judge what an authorization server answered on the wire: a token result, a refresh
// result, an introspection answer, a pushed selection. Their tests need an adapter that drives an
// ordinary OAuth exchange and hands the answer to the case unchanged, so that the test's server, not
// the adapter, decides the verdict. This adapter is that carrier and nothing more. It follows no
// product's routes:
//
//   POST /oauth/register     RFC 7591 registration with an initial access token
//   POST /oauth/par          RFC 9126 pushed selection (JSON body), for selection cases
//   GET  /oauth/authorize    the fixture owner is pre-approved, so the server redirects with a code
//   POST /oauth/token        authorization_code and refresh_token grants
//
// Introspection is found through the server's RFC 8414 metadata, as the cases find it for any target.

// biome-ignore-all lint/suspicious/useAwait: the TargetAdapter contract is async; some members answer from memory.

import { createHash, randomBytes } from "node:crypto";
import type {
  GrantRequest,
  IssuedGrant,
  RefreshableGrant,
  SeededStream,
  SelectionOutcome,
  SelectionRequest,
  TargetAdapter,
  TargetCapabilities,
} from "../../src/harness/adapter.ts";
import { PreconditionFailed } from "../../src/harness/adapter.ts";
import { returnedGrantStreams } from "../../src/harness/grant-readback.ts";
import type { Role } from "../../src/requirements/catalog.ts";

export interface WireOAuthConfig {
  readonly baseUrl: string;
  readonly capabilities: TargetCapabilities;
  readonly introspectionCredentials?: { readonly clientId: string; readonly clientSecret: string };
  readonly roles: readonly Role[];
  readonly source: { readonly kind: "connector" | "provider_native"; readonly id: string };
  readonly streams: readonly SeededStream[];
}

const DATA_ACCESS = "https://pdpp.dev/data-access";
const CALLBACK = "http://127.0.0.1/wire-oauth-callback";
const INITIAL_ACCESS_TOKEN = "fixture-dcr";

type Json = Record<string, unknown>;

function parse(text: string): Json | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

function errorCode(body: Json | null): string | undefined {
  return typeof body?.error === "string" ? body.error : undefined;
}

function postForm(url: string, body: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
}

export class WireOAuthTarget implements TargetAdapter {
  readonly targetId = "wire-oauth-fixture";
  readonly targetVersion = "1";
  readonly roles: readonly Role[];
  readonly capabilities: TargetCapabilities;
  readonly introspectionCredentials?: { readonly clientId: string; readonly clientSecret: string };
  private clientId: string | null = null;
  private readonly config: WireOAuthConfig;

  constructor(config: WireOAuthConfig) {
    this.config = config;
    this.roles = config.roles;
    this.capabilities = config.capabilities;
    if (config.introspectionCredentials) {
      this.introspectionCredentials = config.introspectionCredentials;
    }
  }

  get baseUrl(): string {
    return this.config.baseUrl;
  }

  get authorizationServerUrl(): string {
    return this.config.baseUrl;
  }

  async setup(): Promise<{ readonly streams: readonly SeededStream[] }> {
    const response = await fetch(`${this.config.baseUrl}/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${INITIAL_ACCESS_TOKEN}` },
      body: JSON.stringify({ client_name: "wire-oauth-fixture", redirect_uris: [CALLBACK] }),
    });
    const clientId = parse(await response.text())?.client_id;
    if (!response.ok || typeof clientId !== "string") {
      throw new PreconditionFailed(`client registration answered ${response.status}`);
    }
    this.clientId = clientId;
    return { streams: this.config.streams };
  }

  async teardown(): Promise<void> {
    this.clientId = null;
  }

  private detail(
    streams: readonly { readonly name: string; readonly fields?: readonly string[] }[],
    retention?: Json
  ): Json {
    return {
      type: DATA_ACCESS,
      source: { id: this.config.source.id },
      purpose_code: "https://pdpp.dev/purpose/analytics",
      access_mode: "continuous",
      ...(retention === undefined ? {} : { retention }),
      streams: streams.map((stream) => ({
        name: stream.name,
        ...(stream.fields === undefined ? {} : { fields: [...stream.fields] }),
      })),
    };
  }

  private registered(): string {
    if (!this.clientId) {
      throw new PreconditionFailed("a grant was requested before setup() registered a client");
    }
    return this.clientId;
  }

  async submitRetentionSelection(request: SelectionRequest, maxDuration: unknown): Promise<SelectionOutcome | null> {
    const clientId = this.registered();
    const sent = { method: "POST", url: `${this.config.baseUrl}/oauth/par`, headerNames: ["content-type"] } as const;
    const response = await fetch(sent.url, {
      method: sent.method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        authorization_details: [this.detail(request.streams ?? [], { max_duration: maxDuration, on_expiry: "delete" })],
      }),
    });
    const text = await response.text();
    const code = errorCode(parse(text));
    return { status: response.status, body: text, request: sent, ...(code === undefined ? {} : { errorCode: code }) };
  }

  /** Authorize as the pre-approved fixture owner and redeem the code, keeping the whole token response. */
  async issueGrantByAuthorizationCode(wanted: GrantRequest): Promise<IssuedGrant | null> {
    const redeemed = await this.redeem(wanted);
    if (!redeemed) {
      return null;
    }
    const { body, headers, status } = redeemed;
    const accessToken = body.access_token;
    const details = Array.isArray(body.authorization_details) ? body.authorization_details : [];
    const [first] = details as { type?: unknown; grant?: { grant_id?: unknown } }[];
    const grant = first?.type === DATA_ACCESS ? first.grant : undefined;
    const grantId = grant?.grant_id;
    if (typeof accessToken !== "string" || typeof grantId !== "string") {
      return null;
    }
    return {
      grantId,
      accessToken,
      streams: returnedGrantStreams(grant, grantId) ?? [],
      tokenResponseBody: body,
      tokenResponseHeaders: headers,
      tokenRequest: { method: "POST", url: `${this.config.baseUrl}/oauth/token`, headerNames: ["content-type"] },
      tokenResponseStatus: status,
    };
  }

  issueGrant(wanted: GrantRequest): Promise<IssuedGrant | null> {
    return this.issueGrantByAuthorizationCode(wanted);
  }

  async issueRefreshableGrant(request: GrantRequest): Promise<RefreshableGrant | null> {
    if (!this.capabilities.refreshTokens) {
      return null;
    }
    const redeemed = await this.redeem(request);
    return redeemed ? this.refreshable(this.registered(), redeemed.body) : null;
  }

  private refreshable(clientId: string, body: Json | null): RefreshableGrant | null {
    const accessToken = body?.access_token;
    const refreshToken = body?.refresh_token;
    if (typeof accessToken !== "string" || typeof refreshToken !== "string") {
      return null;
    }
    return {
      accessToken,
      refreshToken,
      tokenResponseBody: body,
      refresh: async (token) => {
        const response = await postForm(`${this.config.baseUrl}/oauth/token`, {
          client_id: clientId,
          grant_type: "refresh_token",
          refresh_token: token,
        });
        const raw = parse(await response.text());
        if (!response.ok) {
          const code = errorCode(raw);
          return { refused: true, status: response.status, ...(code && { errorCode: code }) };
        }
        // Keep the raw response for the case. With no replacement token, keep the presented one.
        const next = this.refreshable(clientId, { ...raw, refresh_token: raw?.refresh_token ?? token });
        return next && { ...next, tokenResponseBody: raw };
      },
    };
  }

  private async redeem(
    wanted: GrantRequest
  ): Promise<{ readonly body: Json; readonly headers: Record<string, string>; readonly status: number } | null> {
    const clientId = this.registered();
    const verifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: CALLBACK,
      response_type: "code",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      authorization_details: JSON.stringify([this.detail(wanted.streams)]),
    });
    const authorized = await fetch(`${this.config.baseUrl}/oauth/authorize?${query}`, { redirect: "manual" });
    const location = authorized.headers.get("location");
    const code = location ? new URL(location, this.config.baseUrl).searchParams.get("code") : null;
    if (authorized.status !== 302 || !code) {
      return null;
    }
    const response = await postForm(`${this.config.baseUrl}/oauth/token`, {
      grant_type: "authorization_code",
      client_id: clientId,
      code,
      redirect_uri: CALLBACK,
      code_verifier: verifier,
    });
    const body = parse(await response.text());
    if (response.status !== 200 || !body) {
      return null;
    }
    const headers: Record<string, string> = {};
    response.headers.forEach((value, name) => {
      headers[name.toLowerCase()] = value;
    });
    return { body, headers, status: response.status };
  }

  async revokeGrant(): Promise<void> {
    throw new PreconditionFailed("the wire OAuth fixture has no revocation control");
  }

  async ownerToken(): Promise<string | null> {
    return null;
  }
}
