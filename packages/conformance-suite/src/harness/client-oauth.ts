// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { isConsentTimeValue } from "../source/consent-time.ts";
import type { ClientFixtureAuthorizationMetadata } from "./client-adapter.ts";
import type { ClientFixtureRegistration } from "./client-authentication.ts";
import { clientCredentials, fixtureRequestClientId, selectRegisteredClient } from "./client-authentication.ts";
import { createFixtureGrants, expiryOf, invalidClient, oauthJson } from "./client-grants.ts";
import type { ClientFixtureApproval, ClientFixtureSource, Detail, FixtureGrant } from "./client-selection.ts";
import {
  approveDetail,
  DATA_ACCESS,
  DEFAULT_SOURCE,
  DEFAULT_SOURCES,
  distinctStrings,
  LIFECYCLE_RECOVERY,
  object,
  validDataAccessDetail,
} from "./client-selection.ts";
import { fixtureSourceDescription } from "./fixture-diagnostics.ts";

import { FIXTURE_AS_PATHS } from "./evidence-routes.ts";
import type { StandInProcessing } from "./standins/processing-lifecycle.ts";
import { FIXTURE_PROCESSING_GRANT_TYPE } from "./standins/processing-lifecycle.ts";

export const FIXTURE_SELECTION = {
  type: DATA_ACCESS,
  purpose_code: "https://pdpp.dev/purpose/export",
  access_mode: "continuous",
  source: { id: DEFAULT_SOURCE },
  streams: [{ name: "fixture_stream", fields: ["id", "title"] }],
};

export { FIXTURE_AS_PATHS } from "./evidence-routes.ts";

const PAR_SECONDS = 60;
const CODE_MS = 60_000;
/** The gap the S10-token-security-14 fault leaves between checking a refresh and issuing its successor. */
const LATE_ISSUANCE_MS = 40;

const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/u;
const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/u;
const FORM = "application/x-www-form-urlencoded";

export interface FixtureTokenIssuance {
  readonly approvedRecoveryGrantIds?: readonly string[];
  readonly issuedAt: number;
  readonly response: Readonly<Record<string, unknown>>;
}

export interface ClientFixtureAuthorizationOptions {
  readonly advertisedClientAuthMethods?: readonly string[];
  readonly accessTokenSeconds?: number;
  /** Defaults to Date.now. Tests can advance it without waiting. */
  readonly clock?: () => number;
  /** Optional fixture control for deliberately colliding issuer-local grant identifiers. */
  readonly grantId?: () => string;
  readonly mintAccessToken?: Parameters<typeof createFixtureGrants>[5];
  readonly onTokenIssued?: (issuance: FixtureTokenIssuance) => void;
  readonly ownerHistory?: Parameters<typeof createFixtureGrants>[4];
  /** Synthetic permission for the isolated processing lifecycle stand-in. */
  readonly processing?: StandInProcessing;
  /** Offer RFC 9126 pushed requests (default true). Core makes PAR a SHOULD, so `false` models a server without it. */
  readonly pushedRequests?: boolean;
  readonly sources?: readonly ClientFixtureSource[];
}

export function requestedDetail(params: URLSearchParams): Detail | undefined {
  if (params.getAll("authorization_details").length !== 1) {
    return;
  }
  const details = parseAuthorizationDetails(params.get("authorization_details") ?? "");
  return details?.length === 1 ? details[0] : undefined;
}

export function parseAuthorizationDetails(raw: string): Detail[] | undefined {
  try {
    const details: unknown = JSON.parse(raw);
    if (Array.isArray(details) && details.every(object)) {
      return details;
    }
  } catch {
    // An unreadable selection cannot establish the case precondition.
  }
  return undefined;
}

function repeats(params: URLSearchParams) {
  return new Set(params.keys()).size !== params.size;
}

type PreparedDetails =
  | { readonly kind: "data"; readonly detail: Detail; readonly permission?: string }
  | { readonly kind: "recovery"; readonly grantIds: readonly string[] };

