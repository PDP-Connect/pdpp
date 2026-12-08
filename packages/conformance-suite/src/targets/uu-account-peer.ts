// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A controlled Vana Account-shaped peer for assessing UU API (vana-com/uu-api) as a PDPP client.
//
// UU API never talks to a PDPP authorization server first. It pushes a JSON authorization request to a Vana
// Account origin (`POST /api/pdpp/par`), sends the owner's browser to Account (`GET /pdpp/authorize`), and trusts
// the callback only through Account's signed ES256 handoff, verified against Account's published key set
// (`GET /.well-known/pdpp-handoff-jwks.json`). Only then does it discover the authorization and resource servers
// the callback names and redeem the code. This peer serves those three things with a per-run P-256 key held in
// memory, and relays the owner's decision from the suite's own AS stand-in (so the stand-in's owner choices and
// its code, PKCE and redirect checks stay the authority). Each handoff judgement has a fault switch.
//
// The contract is UU API's own (`src/server/pdpp/handoff.ts`, `wire-client.ts`); nothing here is a Vana
// Account implementation, and no key material is ever written anywhere.

import type { KeyObject } from "node:crypto";
import { createSign, generateKeyPairSync, randomUUID } from "node:crypto";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { AuthorizationBrokerExchange } from "../harness/client-adapter.ts";
import { FIXTURE_AS_PATHS } from "../harness/client-oauth.ts";
import type { AccountModel } from "../report/result.ts";

export const HANDOFF_TYP = "pdpp-handoff+jwt";
export const HANDOFF_JWKS_PATH = "/.well-known/pdpp-handoff-jwks.json";
export const ACCOUNT_PAR_PATH = "/api/pdpp/par";
export const ACCOUNT_AUTHORIZE_PATH = "/pdpp/authorize";
export const MIXUP_PREFIX = "/mixup";

const DATA_ACCESS = "https://pdpp.dev/data-access";
const GRANT_LIFECYCLE = "https://pdpp.dev/grant-lifecycle";
/** Members that ask for authority to read or process data; a recovery detail names grants and nothing else. */
const AUTHORITY_MEMBERS = ["fields", "processing", "purpose", "purposes", "read", "retention", "streams"];
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/u;
const REQUEST_URI_SECONDS = 600;
const HANDOFF_SECONDS = 300;
const MAX_BODY = 262_144;
const OTHER_ISSUER = "https://account.invalid";

/** One way the peer's handoff can be wrong; each one is a judgement UU API must refuse. */
export type HandoffFault =
  | "omit"
  | "forge"
  | "wrong-audience"
  | "wrong-subject"
  | "wrong-state"
  | "wrong-issuer"
  | "wrong-type"
  | "expired"
  | "stale"
  | "tamper-iss"
  | "tamper-resource";

export const HANDOFF_FAULTS: readonly HandoffFault[] = [
  "omit",
  "forge",
  "wrong-audience",
  "wrong-subject",
  "wrong-state",
  "wrong-issuer",
  "wrong-type",
  "expired",
  "stale",
  "tamper-iss",
  "tamper-resource",
];

type Json = Record<string, unknown>;

/** What a pushed request carries that a case needs to drive the owner step. The PKCE challenge stays inside the peer. */
export interface PushedAuthorization {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly requestUri: string;
  readonly sourceIds: readonly string[];
  readonly state: string;
}

/** The suite AS stand-in the peer relays the owner's decision from, and how to name UU's source in it. */
export interface AccountPeerBinding {
  readonly clientId?: string;
  readonly fixtureUrl: string;
  readonly resourceUrl?: string;
}

/**
 * A fact about one step of the peer, by shape only (status, error code, whether two values matched). It is private
 * run diagnostics for the suite's operator: never a verdict, and never a credential, key, code or request body.
 */
export type AccountPeerDiagnostic = Readonly<Record<string, boolean | number | string | undefined>>;

/** One finished exchange, by shape only: no body, no credential, no key. */
export interface AccountPeerExchange {
  readonly method: string;
  readonly path: string;
  readonly status: number;
}

/** One recovery request the peer received, by shape only: which detail types it carried, and whether any asks for authority. */
export interface PushedRecovery {
  readonly detailTypes: readonly string[];
  readonly receivedAtMs: number;
  readonly requestsReadOrProcessing: boolean;
  readonly requestUri: string;
}

