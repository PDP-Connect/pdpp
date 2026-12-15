// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite's own peer authorization server. A separated resource server under test is pointed at it
// (the `peers` control, kind `external-as`) and asks it, over real HTTP, what each bearer means: RFC 8414
// metadata to find the introspection endpoint, then RFC 7662 introspection. The suite mints each bearer
// here with a scripted answer: active or not, an `exp` in the past or soon, members missing or malformed,
// an unknown kind, wrong or swapped instance bindings, an answer held until released or delayed in real
// time. What the product does with the answer is read only from the product's own HTTP replies to the
// suite's reads. This server's log says which answer it served and whether the RS asked at all; it never
// says what the RS did with the answer.

import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import type { IntrospectionAnswerChange } from "./families/resources.ts";
import { captureHeaderNames } from "./http-evidence-shape.ts";
import { closeLoopback, listenLoopback } from "./loopback.ts";
import type { Change } from "./standins/resources-introspection.ts";
import { applyChange } from "./standins/resources-introspection.ts";

type Json = Record<string, unknown>;

export const PEER_INTROSPECTION_PATH = "/oauth/introspect";
export const PEER_METADATA_PATH = "/.well-known/oauth-authorization-server";
const PEER_TOKEN_PATH = "/oauth/token";
/** The instance an `unstored` binding names; the peer cannot know the RS's stores, so it reserves one it never provisioned. */
const BASIC = /^Basic\s+\S+/iu;
const UNSTORED = "peer-unprovisioned-instance";
/** The instance a peer answer of the `binding-unstored` change names: one the peer reserved and no store was given. */
export const PEER_UNSTORED_INSTANCE = UNSTORED;

/** One scripted bearer. The answer is built at the moment the RS asks, on the peer's real clock. */
export interface PeerScript {
  /** The honest answer for this bearer before any change: what a conforming AS would say. */
  readonly answer: Json;
  /** A change from `applyChange`, applied to the answer (inactive, kind, binding, floor and exp variants). */
  readonly change?: IntrospectionAnswerChange;
  /** Real milliseconds to wait before answering. */
  readonly delayMs?: number;
  /** Top-level members removed after the change (a missing required member). */
  readonly drop?: readonly string[];
  /** `exp` in seconds after the peer answers; negative is already past. Absent keeps the answer's own `exp`. */
  readonly expiresInSeconds?: number;
  /** A name for the log. Never a token. */
  readonly label: string;
  /** The stream, handle or value a change is aimed at. */
  readonly selector?: string;
  /** Top-level members set after the change (a malformed required member). */
  readonly set?: Readonly<Record<string, unknown>>;
}

/** What the peer logs for one call the RS made to it. Shape only: no token, header value or body text. */
export interface PeerCall {
  readonly answeredAt: number;
  /** Whether the call carried the credential this peer expects. Present only when the peer was started with an introspection client. */
  readonly authenticated?: boolean;
  /** Whether a Basic credential was present. Its value is never kept. */
  readonly basicPresent: boolean;
  readonly headerNames: readonly string[];
  readonly label: string;
  readonly mediaType: string | undefined;
  readonly method: string;
  readonly path: string;
  readonly receivedAt: number;
  /** The members of the answer served, for local comparison. */
  readonly served: Json;
  readonly status: number;
  /** Whether the bearer asked about was sent in the query (a GET) and not in a form body. */
  readonly tokenInQuery: boolean;
  /** A stable name for the bearer asked about: the token's digest prefix, never the token. */
  readonly tokenRef: string;
}

/** What the suite hands a separated resource server so it can call this peer: the credential it authenticates with. */
export interface IntrospectionClient {
  readonly id: string;
  readonly secret: string;
}

export interface PeerAsOptions {
  /**
   * The introspection client the peer expects (RFC 7662 section 2.1, `client_secret_basic`). With it the peer refuses a call
   * that does not carry it (401 `invalid_client`) and says in its log whether each call did. Without it the peer answers any
   * caller and logs only whether a Basic credential was present.
   */
  readonly introspectionClient?: IntrospectionClient;
}

export interface PeerAs {
  /** Origin the RS is pointed at. The issuer in the metadata equals it. */
  readonly address: string;
  readonly calls: () => readonly PeerCall[];
  readonly callsFor: (token: string) => readonly PeerCall[];
  readonly close: () => Promise<void>;
  /** Withhold the answer for this bearer until `release` runs. The RS's call stays open meanwhile. */
  readonly hold: (token: string) => { readonly arrived: Promise<void>; readonly release: () => void };
  /**
   * Answer for a bearer some other party issued (the product's own authorization server) from now on, following the script.
   * The peer cannot know such a bearer's grant: the suite states it, from the grant the product showed it.
   */
  readonly enroll: (token: string, script: PeerScript) => void;
  /** A fresh opaque bearer whose introspection answer follows the script. */
  readonly mint: (script: PeerScript) => string;
  /** Replace what later answers for this bearer change. `undefined` takes the change back, so the honest answer returns. */
  readonly rescript: (token: string, patch: { readonly [Name in "change" | "selector" | "drop" | "set" | "expiresInSeconds" | "delayMs"]?: PeerScript[Name] | undefined }) => boolean;
  readonly now: () => number;
}

export const tokenRef = (token: string): string => createHash("sha256").update(token).digest("hex").slice(0, 12);