type Approval =
  | {
      readonly kind: "data";
      readonly grant: Omit<FixtureGrant, "issued_at">;
      readonly selection: Detail;
    }
  | { readonly kind: "recovery"; readonly grantIds: readonly string[] };

interface PendingCode {
  readonly approval: Approval;
  readonly challenge: string;
  readonly expires: number;
  readonly redirectUri: string;
}

function redirect(response: ServerResponse, params: URLSearchParams, result: Record<string, string>) {
  const destination = new URL(params.get("redirect_uri") ?? "");
  for (const [key, value] of Object.entries(result)) {
    destination.searchParams.set(key, value);
  }
  if (params.has("state")) {
    destination.searchParams.set("state", params.get("state") ?? "");
  }
  response.writeHead(302, { Location: destination.href, "Cache-Control": "no-store" }).end();
}

function validateCallback(uri: string | undefined) {
  if (uri === undefined) {
    return;
  }
  const callback = new URL(uri);
  if (
    callback.protocol !== "http:" ||
    !["127.0.0.1", "[::1]", "localhost"].includes(callback.hostname) ||
    uri.includes("#") ||
    callback.username ||
    callback.password
  ) {
    throw new Error("Register an HTTP callback on the loopback interface.");
  }
}

/** The fixture's registered authorization-code client and its issued grants. */
export function createFixtureAuthorization(
  registration?: ClientFixtureRegistration,
  options: ClientFixtureAuthorizationOptions = {},
  issuerFixture?: {
    readonly lifecyclePath: string;
    readonly mintToken?: Parameters<typeof createFixtureGrants>[3];
    readonly sharedGrants?: ReturnType<typeof createFixtureGrants>;
  }
) {
  validateCallback(registration?.redirectUri);
  for (const uri of registration?.redirectUris ?? []) validateCallback(uri);
  const client = clientCredentials(registration);
  const clientId = client.id;
  let sources = structuredClone(options.sources ?? DEFAULT_SOURCES);
  const originalKinds = new Map(sources.map((source) => [source.id, source.kind as string]));
  const clock = options.clock ?? Date.now;
  const pushedRequests = options.pushedRequests ?? true;
  const lifecyclePath = issuerFixture?.lifecyclePath ?? FIXTURE_AS_PATHS.lifecycle;
  const grants =
    issuerFixture?.sharedGrants ??
    createFixtureGrants(
      clock,
      client,
      options.accessTokenSeconds,
      issuerFixture?.mintToken,
      options.ownerHistory,
      options.mintAccessToken
    );
  const pushed = new Map<string, { params: URLSearchParams; expiresAt: number }>();
  const codes = new Map<string, PendingCode>();
  const issued: { selection: Detail; grant: FixtureGrant; accessToken: string; refreshToken: string | null }[] = [];
  let owner: ClientFixtureApproval = {};
  let metadataOverride: ClientFixtureAuthorizationMetadata = {};

  function prepare(params: URLSearchParams): PreparedDetails | undefined {
    const details = parseAuthorizationDetails(params.get("authorization_details") ?? "");
    const detail = details?.[0];
    // Core §7 permits one data-access detail without a companion binding.
    // Core lifecycle recovery also requires a single detail with no other entries.
    if (!detail || details.length !== 1) {
      return;
    }
    if (detail.type === LIFECYCLE_RECOVERY) {
      const ids = detail.grant_ids;
      if (Object.keys(detail).length === 2 && distinctStrings(ids)) {
        return { kind: "recovery", grantIds: ids };
      }
      return;
    }
    return prepareData(detail);
  }

  function prepareData(detail: Detail): PreparedDetails | undefined {
    if (validDataAccessDetail(detail)) {
      return { kind: "data", detail };
    }
    const permission = options.processing?.permission;
    const { processing_permissions: permissions, ...ordinary } = detail;
    if (permission && Array.isArray(permissions) && permissions.length === 1 && permissions[0] === permission) {
      return validDataAccessDetail(ordinary) ? { kind: "data", detail: ordinary, permission } : undefined;
    }
    return undefined;
  }

  // Reaching this step simulates the fixture owner completing authenticated review.
  function approve(prepared: PreparedDetails): Approval | { error: string } {
    if (owner.deny) {
      return { error: "access_denied" };
    }
    if (prepared.kind === "recovery") {
      return prepared.grantIds.every((id) => grants.ownsClientGrant(id, clientId))
        ? prepared
        : { error: "invalid_authorization_details" };
    }
    const terms = approveDetail(prepared.detail, sources, owner);
    if (!terms || (prepared.permission && !owner.approveProcessing)) {
      return { error: "access_denied" };
    }
    return {
      kind: "data",
      selection: {
        ...prepared.detail,
        ...(prepared.permission && { processing_permissions: [prepared.permission] }),
      },
      grant: {
        ...terms,
        version: "0.1.0",
        grant_id: (options.grantId ?? randomUUID)(),
        subject: { id: "fixture-subject" },
        client: { client_id: clientId },
        ...(owner.expiresAt ? { expires_at: owner.expiresAt } : {}),
        ...(prepared.permission && { processing_permissions: [prepared.permission] }),
      },
    };
  }

  function prepareAuthorization(params: URLSearchParams): { prepared: PreparedDetails } | (Record<string, string> & { error: string }) {
    if (params.get("response_type") !== "code") {
      return { error: "unsupported_response_type", error_description: "response_type must be code" };
    }
    if (params.get("code_challenge_method") !== "S256" || !PKCE_CHALLENGE.test(params.get("code_challenge") ?? "")) {
      return { error: "invalid_request", error_description: "code_challenge_method must be S256 and code_challenge must be a valid S256 challenge" };
    }
    const prepared = prepare(params);
    return prepared
      ? { prepared }
      : { error: "invalid_authorization_details", error_description: fixtureSourceDescription(sources) };
  }

  function push(params: URLSearchParams, redirectUris: readonly string[], response: ServerResponse, header?: string) {
    // Authenticate first: an unauthenticated PAR request must not learn
    // which other fields were wrong (redirect_uri, repeats, request_uri).
    if (!client.authenticate(params, header)) {
      if (registration?.redirectUris) {
        oauthJson(response, 400, { error: "invalid_client" });
        return;
      }
      invalidClient(response, header);
      return;
    }
    if (repeats(params) || params.has("request_uri") || params.has("request")) {
      oauthJson(response, 400, { error: "invalid_request", error_description: "PAR requires single-valued fields and must not include request or request_uri" });
      return;
    }
    if (!redirectUris.includes(params.get("redirect_uri") ?? "")) {
      oauthJson(response, 400, { error: "invalid_request", error_description: "redirect_uri must match a registered callback" });
      return;
    }
    const result = prepareAuthorization(params);
    if ("error" in result) {
      oauthJson(response, 400, result);
      return;
    }
    const requestUri = `urn:ietf:params:oauth:request_uri:${randomUUID()}`;
    pushed.set(requestUri, { params, expiresAt: clock() + PAR_SECONDS * 1000 });
    oauthJson(response, 201, { request_uri: requestUri, expires_in: PAR_SECONDS });
    return requestUri;
  }

  function consumePushedRequest(uri: string): URLSearchParams | undefined {
    const pending = pushed.get(uri);
    pushed.delete(uri);
    return pending && pending.expiresAt > clock() ? pending.params : undefined;
  }

  function authorization(incoming: URLSearchParams, redirectUris: readonly string[], response: ServerResponse) {
    if (repeats(incoming) || incoming.has("request")) {
      oauthJson(response, 400, { error: "invalid_request" });
      return;
    }
    if (incoming.get("client_id") !== clientId) {
      oauthJson(response, 400, {
        error: "invalid_client",
      });
      return;
    }
    const uri = incoming.get("request_uri");
    const params = uri === null ? incoming : consumePushedRequest(uri);
    if (!params) {
      oauthJson(response, 400, { error: "invalid_request_uri" });
      return;
    }
    const redirectUri = params.get("redirect_uri");
    if (redirectUri === null || !redirectUris.includes(redirectUri)) {
      oauthJson(response, 400, { error: "invalid_request", error_description: "redirect_uri must match a registered callback" });
      return;
    }
    const result = prepareAuthorization(params);
    if ("error" in result) {
      redirect(response, params, result);
      return;
    }
    const { prepared } = result;
    const approval = approve(prepared);
    if ("error" in approval) {
      redirect(response, params, approval);
      return;
    }
    const code = randomUUID();
    codes.set(code, {
      approval,
      challenge: params.get("code_challenge") ?? "",
      redirectUri,
      expires: clock() + CODE_MS,
    });
    redirect(response, params, { code });
  }

  /** A successful token reply. The S10-token-security-10 fault omits the no-store and no-cache headers. */
  function tokenReply(response: ServerResponse, body: unknown) {
    if (grants.faultEnabled("S10-token-security-10")) {
      response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
      return;
    }
    oauthJson(response, 200, body);
  }

  function redeem(form: URLSearchParams, response: ServerResponse, header?: string) {
    if (repeats(form)) {
      oauthJson(response, 400, { error: "invalid_request" });
      return;
    }
    if (!client.authenticate(form, header)) {
      invalidClient(response, header);
      return;
    }
    const type = form.get("grant_type");
    if (type === "refresh_token") {
      const refresh = form.get("refresh_token");
      const admitted = refresh ? grants.admitRefresh(refresh, clientId) : undefined;
      if (!admitted) {
        oauthJson(response, 400, { error: refresh ? "invalid_grant" : "invalid_request" });
        return;
      }
      const issue = () => {
        const result = admitted();
        options.onTokenIssued?.({ issuedAt: clock(), response: result });
        tokenReply(response, result);
      };
      // S10-token-security-14 fault: the family was checked above, and the successor is issued a moment later without
      // checking again, so a revocation of the family that arrives in between does not stop it.
      if (grants.faultEnabled("S10-token-security-14")) {
        setTimeout(issue, LATE_ISSUANCE_MS);
      } else {
        issue();
      }
      return;
    }
    if (type !== "authorization_code") {
      redeemExtension(type, form, response);
      return;
    }
    redeemCode(form, response);
  }

  function redeemExtension(type: string | null, form: URLSearchParams, response: ServerResponse) {
    if (type !== FIXTURE_PROCESSING_GRANT_TYPE || !options.processing) {
      oauthJson(response, 400, { error: type ? "unsupported_grant_type" : "invalid_request" });
      return;
    }
    const result = options.processing.issue(form, clientId, grants.owner);
    if (result) {
      tokenReply(response, result);
    } else {
      oauthJson(response, 400, { error: "invalid_grant" });
    }
  }

  function redeemCode(form: URLSearchParams, response: ServerResponse) {
    const code = form.get("code") ?? "";
    const verifier = form.get("code_verifier") ?? "";
    const pending = codes.get(code);
    if (
      !pending ||
      pending.expires <= clock() ||
      pending.redirectUri !== form.get("redirect_uri") ||
      !PKCE_VERIFIER.test(verifier) ||
      createHash("sha256").update(verifier).digest("base64url") !== pending.challenge
    ) {
      oauthJson(response, 400, { error: "invalid_grant" });
      return;
    }
    // AS-19a fault: the check above and the consumption below are two steps with a gap between them, as a
    // check-then-act race has, so simultaneous redemptions of one code can each pass the check.
    if (grants.faultEnabled("AS-19a")) {
      setImmediate(() => consumeAndIssue(code, pending, response));
      return;
    }
    consumeAndIssue(code, pending, response);
  }

  function consumeAndIssue(code: string, pending: NonNullable<ReturnType<typeof codes.get>>, response: ServerResponse) {
    // A code is consumed by its first successful redemption. The fault keeps it redeemable so a repeat issues a token.
    if (!grants.faultEnabled("S10-token-security-12")) {
      codes.delete(code);
    }
    const { approval } = pending;
    if (approval.kind === "recovery") {
      const issuedAt = clock();
      const result = grants.issueRecovery(approval.grantIds);
      if (result) {
        options.onTokenIssued?.({ approvedRecoveryGrantIds: approval.grantIds, issuedAt, response: result });
      }
      oauthJson(response, result ? 200 : 400, result ?? { error: "invalid_grant" });
      return;
    }
    const now = clock();
    if (expiryOf(approval.grant.expires_at) <= now) {
      oauthJson(response, 400, { error: "invalid_grant" });
      return;
    }
    const grant = { ...approval.grant, issued_at: new Date(now).toISOString() };
    const result = grants.issue(grant);
    if (!result) {
      oauthJson(response, 400, { error: "invalid_grant" });
      return;
    }
    issued.push({
      selection: approval.selection,
      grant,
      accessToken: result.access_token,
      refreshToken: typeof result.refresh_token === "string" ? result.refresh_token : null,
    });
    options.onTokenIssued?.({ issuedAt: now, response: result });
    tokenReply(response, result);
  }

  function metadata(origin: string, response: ServerResponse) {
    const types =
      metadataOverride.detailTypes === undefined ? [DATA_ACCESS, LIFECYCLE_RECOVERY] : metadataOverride.detailTypes;
    oauthJson(response, 200, {
      ...metadataOverride.extra,
      issuer: origin,
      authorization_endpoint: `${origin}${FIXTURE_AS_PATHS.authorization}`,
      token_endpoint: `${origin}${FIXTURE_AS_PATHS.token}`,
      ...(pushedRequests ? { pushed_authorization_request_endpoint: `${origin}${FIXTURE_AS_PATHS.par}` } : {}),
      // S10-revocation-10 fault: the metadata advertises a revocation endpoint that does not answer.
      revocation_endpoint: grants.faultEnabled("S10-revocation-10")
        ? `${origin}/revoke-unserved`
        : `${origin}${FIXTURE_AS_PATHS.revocation}`,
      pdpp_grant_lifecycle_endpoint: `${origin}${lifecyclePath}`,
      ...(types === null ? {} : { authorization_details_types_supported: types }),
      pdpp_processing_permissions_supported: options.processing ? [options.processing.permission] : [],
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: options.advertisedClientAuthMethods ?? [client.method],
      revocation_endpoint_auth_methods_supported: options.advertisedClientAuthMethods ?? [client.method],
      code_challenge_methods_supported: ["S256"],
    });
  }

  function handle(
    method: string,
    url: URL,
    body: unknown,
    contentType: string | undefined,
    response: ServerResponse,
    authentication?: string
  ) {
    const redirectUris = registration?.redirectUris ?? [registration?.redirectUri ?? `${url.origin}/callback`];
    if (url.pathname === FIXTURE_AS_PATHS.metadata && ["GET", "HEAD"].includes(method)) {
      metadata(url.origin, response);
      return {};
    }
    if (method === "GET" && url.pathname === FIXTURE_AS_PATHS.authorization) {
      authorization(url.searchParams, redirectUris, response);
      return {};
    }
    const endpoint = url.pathname;
    const handlers = new Map<string, typeof redeem>([
      [FIXTURE_AS_PATHS.token, redeem],
      [lifecyclePath, (fields, reply, header) => grants.lifecycle(fields, reply, header, client)],
      [FIXTURE_AS_PATHS.revocation, (fields, reply, header) => grants.revoke(fields, reply, header, client)],
    ]);
    const handler = handlers.get(endpoint);
    if (
      method !== "POST" ||
      !(handler || (pushedRequests && endpoint === FIXTURE_AS_PATHS.par) || endpoint === FIXTURE_AS_PATHS.authorization)
    ) {
      return;
    }
    if (contentType?.split(";")[0]?.trim().toLowerCase() !== FORM) {
      oauthJson(response, 400, { error: "invalid_request" });
      return {};
    }
    const form = new URLSearchParams(typeof body === "string" ? body : "");
    if (handler) {
      handler(form, response, authentication);
      return {};
    }
    if (endpoint === FIXTURE_AS_PATHS.par) {
      return { pushedRequestUri: push(form, redirectUris, response, authentication) };
    }
    authorization(form, redirectUris, response);
    return {};
  }

  return {
    replaceSource: (replacement: ClientFixtureSource) => {
      sources = sources.map((source) => (source.id === replacement.id ? structuredClone(replacement) : source));
    },
    configureMetadata: (override: ClientFixtureAuthorizationMetadata) => {
      metadataOverride = override;
    },
    configureSourceKind: (kind: string | undefined) => {
      for (const source of sources) {
        (source as { kind: string }).kind = kind ?? originalKinds.get(source.id) ?? source.kind;
      }
    },
    configureOwner: (approval: ClientFixtureApproval) => {
      if (approval.expiresAt !== undefined && !isConsentTimeValue(approval.expiresAt, "date-time")) {
        throw new Error("The fixture grant expiry must be a date-time.");
      }
      owner = approval;
    },
    /** Run `decide` as an owner who makes this choice, then restore the earlier owner. */
    async decideAs<T>(approval: ClientFixtureApproval, decide: () => Promise<T>): Promise<T> {
      const prior = owner;
      if (approval.expiresAt !== undefined && !isConsentTimeValue(approval.expiresAt, "date-time")) {
        throw new Error("The fixture grant expiry must be a date-time.");
      }
      owner = approval;
      try {
        return await decide();
      } finally {
        owner = prior;
      }
    },
    grants,
    handle,
    issuedAuthorizations: () => structuredClone(issued),
  };
}