export interface AccountPeer {
  readonly attach: (binding: AccountPeerBinding) => void;
  readonly authorizationExchanges: () => readonly AuthorizationBrokerExchange[];
  readonly close: () => Promise<void>;
  readonly detach: (clientId?: string) => void;
  /** Exchanges the peer served, in order. */
  readonly exchanges: () => readonly AccountPeerExchange[];
  /** Requests that reached a server the handoff did not vouch for (`tamper-iss`, `tamper-resource`). */
  readonly mixupRequests: () => readonly string[];
  readonly model: AccountModel;
  readonly origin: string;
  /** The most recent pushed request still waiting for its owner step. */
  readonly pending: () => PushedAuthorization | undefined;
  /** Every pushed request the peer accepted. */
  readonly pushes: () => readonly PushedAuthorization[];
  /** Every lifecycle recovery request the peer accepted, one per source, in order. */
  readonly recoveries: () => readonly PushedRecovery[];
  readonly setFault: (fault: HandoffFault | undefined) => void;
}

interface StoredPush extends PushedAuthorization {
  readonly binding?: AccountPeerBinding;
  readonly expiresAt: number;
  readonly requests: readonly {
    readonly challenge: string;
    readonly details: readonly Json[];
    readonly sourceId: string;
  }[];
}

const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** The host and port of a URL, or `unparseable`: enough to tell which loopback name a client used, never a path or query. */
function safeHost(value: string): string {
  try {
    return new URL(value).host;
  } catch {
    return "unparseable";
  }
}

const byName = (a: string, b: string) => a.localeCompare(b);
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

function handoffTimes(fault: HandoffFault | undefined, now: number) {
  if (fault === "expired") {
    return { exp: now - 3000, iat: now - 3600 };
  }
  if (fault === "stale") {
    return { exp: now + HANDOFF_SECONDS, iat: now - 1200 };
  }
  return { exp: now + HANDOFF_SECONDS, iat: now };
}

function jws(header: Json, payload: Json, key: KeyObject): string {
  const signingInput = `${b64(header)}.${b64(payload)}`;
  const signature = createSign("SHA256").update(signingInput).sign({ dsaEncoding: "ieee-p1363", key });
  return `${signingInput}.${signature.toString("base64url")}`;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) {
      throw new Error("body too large");
    }
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function writeJson(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  response
    .writeHead(status, { "Cache-Control": "no-store", "Content-Type": "application/json", ...headers })
    .end(JSON.stringify(body));
}

function validPushedDetail(detail: Json, sourceId: string, recovery: boolean): boolean {
  if (recovery) {
    return (
      detail.type === GRANT_LIFECYCLE &&
      Array.isArray(detail.grant_ids) &&
      detail.grant_ids.length > 0 &&
      detail.grant_ids.every((id) => typeof id === "string" && id.length > 0)
    );
  }
  return detail.type === DATA_ACCESS && isObject(detail.source) && detail.source.id === sourceId;
}

/** Check the pushed request as UU API's wire client builds it; anything else is a malformed request. */
function parsePush(body: unknown, recovery: boolean): Omit<StoredPush, "expiresAt" | "requestUri"> | undefined {
  if (!isObject(body)) {
    return;
  }
  const { client_id: clientId, redirect_uri: redirectUri, state, requests } = body;
  if (
    typeof clientId !== "string" ||
    typeof redirectUri !== "string" ||
    typeof state !== "string" ||
    !(clientId && redirectUri && state) ||
    !Array.isArray(requests) ||
    requests.length === 0
  ) {
    return;
  }
  const parsed: StoredPush["requests"][number][] = [];
  for (const entry of requests) {
    if (!isObject(entry) || typeof entry.source_id !== "string" || !entry.source_id) {
      return;
    }
    const details = entry.authorization_details;
    const [detail] = Array.isArray(details) ? details : [];
    if (
      !(
        Array.isArray(details) &&
        details.length === 1 &&
        isObject(detail) &&
        validPushedDetail(detail, entry.source_id, recovery)
      ) ||
      entry.code_challenge_method !== "S256" ||
      typeof entry.code_challenge !== "string" ||
      !PKCE_CHALLENGE.test(entry.code_challenge) ||
      parsed.some(({ sourceId }) => sourceId === entry.source_id)
    ) {
      return;
    }
    parsed.push({ challenge: entry.code_challenge, details: [detail], sourceId: entry.source_id });
  }
  return {
    clientId,
    redirectUri,
    requests: parsed,
    sourceIds: parsed.map(({ sourceId }) => sourceId),
    state,
  };
}