async function readText(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function send(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(JSON.stringify(body));
}

/** RFC 8414 metadata for the peer at `origin`. */
function metadataFor(origin: string): Json {
  return {
    issuer: origin,
    token_endpoint: `${origin}${PEER_TOKEN_PATH}`,
    introspection_endpoint: `${origin}${PEER_INTROSPECTION_PATH}`,
    introspection_endpoint_auth_methods_supported: ["client_secret_basic"],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
  };
}

/** The answer the peer gives for one script at `now` seconds on its clock. */
export function scriptedAnswer(script: PeerScript, now: number): Json {
  const base: Json =
    script.expiresInSeconds === undefined
      ? { ...script.answer }
      : { ...script.answer, exp: Math.floor(now) + script.expiresInSeconds };
  const change: Change | undefined = script.change && {
    change: script.change,
    ...(script.selector !== undefined && { stream: script.selector }),
  };
  const changed = change ? applyChange(base, change, now, UNSTORED) : base;
  const without = Object.fromEntries(Object.entries(changed).filter(([name]) => !script.drop?.includes(name)));
  return { ...without, ...script.set };
}

/** Start the peer on a loopback port. The caller closes it. */
export async function startPeerAs(options: PeerAsOptions = {}): Promise<PeerAs> {
  const { introspectionClient } = options;
  const expected = introspectionClient
    ? `Basic ${Buffer.from(`${introspectionClient.id}:${introspectionClient.secret}`).toString("base64")}`
    : undefined;
  const scripts = new Map<string, PeerScript>();
  const holds = new Map<string, { readonly arrived: () => void; readonly released: Promise<void> }>();
  const calls: (PeerCall & { readonly token: string })[] = [];
  let origin = "";
  const now = () => Date.now() / 1000;

  async function introspect(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    const receivedAt = now();
    const text = await readText(request);
    const token = request.method === "POST" ? new URLSearchParams(text).get("token") : url.searchParams.get("token");
    if (!token) {
      send(response, 400, { error: "invalid_request" });
      return;
    }
    const script = scripts.get(token);
    const authenticated = expected === undefined ? undefined : request.headers.authorization === expected;
    const header = {
      basicPresent: BASIC.test(request.headers.authorization ?? ""),
      headerNames: Object.keys(captureHeaderNames(Object.keys(request.headers))),
      mediaType: request.headers["content-type"]?.split(";")[0]?.trim(),
    };
    if (authenticated === false) {
      // An unauthenticated caller is told nothing about the bearer; the call is kept so a case can see it was made.
      const refused = { error: "invalid_client" };
      calls.push({
        token,
        tokenRef: tokenRef(token),
        label: script?.label ?? "unknown-bearer",
        method: request.method ?? "GET",
        path: url.pathname,
        ...header,
        authenticated: false,
        tokenInQuery: request.method !== "POST",
        receivedAt,
        answeredAt: now(),
        status: 401,
        served: refused,
      });
      response.writeHead(401, { "Content-Type": "application/json", "Cache-Control": "no-store", "WWW-Authenticate": 'Basic realm="introspection"' });
      response.end(JSON.stringify(refused));
      return;
    }
    const hold = holds.get(token);
    if (hold) {
      hold.arrived();
      await hold.released;
    }
    if (script?.delayMs) {
      await new Promise((resolve) => setTimeout(resolve, script.delayMs));
    }
    // A bearer this peer never minted is not active (RFC 7662 section 2.2).
    const served = script ? scriptedAnswer(script, now()) : { active: false };
    calls.push({
      token,
      tokenRef: tokenRef(token),
      label: script?.label ?? "unknown-bearer",
      method: request.method ?? "GET",
      path: url.pathname,
      ...header,
      ...(authenticated !== undefined && { authenticated }),
      tokenInQuery: request.method !== "POST",
      receivedAt,
      answeredAt: now(),
      status: 200,
      served,
    });
    send(response, 200, served);
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://peer.invalid");
    if (request.method === "GET" && url.pathname === PEER_METADATA_PATH) {
      send(response, 200, metadataFor(origin));
      return;
    }
    if (url.pathname === PEER_TOKEN_PATH) {
      // Bearers are minted in the suite's process; this server issues nothing over HTTP.
      send(response, 400, { error: "unsupported_grant_type" });
      return;
    }
    if (url.pathname !== PEER_INTROSPECTION_PATH) {
      send(response, 404, { error: "invalid_request" });
      return;
    }
    await introspect(request, response, url);
  });
  const address = await listenLoopback(server);
  origin = `http://127.0.0.1:${address.port}`;
  const strip = ({ token: _token, ...call }: PeerCall & { readonly token: string }): PeerCall => call;

  return {
    address: origin,
    now,
    enroll(token, script) {
      scripts.set(token, script);
    },
    mint(script) {
      const token = `peer-${randomBytes(18).toString("base64url")}`;
      scripts.set(token, script);
      return token;
    },
    rescript(token, patch) {
      const script = scripts.get(token);
      if (!script) {
        return false;
      }
      const merged = { ...script, ...patch };
      scripts.set(token, Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== undefined)) as unknown as PeerScript);
      return true;
    },
    hold(token) {
      const arrived = Promise.withResolvers<void>();
      const released = Promise.withResolvers<void>();
      holds.set(token, { arrived: () => arrived.resolve(), released: released.promise });
      return {
        arrived: arrived.promise,
        release: () => {
          holds.delete(token);
          released.resolve();
        },
      };
    },
    calls: () => calls.map(strip),
    callsFor: (token) => calls.filter((call) => call.token === token).map(strip),
    close: async () => {
      for (const { arrived } of holds.values()) {
        arrived();
      }
      holds.clear();
      await closeLoopback(server);
    },
  };
}