/** Multiple exact registrations in one fixture issuer share its grant store, not their OAuth client credentials. */
export function createFixtureAuthorizationPool(
  clients: readonly ClientFixtureRegistration[],
  options: ClientFixtureAuthorizationOptions,
  issuerFixture?: Parameters<typeof createFixtureAuthorization>[2]
) {
  const first = clients[0];
  if (!first || new Set(clients.map(({ clientId }) => clientId)).size !== clients.length) {
    throw new Error("a fixture issuer needs distinct registered clients");
  }
  const advertisedClientAuthMethods = [...new Set(clients.map((client) => clientCredentials(client).method))];
  const common = { ...options, advertisedClientAuthMethods };
  const primary = createFixtureAuthorization(first, common, issuerFixture);
  const registered = new Map([[first.clientId, primary]]);
  for (const client of clients.slice(1)) {
    registered.set(client.clientId, createFixtureAuthorization(client, common, {
      lifecyclePath: FIXTURE_AS_PATHS.lifecycle,
      ...issuerFixture,
      sharedGrants: primary.grants,
    }));
  }
  const members = [...registered.values()];
  // Pool members share only the grant store, so every fixture-wide
  // configuration must reach each member: configuring the primary alone
  // would judge a secondary client against unconfigured owner/source state.
  return {
    primary,
    members,
    configureOwner: (approval: ClientFixtureApproval) => { for (const m of members) m.configureOwner(approval); },
    configureSourceKind: (kind: string | undefined) => { for (const m of members) m.configureSourceKind(kind); },
    configureMetadata: (override: ClientFixtureAuthorizationMetadata) => { for (const m of members) m.configureMetadata(override); },
    replaceSource: (replacement: ClientFixtureSource) => { for (const m of members) m.replaceSource(replacement); },
    async decideAs<T>(approval: ClientFixtureApproval, decide: () => Promise<T>): Promise<T> {
      // Nest each member's decideAs so every member sees the choice and restores.
      const run = (index: number): Promise<T> =>
        index >= members.length ? decide() : members[index]!.decideAs(approval, () => run(index + 1));
      return run(0);
    },
    issuedAuthorizations: () => members.flatMap((m) => m.issuedAuthorizations()),
    select: (target: URL, body: unknown, authentication?: string) =>
      selectRegisteredClient(registered, primary, fixtureRequestClientId(target, body, authentication)),
  };
}