/** The member names of a pushed detail and of each stream it asks for, never a value: enough to see why a request was refused. */
function shapeOf(details: unknown): string {
  const detail = Array.isArray(details) ? details[0] : details;
  if (!isObject(detail)) {
    return "not-an-object";
  }
  const streams = Array.isArray(detail.streams) ? detail.streams : [];
  const each = streams.map((stream) =>
    isObject(stream) ? `${String(stream.name)}(${Object.keys(stream).sort(byName).join("+")})` : "?"
  );
  return `${Object.keys(detail).sort(byName).join("+")} streams=${each.join(",")}`;
}

/**
 * The shape of each source request in a push that carries a lifecycle recovery detail, or undefined when the push is
 * not a recovery push. The peer records each receive before deciding whether it can forward the request.
 */
export function recoveryShapes(body: unknown): Omit<PushedRecovery, "receivedAtMs" | "requestUri">[] | undefined {
  if (!(isObject(body) && Array.isArray(body.requests)) || body.requests.length === 0) {
    return;
  }
  const rows = body.requests.map((entry) => {
    const details: unknown[] =
      isObject(entry) && Array.isArray(entry.authorization_details) ? entry.authorization_details : [];
    const objects = details.filter(isObject);
    return {
      detailTypes: objects.map((detail) => String(detail.type)),
      requestsReadOrProcessing: objects.some(
        (detail) => detail.type === DATA_ACCESS || AUTHORITY_MEMBERS.some((member) => member in detail)
      ),
    };
  });
  return rows.some((row) => row.detailTypes.includes(GRANT_LIFECYCLE)) ? rows : undefined;
}

interface Decision {
  readonly code?: string;
  readonly error?: string;
  readonly sourceId: string;
}

/**
 * Ask the stand-in AS for one source as an Account would for the owner: one inline authorization request carrying
 * UU API's authorization detail exactly as pushed, whose redirect carries the code or the owner's refusal. The request
 * is a plain GET so the stand-in logs every parameter a case reads.
 */
async function relay(
  binding: AccountPeerBinding,
  push: StoredPush,
  request: StoredPush["requests"][number],
  diagnose: (diagnostic: AccountPeerDiagnostic) => void
): Promise<Decision> {
  const approval = await fetch(
    `${binding.fixtureUrl}/authorize?${new URLSearchParams({
      authorization_details: JSON.stringify(request.details),
      client_id: push.clientId,
      code_challenge: request.challenge,
      code_challenge_method: "S256",
      redirect_uri: push.redirectUri,
      response_type: "code",
      state: push.state,
    })}`,
    { redirect: "manual" }
  );
  const location = approval.headers.get("location");
  if (!location) {
    // The stand-in refused the request itself, so there is no owner decision to relay.
    const refusal: unknown = await approval.json().catch(() => undefined);
    diagnose({
      event: "relay-refused",
      refusal: isObject(refusal) && typeof refusal.error === "string" ? refusal.error : undefined,
      status: approval.status,
    });
    return { error: "server_error", sourceId: request.sourceId };
  }
  const result = new URL(location).searchParams;
  const code = result.get("code");
  diagnose({
    code: code !== null,
    error: result.get("error") ?? undefined,
    event: "relay-decided",
    ...(code === null ? { requested: shapeOf(request.details) } : {}),
    status: approval.status,
  });
  return code
    ? { code, sourceId: request.sourceId }
    : { error: result.get("error") ?? "server_error", sourceId: request.sourceId };
}

/** Start the peer on a loopback port (0 picks one). The suite process owns it; `close` ends it. */
export async function startAccountPeer(
  options: {
    readonly checkDataAccessSupport?: boolean;
    readonly diagnose?: (diagnostic: AccountPeerDiagnostic) => void;
    readonly port?: number;
  } = {}
): Promise<AccountPeer> {
  const diagnose = options.diagnose ?? (() => undefined);
  const published = generateKeyPairSync("ec", { namedCurve: "P-256" });
  // A second key the key set never lists, for the `forge` fault. Both exist only in this process.
  const unpublished = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const kid = randomUUID();
  const jwk = { ...published.publicKey.export({ format: "jwk" }), alg: "ES256", kid, use: "sig" };
  const pushes = new Map<string, StoredPush>();
  const accepted: PushedAuthorization[] = [];
  const recovered: PushedRecovery[] = [];
  const log: AccountPeerExchange[] = [];
  const authorizationLog: AuthorizationBrokerExchange[] = [];
  const mixups: string[] = [];
  let binding: AccountPeerBinding | undefined;
  const clientBindings = new Map<string, AccountPeerBinding>();
  let fault: HandoffFault | undefined;
  let origin = "";

  /** Record the observed request shape before deciding whether it can be relayed to the owner. */
  function recordRecovery(shapes: readonly Omit<PushedRecovery, "receivedAtMs" | "requestUri">[], requestUri: string) {
    const receivedAtMs = Date.now();
    for (const shape of shapes) {
      recovered.push({ ...shape, receivedAtMs, requestUri });
    }
    diagnose({ event: "recovery-pushed", sources: shapes.length });
  }

  function handoff(push: StoredPush, issuer: string, resource: string): string | undefined {
    if (fault === "omit") {
      return;
    }
    const now = Math.floor(Date.now() / 1000);
    const times = handoffTimes(fault, now);
    const payload = {
      aud: fault === "wrong-audience" ? `${push.clientId}/other` : push.clientId,
      iss: fault === "wrong-issuer" ? OTHER_ISSUER : origin,
      pdpp_iss: issuer,
      pdpp_resource: resource,
      state: fault === "wrong-state" ? `${push.state}-other` : push.state,
      sub: fault === "wrong-subject" ? `${push.requestUri}-other` : push.requestUri,
      ...times,
    };
    const header = { alg: "ES256", kid, typ: fault === "wrong-type" ? "JWT" : HANDOFF_TYP };
    return jws(header, payload, fault === "forge" ? unpublished.privateKey : published.privateKey);
  }

  function callback(push: StoredPush, bound: AccountPeerBinding, decisions: readonly Decision[]): URL {
    const target = new URL(push.redirectUri);
    target.searchParams.set("state", push.state);
    const issuer = bound.fixtureUrl;
    const resource = bound.resourceUrl ?? issuer;
    target.searchParams.set("iss", fault === "tamper-iss" ? `${origin}${MIXUP_PREFIX}` : issuer);
    const approved = decisions.filter(({ code }) => code !== undefined);
    if (approved.length === 0) {
      target.searchParams.set("error", decisions[0]?.error ?? "access_denied");
      return target;
    }
    if (decisions.length === 1) {
      target.searchParams.set("code", approved[0]?.code as string);
    } else {
      const results = decisions.map(({ code, error, sourceId }) =>
        code === undefined ? { error, source_id: sourceId } : { code, source_id: sourceId }
      );
      target.searchParams.set("results", Buffer.from(JSON.stringify(results)).toString("base64url"));
    }
    target.searchParams.set("resource", fault === "tamper-resource" ? `${origin}${MIXUP_PREFIX}` : resource);
    const signed = handoff(push, issuer, resource);
    if (signed) {
      target.searchParams.set("handoff", signed);
    }
    return target;
  }

  /**
   * Account's current AS probe checks only for a JSON HTTP 200 using HEAD. The opted-in behavior
   * inspects the advertisement as well and withholds the request when data access is unsupported.
   */
  const model: AccountModel = options.checkDataAccessSupport === true ? "account-data-access-check" : "current-account";
  async function allowsDataAccess(issuer: string): Promise<boolean> {
    const checkSupport = model === "account-data-access-check";
    const response = await fetch(new URL(FIXTURE_AS_PATHS.metadata, issuer), {
      method: checkSupport ? "GET" : "HEAD",
      redirect: "manual",
    });
    if (response.status !== 200 || !response.headers.get("content-type")?.includes("application/json")) {
      await response.body?.cancel();
      return false;
    }
    if (!checkSupport) {
      return true;
    }
    const metadata: unknown = await response.json().catch(() => undefined);
    if (!isObject(metadata)) {
      return false;
    }
    const advertised = metadata.authorization_details_types_supported;
    const supportsDataAccess = Array.isArray(advertised) && advertised.includes(DATA_ACCESS);
    authorizationLog.push({ issuer, kind: "metadata", supportsDataAccess });
    return supportsDataAccess;
  }

  async function authorize(url: URL, response: ServerResponse): Promise<number> {
    const requestUri = url.searchParams.get("request_uri") ?? "";
    const push = pushes.get(requestUri);
    pushes.delete(requestUri);
    if (!push || push.expiresAt <= Date.now() || url.searchParams.get("client_id") !== push.clientId) {
      writeJson(response, 400, { error: "invalid_request_uri" });
      return 400;
    }
    const bound = push.binding;
    if (!bound) {
      writeJson(response, 503, { error: "temporarily_unavailable" });
      return 503;
    }
    const decisions: Decision[] = [];
    const dataAccess = push.requests.some(({ details }) => details.some(({ type }) => type === DATA_ACCESS));
    if (dataAccess && !(await allowsDataAccess(bound.fixtureUrl))) {
      const refused = push.requests.map(({ sourceId }) => ({ error: "access_denied", sourceId }));
      response.writeHead(302, { "Cache-Control": "no-store", Location: callback(push, bound, refused).href }).end();
      return 302;
    }
    for (const request of push.requests) {
      if (dataAccess) {
        authorizationLog.push({ issuer: bound.fixtureUrl, kind: "forward" });
      }
      // biome-ignore lint/performance/noAwaitInLoops: the owner answers one source at a time, in order.
      decisions.push(await relay(bound, push, request, diagnose));
    }
    response.writeHead(302, { "Cache-Control": "no-store", Location: callback(push, bound, decisions).href }).end();
    return 302;
  }

  /** Accept a pushed request, a recovery request, or refuse a malformed one. Returns the status it answered. */
  async function acceptPush(request: IncomingMessage, response: ServerResponse): Promise<number> {
    const body = await readJson(request).catch(() => undefined);
    const requestUri = `urn:ietf:params:oauth:request_uri:${randomUUID()}`;
    const recovery = recoveryShapes(body);
    if (recovery) {
      recordRecovery(recovery, requestUri);
    }
    const parsed = parsePush(body, recovery !== undefined);
    if (!parsed) {
      writeJson(response, 400, { error: "invalid_request" });
      return 400;
    }
    const bound = clientBindings.get(parsed.clientId) ?? binding;
    const stored: StoredPush = {
      ...parsed,
      ...(bound ? { binding: bound } : {}),
      expiresAt: Date.now() + REQUEST_URI_SECONDS * 1000,
      requestUri,
    };
    pushes.set(requestUri, stored);
    if (!recovery) {
      accepted.push({
        clientId: stored.clientId,
        redirectUri: stored.redirectUri,
        requestUri,
        sourceIds: stored.sourceIds,
        state: stored.state,
      });
    }
    diagnose({
      clientIdIsFixture: stored.clientId === "fixture-client",
      event: "pushed",
      redirectHost: safeHost(stored.redirectUri),
      sources: stored.sourceIds.length,
    });
    writeJson(response, 201, { expires_in: REQUEST_URI_SECONDS, request_uri: requestUri });
    return 201;
  }

  const server: Server = createServer(async (request, response) => {
    response.setHeader("Connection", "close");
    const url = new URL(request.url ?? "/", origin);
    const finish = (status: number) => log.push({ method: request.method ?? "GET", path: url.pathname, status });
    try {
      if (url.pathname.startsWith(MIXUP_PREFIX)) {
        mixups.push(`${request.method} ${url.pathname}`);
        writeJson(response, 404, { error: "not_found" });
        finish(404);
      } else if (request.method === "GET" && url.pathname === HANDOFF_JWKS_PATH) {
        writeJson(response, 200, { keys: [jwk] });
        finish(200);
      } else if (request.method === "POST" && url.pathname === ACCOUNT_PAR_PATH) {
        finish(await acceptPush(request, response));
      } else if (request.method === "GET" && url.pathname === ACCOUNT_AUTHORIZE_PATH) {
        finish(await authorize(url, response));
      } else {
        writeJson(response, 404, { error: "not_found" });
        finish(404);
      }
    } catch {
      if (!response.headersSent) {
        writeJson(response, 500, { error: "server_error" });
      }
      finish(500);
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("The Account peer has no address.");
  }
  origin = `http://127.0.0.1:${address.port}`;
  return {
    authorizationExchanges: () => authorizationLog.slice(),
    model,
    attach: (next) => {
      if (next.clientId) {
        clientBindings.set(next.clientId, next);
      } else {
        binding = next;
      }
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
    detach: (clientId) => {
      if (clientId) {
        clientBindings.delete(clientId);
      } else {
        binding = undefined;
      }
      fault = undefined;
    },
    exchanges: () => log.slice(),
    mixupRequests: () => mixups.slice(),
    origin,
    pending: () => [...pushes.keys()].map((uri) => accepted.find(({ requestUri }) => requestUri === uri)).at(-1),
    pushes: () => accepted.slice(),
    recoveries: () => recovered.slice(),
    setFault: (next) => {
      fault = next;
    },
  };
}
