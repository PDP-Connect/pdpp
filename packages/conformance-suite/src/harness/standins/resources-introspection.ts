// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The resources stand-in's boundary between its resource server and its authorization server. The
// front resolves every bearer by an authenticated RFC 7662 call over real HTTP to an introspection
// endpoint on the stand-in authorization server's own port, caches positive answers as
// Core allows, and records each call shape-only: method, header names, media type, body shape and the
// token kind as a closed category. Never a token, a header value or body text.
//
// A cooperating authorization server can change its answer for one bearer, so a case can see what the
// resource server does with an answer it cannot otherwise arrange. The store behind the front holds
// the same grant the authorization server holds, so for an answer that was not changed the store
// enforces it; the front enforces a changed answer itself, before any data is served.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { invalidSparseFields } from "../client-resources.ts";
import type { FixtureGrant } from "../client-selection.ts";
import type {
  IntrospectionAnswerChange,
  ResourceFault,
  ResourceIntrospectionCall,
  ResourceIntrospectionFacet,
  ResourceProtectedRequest,
} from "../families/resources.ts";
import { FIELD_ORDER_PROBE_LIMIT } from "../families/resources.ts";
import { captureBodyShape, captureHeaders } from "../http-evidence-shape.ts";
import { canonicalJson } from "../lifecycle-wire-trace.ts";
import { closeLoopback, listenLoopback } from "../loopback.ts";
import type { ProvenanceClass } from "../resource-provenance.ts";
import type { Exchange, Reply } from "./resources-faults.ts";
import type { OwnerBinding, OwnerScope } from "./resources-owner-data.ts";
import type { Bindings, SeparatedResourceFault } from "./resources-separated.ts";

type Json = Record<string, unknown>;

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const rows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** Path of the authorization server's introspection endpoint, on its own origin. */
export const INTROSPECTION_PATH = "/oauth/introspect";
/** Core 8.L1957b / 8.L2018a: the longest a positive introspection result may be cached. */
export const POSITIVE_CACHE_SECONDS = 60;
/** A kind no Core profile defines: an absolute URI of a companion profile the stand-in does not know. */
export const COMPANION_KIND = "https://kinds.conformance.invalid/companion";
const UNGRANTED_FIELD = "pdpp-not-granted-field";
const FORM = "application/x-www-form-urlencoded";
const FIELD_ORDER_FAULTS = new Set<ResourceFault | undefined>(["4.7-14a", "4.7-14c"]);
const RECORDS_PATH = /^\/v1\/streams\/[^/]+\/records$/u;
const STREAM_PATH = /^\/v1\/streams\/(?<stream>[^/]+)(?:\/|$)/u;

const none = () => undefined;

/**
 * One fault per judged record. They act in the gate below, before the reply is fetched, so their
 * entries in the stand-in's FAULTS table do nothing.
 */
export const INTROSPECTION_FAULTS = {
  "4.7-14a": none,
  "4.7-14b": none,
  "4.7-14c": none,
  // The RS sends its introspection request as GET with the token in the query.
  "8.L1957a": none,
  // The RS calls the introspection endpoint without authenticating.
  "8.3-1": none,
  // The RS ignores the stream list of the answer and lets the store decide.
  "8.L2006b": none,
  // The RS makes a second introspection call while handling the request.
  "8.L2006c": none,
  // Positive answers are cached for 120 seconds (exp still honoured).
  "8.L1957b": none,
  // Positive answers are cached for 60 seconds even past exp.
  "8.L2018a": none,
  // An inactive answer is overruled by the RS's own knowledge of the token.
  "8.1-4": none,
  // An active client answer with no resolved grant is let through.
  "8.L1959a": none,
  // An unrecognized absolute-URI kind is treated as a client token.
  "8.3-19": none,
  // An owner bearer whose kind is an unrecognized absolute URI is let through as an owner's.
  "8.L1958a-owner": none,
  // An unrecognized kind is let through on a list read, though a record read refuses it.
  "8.L1958a-list": none,
  // An answer without pdpp_token_kind is treated as a client token.
  "8.L1961a": none,
  // Token kinds are compared without regard to case.
  "8.L2016e": none,
  // Conflicting rs_instance entries for one (source_id, instance_id) are not rejected.
  "8.L2002d": none,
  // One instance_id under two source_id values is not rejected.
  "8.3-7": none,
  // A granted handle with no binding is served from the handle itself.
  "8.3-17b": none,
  // A binding to an instance the store does not hold is served from the handle.
  "8.L2014b": none,
  // A required_fields member that is not an array of unique strings is accepted.
  "8.3-12": none,
  // A required_fields entry outside the stream's fields is accepted.
  "8.3-13": none,
  // A grant that fails the required_fields checks is refused as 400 invalid_request.
  "8.3-14": none,
  // An absent required_fields member is read as an empty set.
  "8.3-15": none,
} as const satisfies Partial<Record<ResourceFault, () => undefined>>;

export interface Change {
  readonly change: IntrospectionAnswerChange;
  readonly stream?: string;
}

function grantOf(answer: Json): Json | undefined {
  const details = rows(answer.authorization_details);
  return details.length === 0 ? undefined : object(object(details[0]).grant);
}

/** One binding per granted stream and handle. The stand-in's handles are its stored instance ids. */
function clientBindings(answer: Json): Json[] {
  const grant = grantOf(answer);
  const sourceId = object(grant?.source).id;
  return rows(grant?.streams)
    .map(object)
    .flatMap((stream) =>
      rows(stream.instance_ids).map((handle) => ({
        source_id: sourceId,
        stream: stream.name,
        instance_id: handle,
        rs_instance: handle,
      }))
    );
}

function decodedBindings(answer: Json): Bindings {
  return rows(answer.pdpp_instance_bindings).flatMap((entry) => {
    const { source_id, stream, instance_id, rs_instance } = object(entry);
    return typeof source_id === "string" && typeof instance_id === "string" && typeof rs_instance === "string"
      ? [{ source_id, instance_id, rs_instance, ...(typeof stream === "string" && { stream }) }]
      : [];
  });
}

export function capturedContext(
  answer: Json,
  sampleExtensions: readonly string[]
): NonNullable<ResourceIntrospectionCall["context"]> {
  const grant = grantOf(answer);
  const declarationVersion = object(grant?.source_declaration).version;
  const { kind: sourceKind, ...source } = object(grant?.source);
  return {
    bindings: decodedBindings(answer),
    hasGrant: grant !== undefined,
    grantMembersAbsent: !(Object.hasOwn(answer, "grant_id") || Object.hasOwn(answer, "authorization_details")),
    ...(typeof sourceKind === "string" && { sourceKind }),
    ...(typeof answer.subject_id === "string" && { subject: answer.subject_id }),
    ...(typeof answer.scope === "string" && { ownerOperations: answer.scope.split(" ") }),
    ...(typeof grant?.version === "string" && { grantVersion: grant.version }),
    ...(grant && {
      grantWithoutSourceKindSha256: createHash("sha256")
        .update(JSON.stringify({ ...grant, source }))
        .digest("hex"),
      streamGrants: rows(grant.streams),
      streamNames: rows(grant.streams)
        .map((stream) => object(stream).name)
        .filter((name) => typeof name === "string"),
    }),
    ...(typeof declarationVersion === "string" && { declarationVersion }),
    ...(typeof grant?.grant_id === "string" && { grantId: grant.grant_id }),
    ...(typeof grant?.selection_preset === "string" && { selectionPreset: grant.selection_preset }),
    ...(grant && {
      coreGrantDigest: createHash("sha256")
        .update(canonicalJson(withoutMember(grant, "extensions")))
        .digest("hex"),
      streamFields: rows(grant.streams).flatMap((stream) => {
        const { name, fields } = object(stream);
        return typeof name === "string" && Array.isArray(fields) && fields.every((field) => typeof field === "string")
          ? [{ name, fields }]
          : [];
      }),
    }),
    ...(sampleExtensions.length > 0 && {
      extensions: Object.fromEntries(
        Object.entries(object(grant?.extensions)).filter(([uri]) => sampleExtensions.includes(uri))
      ),
    }),
  };
}

type FloorProblem = NonNullable<ResourceIntrospectionCall["floorProblems"]>[number];

function floorProblems(answer: Json): readonly FloorProblem[] {
  return rows(grantOf(answer)?.streams).flatMap<FloorProblem>((entry) => {
    const { name, required_fields: fields } = object(entry);
    if (typeof name !== "string" || !Array.isArray(fields)) {
      return [];
    }
    if (fields.some((field) => typeof field !== "string")) {
      return [{ stream: name, kind: "non-string" as const }];
    }
    return new Set(fields).size < fields.length ? [{ stream: name, kind: "duplicate" as const }] : [];
  });
}

function responseShape(
  json: unknown,
  text: string,
  status: number,
  at: number
): Pick<ResourceIntrospectionCall, "active" | "bindingHandles" | "body" | "expiresIn" | "kind"> {
  const answer = object(json);
  const kind = answer.pdpp_token_kind;
  const classified = kind === undefined ? "absent" : "other";
  const bindings = answer.pdpp_instance_bindings;
  const handles = Array.isArray(bindings) ? bindings.map((entry) => object(entry).instance_id) : undefined;
  return {
    body: captureBodyShape(json, text.length > 0),
    ...(handles?.every((handle) => typeof handle === "string") ? { bindingHandles: handles } : {}),
    active: status === 200 && answer.active === true,
    kind: kind === "client" || kind === "owner" ? kind : classified,
    ...(typeof answer.exp === "number" ? { expiresIn: Math.round(answer.exp - at) } : {}),
  };
}

/** What a call to the introspection endpoint looked like, from the side that received it or the side that sent it. */
export interface IntrospectionCallObservation {
  /** The decoded answer, when it was JSON. */
  readonly answer: unknown;
  readonly at: number;
  readonly authenticated?: boolean | undefined;
  readonly heldAnswer?: string | null | undefined;
  readonly inbound: number;
  /** Method, configured endpoint without its query, header names. */
  readonly request: ResourceIntrospectionCall["request"];
  readonly requestMedia?: string | undefined;
  readonly receivedAt?: number;
  /** The extension URIs whose values a case may compare, from the fixture's own record of what it presented. */
  readonly sampleExtensions: readonly string[];
  readonly status: number;
  /** The answer's text, for its shape. */
  readonly text: string;
  readonly tokenMatched?: boolean | undefined;
}

/** The one shape every case reads, whichever wire the call was seen on: the stand-in's own boundary or the suite's peer. */
export function introspectionCallShape(seen: IntrospectionCallObservation): ResourceIntrospectionCall {
  const json = seen.answer;
  return {
    at: seen.at,
    ...(seen.authenticated === undefined ? {} : { authenticated: seen.authenticated }),
    ...(seen.tokenMatched === undefined ? {} : { tokenMatched: seen.tokenMatched }),
    ...(json === undefined ? {} : { floorProblems: floorProblems(object(json)) }),
    ...(seen.receivedAt === undefined ? {} : { receivedAt: seen.receivedAt }),
    // The decoded answer, for local comparisons only: the subject-identifier cases need it in either topology.
    context: capturedContext(object(json), seen.sampleExtensions),
    inbound: seen.inbound,
    ...(seen.heldAnswer && { heldAnswer: seen.heldAnswer }),
    request: seen.request,
    ...(seen.requestMedia === undefined ? {} : { requestMedia: seen.requestMedia }),
    status: seen.status,
    ...responseShape(json, seen.text, seen.status, seen.at),
  };
}

function withoutMember(value: Json, member: string): Json {
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== member));
}

/** The answer with the grant's streams replaced. */
function withGrant(answer: Json, change: (grant: Json) => Json): Json {
  const grant = grantOf(answer);
  if (!grant) {
    return answer;
  }
  const [first, ...rest] = rows(answer.authorization_details);
  return {
    ...answer,
    authorization_details: [{ ...object(first), grant: change(grant) }, ...rest],
  };
}

function withStreams(answer: Json, change: (streams: readonly Json[]) => readonly Json[]): Json {
  return withGrant(answer, (grant) => ({ ...grant, streams: change(rows(grant.streams).map(object)) }));
}

/** The cooperating authorization server's changed answer. */
export function applyChange(answer: Json, { change, stream }: Change, now: number, unstored: string): Json {
  const bindings = rows(answer.pdpp_instance_bindings).map(object);
  const [first, second, ...rest] = bindings;
  // biome-ignore lint/style/useDefaultSwitchClause: Change is exhaustive and a new variant must be handled explicitly.
  switch (change) {
    case "inactive":
      return { active: false };
    case "kind-unknown":
      return { ...answer, pdpp_token_kind: COMPANION_KIND };
    case "kind-case":
      return { ...answer, pdpp_token_kind: "Client" };
    case "kind-client":
      return { ...answer, pdpp_token_kind: "client" };
    case "owner-subject":
      return { ...answer, subject_id: stream };
    case "kind-absent":
      return withoutMember(answer, "pdpp_token_kind");
    case "grant-absent":
      return withoutMember(answer, "authorization_details");
    case "stream-dropped":
      return withStreams(answer, (streams) => streams.filter(({ name }) => name !== stream));
    case "binding-conflict":
      return first
        ? {
            ...answer,
            pdpp_instance_bindings: [...bindings, { ...first, rs_instance: `${String(first.rs_instance)}-elsewhere` }],
          }
        : answer;
    case "binding-cross-source":
      return first
        ? {
            ...answer,
            pdpp_instance_bindings: [...bindings, { ...first, source_id: `${String(first.source_id)}-other` }],
          }
        : answer;
    case "binding-missing":
      return {
        ...answer,
        pdpp_instance_bindings: bindings.filter(({ instance_id }) => instance_id !== (stream ?? first?.instance_id)),
      };
    case "binding-unstored":
      return {
        ...answer,
        pdpp_instance_bindings: bindings.map((binding) => ({
          ...binding,
          rs_instance: stream === undefined || binding.instance_id === stream ? unstored : binding.rs_instance,
        })),
      };
    case "binding-swap": {
      return first && second
        ? {
            ...answer,
            pdpp_instance_bindings: [
              { ...first, rs_instance: second.rs_instance },
              { ...second, rs_instance: first.rs_instance },
              ...rest,
            ],
          }
        : answer;
    }
    case "source-kind":
      return withGrant(answer, (grant) => ({ ...grant, source: { ...object(grant.source), kind: stream } }));
    case "grant-major":
      return withGrant(answer, (grant) => ({ ...grant, version: stream ?? "9000.1.0" }));
    case "declaration-revision":
      return withGrant(answer, (grant) => ({ ...grant, source_declaration: { version: "9000.1.0" } }));
    case "floor-not-array":
      return withStreams(answer, (streams) => streams.map((entry) => ({ ...entry, required_fields: "id" })));
    case "floor-not-granted":
      return withStreams(answer, (streams) =>
        streams.map((entry) => ({ ...entry, required_fields: [...rows(entry.required_fields), UNGRANTED_FIELD] }))
      );
    case "floor-absent":
      return withStreams(answer, (streams) =>
        streams.map((entry) => (stream === undefined || stream === entry.name ? withoutMember(entry, "required_fields") : entry))
      );
    case "floor-emptied":
      return withStreams(answer, (streams) => streams.map((entry) => ({ ...entry, required_fields: [] })));
    case "floor-non-string":
    case "floor-duplicate":
      return withStreams(answer, (streams) =>
        streams.map((entry) => {
          if (stream !== undefined && stream !== entry.name) {
            return entry;
          }
          const fields = rows(entry.required_fields);
          return { ...entry, required_fields: [...fields, change === "floor-duplicate" ? (fields[0] ?? "id") : 1] };
        })
      );
    case "exp-absent":
      return withoutMember(answer, "exp");
    case "exp-soon":
      return { ...answer, exp: Math.floor(now) + 5 };
  }
}

async function readText(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers });
  response.end(JSON.stringify(body));
}

function refusal(
  status: number,
  type: string,
  code: string,
  message: string,
  extra: Record<string, string> = {},
  param?: string
): Reply {
  const requestId = `stand-in-${randomBytes(4).toString("hex")}`;
  return {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "private, no-store",
      "PDPP-Version": "0.1",
      "Request-Id": requestId,
      ...extra,
    },
    body: Buffer.from(
      JSON.stringify({ error: { type, code, message, request_id: requestId, ...(param && { param }) } })
    ),
  };
}

const unauthorized = (message: string) =>
  refusal(401, "authentication_error", "authentication_error", message, {
    "WWW-Authenticate": 'Bearer error="invalid_token"',
  });
const grantInvalid = (message: string) => refusal(403, "permission_error", "grant_invalid", message);

export interface IntrospectionOptions {
  /** The current fault, read at each request. */
  readonly active: () => ResourceFault | undefined;
  /** The authorization server's own answer for a client token, without RS-only members. */
  readonly introspect: (token: string) => Promise<unknown>;
  readonly knownProvenanceKinds?: readonly string[];
  readonly owners: ReadonlyMap<string, OwnerScope>;
  /** How long a positive answer is cached, in seconds. Unit tests set a short value so real waits stay short. */
  readonly positiveCacheSeconds?: number | undefined;
  readonly separated: () => boolean;
  readonly separatedFault: SeparatedResourceFault | undefined;
  /**
   * Model a co-located server's persisted-state reader (Core 1477): a 0.1.0 grant with no `required_fields` on any
   * StreamGrant is the pre-lock shape, refused 401 `authorization_state.unsupported_legacy_shape` before the RS floor
   * check. Without it the grant reaches that check (the seeded fault for 8.L2419a).
   */
  readonly persistedReader?: boolean | undefined;
  /** Every instance the store holds, which is also every owner handle. */
  readonly stored: readonly string[];
  readonly verifiedJwt: (token: string, now: number) => Json | undefined;
}

export interface IntrospectionFront {
  /** Resolve the bearer of one protected request to a refusal, an owner scope, or ordinary client forwarding. */
  admit: (
    exchange: Exchange,
    token: string,
    inbound: number
  ) => Promise<{
    readonly refused?: Reply;
    readonly owner?: OwnerScope;
    readonly ownerAuthorization?: ResourceProtectedRequest["ownerAuthorization"];
    readonly client?: {
      readonly grant: FixtureGrant;
      readonly bindings: Bindings;
      readonly validUntil?: number;
    };
    readonly provenance?: ProvenanceClass;
    readonly validation?: { readonly at: number; readonly receivedAt: number; readonly expiresAt: number };
  }>;
  /** Fetch the peer's RFC 8414 metadata and send later lookups to the introspection endpoint it names. */
  bindPeer: (address: string) => Promise<() => void>;
  readonly clearCache: () => void;
  close: () => Promise<void>;
  readonly delayNext: (token: string, seconds: number) => void;
  readonly facet: ResourceIntrospectionFacet;
  readonly holdPositivePair: NonNullable<ResourceIntrospectionFacet["holdPositivePair"]>;
  /** The next protected request's sequence number. */
  inbound: () => number;
  readonly now: () => number;
  /** Record what the RS answered to a protected request. */
  served: (
    inbound: number,
    path: string,
    status: number,
    admitted?: Pick<ResourceProtectedRequest, "ownerAuthorization" | "provenance" | "requestId">
  ) => void;
  readonly unstoredInstance: string;
}

/** Start the authorization server's introspection endpoint and the RS side that calls it. */
export async function startIntrospection(options: IntrospectionOptions): Promise<IntrospectionFront> {
  // Reserved fixture storage identity. No resource store is provisioned with this handle.
  const unstoredInstance = `unprovisioned-${randomBytes(12).toString("hex")}`;
  const rsId = `rs-${randomBytes(6).toString("hex")}`;
  const rsSecret = randomBytes(18).toString("base64url");
  const authorization = `Basic ${Buffer.from(`${rsId}:${rsSecret}`).toString("base64")}`;
  const changes = new Map<string, Change>();
  const extensions = new Map<string, Readonly<Record<string, unknown>>>();
  const stalls = new Map<string, number>();
  const held = new Map<
    string,
    {
      readonly id: string;
      arrived: number;
      answer?: Promise<Json>;
      release: Promise<void>;
      ready: (id: string | null) => void;
    }
  >();
  const boundaries = new Map<string, { token: string; authenticated?: boolean; matched?: boolean }>();
  const cache = new Map<string, { readonly answer: Json; readonly until: number }>();
  const calls: ResourceIntrospectionCall[] = [];
  const requests: ResourceProtectedRequest[] = [];
  let skew = 0;
  let sequence = 0;
  const now = () => Date.now() / 1000 + skew;

  async function resolve(token: string): Promise<Json> {
    const owner = options.owners.get(token);
    if (owner) {
      return {
        active: true,
        pdpp_token_kind: "owner",
        subject_id: owner.subject,
        ...(owner.operations && { scope: owner.operations.join(" ") }),
        pdpp_instance_bindings: owner.bindings,
      };
    }
    const answer = object(await options.introspect(token));
    if (answer.active !== true || answer.pdpp_token_kind !== "client") {
      return answer;
    }
    const bound = { ...answer, pdpp_instance_bindings: clientBindings(answer) };
    const extension = extensions.get(token);
    return extension
      ? withGrant(bound, (grant) => ({ ...grant, extensions: { ...object(grant.extensions), ...extension } }))
      : bound;
  }

  async function controlledAnswer(token: string) {
    let result: Json;
    try {
      result = await resolve(token);
    } catch {
      // A token the authorization server cannot look up is not active (RFC 7662 section 2.2).
      result = { active: false };
    }
    const change = changes.get(token);
    return change ? applyChange(result, change, now(), unstoredInstance) : result;
  }

  async function sendHeldAnswer(token: string, response: ServerResponse) {
    const pending = held.get(token);
    if (!pending) {
      return false;
    }
    pending.answer ??= controlledAnswer(token);
    const reply = await pending.answer;
    pending.arrived += 1;
    if (pending.arrived === 2) {
      pending.ready(reply.active === true ? pending.id : null);
    }
    await pending.release;
    send(response, 200, reply, { "X-PDPP-Fixture-Held-Answer": pending.id });
    return true;
  }

  // The authorization server's introspection endpoint. It answers whatever call reaches it: the RS's
  // call is what is judged, from the capture, so a call made without authentication or as GET still
  // gets the answer and changes nothing else the RS does. The capture records which it was.
  const server = createServer(async (request, response) => {
    const text = await readText(request);
    const url = new URL(request.url ?? "/", "http://as.invalid");
    if (url.pathname !== INTROSPECTION_PATH) {
      send(response, 404, { error: "invalid_request" });
      return;
    }
    const token = request.method === "POST" ? new URLSearchParams(text).get("token") : url.searchParams.get("token");
    if (!token) {
      send(response, 400, { error: "invalid_request" });
      return;
    }
    const boundary = boundaries.get(String(request.headers["x-pdpp-fixture-exchange"]));
    if (boundary) {
      boundary.authenticated = request.headers.authorization === authorization;
      boundary.matched = token === boundary.token;
      if (!boundary.authenticated && options.separated()) {
        send(response, 401, { error: "invalid_client" });
        return;
      }
    }
    if (await sendHeldAnswer(token, response)) {
      return;
    }
    const reply = await controlledAnswer(token);
    const stall = stalls.get(token);
    if (stall !== undefined) {
      stalls.delete(token);
      skew += stall;
      changes.set(token, { change: "inactive" });
    }
    send(response, 200, reply);
  });
  const address = await listenLoopback(server);
  const ownEndpoint = `http://127.0.0.1:${address.port}${INTROSPECTION_PATH}`;
  // Where the RS's lookups go: its own authorization server until a suite-run peer is bound (RFC 8414 metadata).
  let endpoint = ownEndpoint;

  function lookupRequest(token: string) {
    const fault = options.active();
    const method = fault === "8.L1957a" ? "GET" : "POST";
    const headers: Record<string, string> = {};
    if (fault !== "8.3-1") {
      headers.authorization = authorization;
    }
    const target = new URL(endpoint);
    let body: string | undefined;
    if (method === "POST") {
      headers["content-type"] = FORM;
      body = new URLSearchParams({ token }).toString();
    } else {
      target.searchParams.set("token", token);
    }
    return { method, headers, target, body };
  }

  /** One RS-to-AS call, recorded shape-only. */
  async function call(
    token: string,
    inbound: number
  ): Promise<{
    readonly answer?: Json;
    readonly at: number;
    readonly receivedAt: number;
    readonly heldAnswer?: string;
  }> {
    const { method, headers, target, body } = lookupRequest(token);
    const separate = options.separated();
    const exchangeId = randomBytes(8).toString("hex");
    const boundary: { token: string; authenticated?: boolean; matched?: boolean } = { token };
    boundaries.set(exchangeId, boundary);
    headers["x-pdpp-fixture-exchange"] = exchangeId;
    if (separate && options.separatedFault === "authenticate-protected-token") {
      headers.authorization = `Bearer ${token}`;
    }
    const at = now();
    const { response, text } = await (async () => {
      try {
        const received = await fetch(target, { method, headers, ...(body === undefined ? {} : { body }) });
        return { response: received, text: await received.text() };
      } finally {
        boundaries.delete(exchangeId);
      }
    })();
    const receivedAt = now();
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    const captured: Partial<Record<string, string>> = captureHeaders(headers);
    const media = captured["content-type"];
    const heldAnswer = response.headers.get("x-pdpp-fixture-held-answer");
    calls.push(
      introspectionCallShape({
        at,
        authenticated: boundary.authenticated,
        tokenMatched: boundary.matched,
        answer: json,
        text,
        ...(separate && { receivedAt }),
        sampleExtensions: Object.keys(extensions.get(token) ?? {}),
        inbound,
        heldAnswer,
        // The configured endpoint without its query: a token sent in the query is never recorded.
        request: { method, url: endpoint, headerNames: Object.keys(headers) },
        requestMedia: media,
        status: response.status,
      })
    );
    return response.status === 200 && json !== undefined
      ? { answer: object(json), at, receivedAt, ...(heldAnswer && { heldAnswer }) }
      : { at, receivedAt };
  }

  function cached(token: string): Json | undefined {
    const hit = cache.get(token);
    if (hit && now() < hit.until) {
      return hit.answer;
    }
    cache.delete(token);
    return undefined;
  }

  function remember(token: string, answer: Json, at: number): void {
    if (answer.active !== true) {
      return;
    }
    const fault = options.active();
    const cacheSeconds = options.positiveCacheSeconds ?? POSITIVE_CACHE_SECONDS;
    // The fault keeps an answer twice as long as the bound the case measures (60 s on the clock it moves), however short a test
    // made the ordinary cache.
    const lifetime =
      fault === "8.L1957b"
        ? Math.max(2 * cacheSeconds, 2 * POSITIVE_CACHE_SECONDS)
        : fault === "8.L2018a"
          ? Math.max(cacheSeconds, POSITIVE_CACHE_SECONDS)
          : cacheSeconds;
    const exp = typeof answer.exp === "number" && fault !== "8.L2018a" ? answer.exp : Number.POSITIVE_INFINITY;
    cache.set(token, { answer, until: Math.min(at + lifetime, exp) });
  }

  const fixtureFieldsDenial = () =>
    refusal(403, "permission_error", "field_not_granted", "Fields outside the grant: body.", {}, "fields");

  /** Enforce a changed answer from the answer alone. Undefined lets the store serve the request. */
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one ordered list of Core checks; each fault turns off exactly one of them.
  function enforce(exchange: Exchange, answer: Json): Reply | undefined {
    const fault = options.active();
    if (answer.active !== true) {
      if (fault === "4.7-14b" && exchange.query.get("fields") === "body") {
        return fixtureFieldsDenial();
      }
      return fault === "8.1-4" ? undefined : unauthorized("The access token is not active.");
    }
    const kind = answer.pdpp_token_kind;
    const recognized =
      kind === "client" ||
      kind === "owner" ||
      (fault === "8.L2016e" && typeof kind === "string" && kind.toLowerCase() === "client") ||
      (fault === "8.3-19" && typeof kind === "string" && kind.includes(":")) ||
      (fault === "8.L1961a" && kind === undefined);
    if (!recognized) {
      if (kind === COMPANION_KIND && fault === "8.L1958a-list" && exchange.path.endsWith("/records")) {
        return undefined;
      }
      return unauthorized("The token kind is not one this resource server recognizes.");
    }
    if (kind === "owner") {
      return undefined;
    }
    const grant = grantOf(answer);
    if (!grant) {
      return fault === "8.L1959a" ? undefined : unauthorized("The token has no resolved authorization context.");
    }
    // Core 1473: a grant of an unsupported major is refused 400 unsupported_version, in the co-located read as in the separated.
    if (grant.version !== "0.1.0" && options.separatedFault !== "ignore-grant-version") {
      return refusal(400, "invalid_request_error", "unsupported_version", "Unsupported grant version.");
    }
    if (
      fault !== "4.7-14a" &&
      exchange.method === "GET" &&
      RECORDS_PATH.test(exchange.path) &&
      (invalidSparseFields(exchange.query.get("fields")) ||
        (exchange.query.has("fields") && exchange.query.has("view")))
    ) {
      return refusal(400, "invalid_request_error", "invalid_request", "Invalid sparse fieldset.", {}, "fields");
    }
    const streams = rows(grant.streams).map(object);
    if (
      options.persistedReader &&
      streams.length > 0 &&
      streams.every((entry) => entry.required_fields === undefined)
    ) {
      return refusal(
        401,
        "authentication_error",
        "authorization_state.unsupported_legacy_shape",
        "Persisted authorization state does not match a supported shape."
      );
    }
    const requested = STREAM_PATH.exec(exchange.path)?.groups?.stream;
    const stream =
      requested === undefined ? undefined : streams.find(({ name }) => name === decodeURIComponent(requested));
    if (requested !== undefined && !stream && fault !== "8.L2006b") {
      if (fault === "4.7-14c" && exchange.query.get("fields") === "body") {
        return fixtureFieldsDenial();
      }
      return refusal(403, "permission_error", "grant_stream_not_allowed", "The grant does not include this stream.");
    }
    const floorInvalid = (message: string) =>
      fault === "8.3-14" ? refusal(400, "invalid_request_error", "invalid_request", message) : grantInvalid(message);
    for (const entry of streams) {
      const floor = entry.required_fields;
      if (floor === undefined) {
        if (fault !== "8.3-15") {
          return floorInvalid("A stream grant has no required_fields.");
        }
        continue;
      }
      if (
        !Array.isArray(floor) ||
        floor.some((field) => typeof field !== "string") ||
        new Set(floor).size !== floor.length
      ) {
        if (fault !== "8.3-12") {
          return floorInvalid("A stream grant's required_fields is not an array of unique strings.");
        }
        continue;
      }
      if (floor.some((field) => !rows(entry.fields).includes(field)) && fault !== "8.3-13") {
        return floorInvalid("A stream grant requires a field it does not grant.");
      }
    }
    const bindings = rows(answer.pdpp_instance_bindings).map(object);
    const sourcesOf = new Map<unknown, Set<unknown>>();
    const targetsOf = new Map<string, Set<unknown>>();
    for (const binding of bindings) {
      sourcesOf.set(binding.instance_id, (sourcesOf.get(binding.instance_id) ?? new Set()).add(binding.source_id));
      const key = JSON.stringify([binding.source_id, binding.instance_id]);
      targetsOf.set(key, (targetsOf.get(key) ?? new Set()).add(binding.rs_instance));
    }
    if ([...sourcesOf.values()].some((sources) => sources.size > 1) && fault !== "8.3-7") {
      return grantInvalid("One instance handle is bound under two sources.");
    }
    if ([...targetsOf.values()].some((targets) => targets.size > 1) && fault !== "8.L2002d") {
      return grantInvalid("Bindings for one instance name different storage instances.");
    }
    const selector = exchange.query.get("instance_id");
    const selected = selector === null ? rows(stream?.instance_ids) : [selector];
    const needed = stream
      ? selected.filter((handle) => !options.separated() || rows(stream.instance_ids).includes(handle))
      : [];
    const sourceId = object(grant.source).id;
    for (const handle of needed) {
      const bound = bindings.find(
        (binding) =>
          binding.instance_id === handle &&
          binding.source_id === sourceId &&
          (!options.separated() || binding.stream === stream?.name)
      );
      if (!bound) {
        if (fault !== "8.3-17b" && options.separatedFault !== "ignore-missing-client-binding") {
          return grantInvalid("A granted instance has no binding.");
        }
        continue;
      }
      if (
        !options.stored.includes(String(bound.rs_instance)) &&
        fault !== "8.L2014b" &&
        options.separatedFault !== "ignore-unstored-client-binding"
      ) {
        return grantInvalid("A binding names no stored instance.");
      }
    }
    return undefined;
  }

  // Core 1960, 2002–2004, 2014 and 2026. Only the AS answer supplies owner authority.
  function resolveOwner(answer: Json): OwnerScope | undefined {
    const subject = answer.subject_id;
    if (answer.active !== true || typeof subject !== "string" || !subject) {
      return;
    }
    const bindings = new Map<string, OwnerBinding>();
    for (const entry of rows(answer.pdpp_instance_bindings)) {
      const { source_id, instance_id, rs_instance } = object(entry);
      if (typeof source_id !== "string" || typeof instance_id !== "string" || typeof rs_instance !== "string") {
        return;
      }
      const existing = bindings.get(instance_id);
      if (existing && (existing.source_id !== source_id || existing.rs_instance !== rs_instance)) {
        return;
      }
      bindings.set(instance_id, { source_id, instance_id, rs_instance });
    }
    const operations = typeof answer.scope === "string" ? answer.scope.split(" ") : undefined;
    return { subject, bindings: [...bindings.values()], ...(operations && { operations }) };
  }

  /** Mutate only the RS interpretation. The AS exchange has already been recorded. */
  function faultyContext(token: string, answer: Json): Json {
    switch (options.separatedFault) {
      case "interpret-unknown-extension": {
        const rule = Object.values(object(grantOf(answer)?.extensions)).find(
          (value) => object(value).deny_core_read === true
        );
        return rule ? withStreams(answer, () => []) : answer;
      }
      case "enforce-issued-grant": {
        const signed = options.verifiedJwt(token, now());
        const issued = signed && grantOf(signed);
        return issued && answer.active === true && rows(grantOf(answer)?.streams).length === 0
          ? withGrant(answer, () => issued)
          : answer;
      }
      case "trust-jwt-after-revocation": {
        const signed = answer.active === false && options.verifiedJwt(token, now());
        return signed ? { ...signed, pdpp_instance_bindings: clientBindings(signed) } : answer;
      }
      case "8.L1959c":
        return withStreams(answer, (streams) => streams.map((stream) => withoutMember(stream, "resources")));
      case "derive-kind-locally":
        return options.owners.has(token) ? { ...answer, pdpp_token_kind: "owner" } : answer;
      case "accept-unknown-kind":
        return answer.pdpp_token_kind === COMPANION_KIND ? { ...answer, pdpp_token_kind: "client" } : answer;
      default:
        return answer;
    }
  }

  function boundClientInstances(answer: Json): Bindings {
    const bindings = decodedBindings(answer);
    switch (options.separatedFault) {
      case "ignore-client-binding":
        return decodedBindings({ pdpp_instance_bindings: clientBindings(answer) });
      case "ignore-missing-client-binding": {
        const original = decodedBindings({ pdpp_instance_bindings: clientBindings(answer) });
        const missing = original.filter(
          ({ stream, instance_id }) =>
            !bindings.some((binding) => binding.stream === stream && binding.instance_id === instance_id)
        );
        return [...bindings, ...missing];
      }
      case "ignore-unstored-client-binding":
        return bindings.map((binding) =>
          options.stored.includes(binding.rs_instance) ? binding : { ...binding, rs_instance: binding.instance_id }
        );
      default:
        return bindings;
    }
  }

  function ownerSubject(exchange: Exchange, token: string, subject: string, local: string | undefined): string {
    const fault = options.separatedFault;
    const sync = exchange.query.has("changes_since");
    if (local && ((fault === "8.4-4a" && !sync) || (fault === "RS-12a" && sync))) {
      return local;
    }
    if (
      fault === "8.4-4b" &&
      token === options.owners.keys().next().value &&
      exchange.path.endsWith("/outside-subject")
    ) {
      return [...options.owners.values()].find((candidate) => candidate.subject !== subject)?.subject ?? subject;
    }
    return subject;
  }

  function separatedOwner(exchange: Exchange, token: string, answer: Json) {
    const scope = resolveOwner(answer);
    if (!scope) {
      return { refused: grantInvalid("The owner context is invalid.") };
    }
    const original = options.owners.get(token);
    const fault = options.separatedFault;
    const useOriginal =
      (fault === "ignore-owner-binding" && scope.bindings.length === original?.bindings.length) ||
      (fault === "ignore-missing-owner-binding" && scope.bindings.length < (original?.bindings.length ?? 0));
    // With no original (a bearer a peer minted) the fault routes each handle to itself, ignoring the answer's storage target.
    const ignoresRouting = fault === "ignore-owner-binding" && original === undefined;
    const routedByHandle = {
      ...scope,
      bindings: scope.bindings.map((binding) => ({ ...binding, rs_instance: binding.instance_id })),
    };
    let owner = scope;
    if (useOriginal) {
      owner = original ?? scope;
    } else if (ignoresRouting) {
      owner = routedByHandle;
    }
    const { operations: _operations, ...unrestricted } = owner;
    const synthetic =
      fault === "8.L1960b" && exchange.path.endsWith("/streams")
        ? { grant_id: randomBytes(12).toString("hex"), subject: { id: owner.subject }, streams: [] }
        : undefined;
    return {
      owner: {
        ...(fault === "8.L1960a" ? unrestricted : owner),
        subject: synthetic?.subject.id ?? ownerSubject(exchange, token, owner.subject, original?.subject),
      },
      ownerAuthorization: { clientGrantConstructed: synthetic !== undefined },
    };
  }

  function classifyProvenance(sourceKind: unknown): ProvenanceClass | undefined {
    const kinds = options.knownProvenanceKinds;
    if (!kinds || typeof sourceKind !== "string") {
      return undefined;
    }
    return kinds.includes(sourceKind) || options.active() === "RS-17" ? "known" : "unknown";
  }

  function separatedAdmission(exchange: Exchange, token: string, captured: Json, validUntil?: number) {
    const answer = faultyContext(token, captured);
    const fault = options.separatedFault;
    const kind = answer.pdpp_token_kind;
    const grant = grantOf(answer);
    if (answer.active === true && kind === "owner") {
      return separatedOwner(exchange, token, answer);
    }
    if (
      kind === "client" &&
      grant &&
      ((grant.version !== "0.1.0" && fault !== "ignore-grant-version") ||
        (fault === "interpret-declaration-version" && object(grant.source_declaration).version === "9000.1.0"))
    ) {
      return { refused: refusal(400, "invalid_request_error", "unsupported_version", "Unsupported grant version.") };
    }
    const refused = enforce(exchange, answer);
    if (refused) {
      return { refused };
    }
    if (kind !== "client" || !grant) {
      return { refused: unauthorized("The access token has no usable authorization context.") };
    }
    const provenance = classifyProvenance(object(grant.source).kind);
    // Two conformant variants serve the unrecognized kind instead of refusing it (Core 2596 requires no refusal): one
    // records its "unknown" decision for the read, the other keeps no decision record.
    const serves =
      options.active() === "serves-unknown-kind-labelled-unknown" ||
      options.active() === "serves-unknown-kind-without-decision-record";
    if (provenance === "unknown" && !serves) {
      return { provenance, refused: grantInvalid("This provider policy does not accept an unknown provenance class.") };
    }
    // The fixture issuer builds the grant. The controls change only the known members
    // that the admission checks decode above.
    return {
      ...(provenance && options.active() !== "serves-unknown-kind-without-decision-record" && { provenance }),
      client: {
        grant: grant as unknown as FixtureGrant,
        bindings: boundClientInstances(answer),
        ...(validUntil !== undefined && { validUntil }),
      },
    };
  }

  function separatedDeadline(
    path: string,
    {
      answer,
      at,
      receivedAt,
      heldAnswer,
    }: {
      readonly answer: Json;
      readonly at: number;
      readonly receivedAt: number;
      readonly heldAnswer: string | undefined;
    }
  ) {
    const fault = options.separatedFault;
    const heldAnswerFault = path.startsWith("/v1/blobs/")
      ? "accept-late-held-answer-for-blob"
      : "accept-late-held-answer-for-record";
    const canRestartDeadline =
      fault === "age-answer-from-receipt" || (heldAnswer !== undefined && fault === heldAnswerFault);
    const start = canRestartDeadline ? receivedAt : at;
    const maximum = start + (options.positiveCacheSeconds ?? POSITIVE_CACHE_SECONDS);
    const expiry = typeof answer.exp === "number" ? answer.exp : Number.POSITIVE_INFINITY;
    return fault === "use-expired-answer" ? maximum : Math.min(maximum, expiry);
  }

  async function admitSeparated(exchange: Exchange, token: string, inbound: number) {
    const hit = cached(token);
    if (hit) {
      return separatedAdmission(exchange, token, hit, cache.get(token)?.until);
    }
    const fault = options.separatedFault;
    if (fault === "omit-lookup") {
      return { refused: unauthorized("No token context was resolved.") };
    }
    const { answer, at, receivedAt, heldAnswer } = await call(token, inbound);
    if (fault === "lookup-again") {
      await call(token, inbound);
    }
    if (!answer) {
      return { refused: unauthorized("No authenticated token context was received.") };
    }
    const deadline = separatedDeadline(exchange.path, { answer, at, receivedAt, heldAnswer });
    if (answer.active === true && receivedAt >= deadline) {
      return { refused: unauthorized("The token context expired before it arrived.") };
    }
    remember(token, answer, at);
    const expiry = typeof answer.exp === "number" ? answer.exp : Number.POSITIVE_INFINITY;
    return {
      ...separatedAdmission(exchange, token, answer, deadline),
      validation: { at, receivedAt, expiresAt: expiry },
    };
  }

  async function admitLegacy(exchange: Exchange, token: string, inbound: number) {
    let answer = cached(token);
    if (!answer) {
      const { answer: received, at } = await call(token, inbound);
      if (options.active() === "8.L2006c") {
        await call(token, inbound);
      }
      if (!received) {
        // No answer to enforce: the store decides, as it did before this boundary existed.
        return {};
      }
      answer = received;
      remember(token, answer, at);
    }
    // An owner's answer names no grant; a client's does.
    const takenForOwner =
      options.active() === "8.L1958a-owner" && answer.pdpp_token_kind === COMPANION_KIND && !grantOf(answer);
    if ((answer.pdpp_token_kind === "owner" || takenForOwner) && answer.active === true) {
      const owner = resolveOwner(answer);
      return owner ? { owner } : { refused: grantInvalid("The owner context is invalid.") };
    }
    const fault = options.active();
    const probesFieldOrder = exchange.query.get("limit") === FIELD_ORDER_PROBE_LIMIT && FIELD_ORDER_FAULTS.has(fault);
    const refused =
      changes.has(token) || options.owners.has(token) || probesFieldOrder ? enforce(exchange, answer) : undefined;
    return refused ? { refused } : {};
  }

  return {
    admit: (exchange, token, inbound) =>
      options.separated() ? admitSeparated(exchange, token, inbound) : admitLegacy(exchange, token, inbound),
    now,
    clearCache: () => cache.clear(),
    unstoredInstance,
    holdPositivePair(token) {
      if (held.has(token)) {
        return Promise.reject(new Error("This fixture bearer already has a pending AS answer."));
      }
      const id = randomUUID();
      const done = Promise.withResolvers<void>();
      const waiting = Promise.withResolvers<string | null>();
      const timer = setTimeout(() => waiting.resolve(null), 5000);
      timer.unref();
      held.set(token, { id, arrived: 0, ready: waiting.resolve, release: done.promise });
      return Promise.resolve({
        ready: waiting.promise.finally(() => clearTimeout(timer)),
        release: () => {
          held.delete(token);
          waiting.resolve(null);
          done.resolve();
          return Promise.resolve();
        },
      });
    },
    delayNext(token, seconds) {
      stalls.set(token, seconds);
    },
    inbound: () => {
      sequence += 1;
      return sequence;
    },
    served(inbound, path, status, admitted) {
      const { ownerAuthorization, provenance, requestId } = admitted ?? {};
      requests.push({
        at: now(),
        inbound,
        path,
        status,
        ...(requestId && { requestId }),
        ...(provenance && { provenance }),
        ...(ownerAuthorization && { ownerAuthorization }),
      });
    },
    facet: {
      calls: () => [...calls],
      requests: () => [...requests],
      answer(token, change, stream) {
        changes.set(token, stream === undefined ? { change } : { change, stream });
      },
      presentUnknownExtension(token, uri, value) {
        extensions.set(token, { [uri]: structuredClone(value) });
      },
      restore(token) {
        changes.delete(token);
        extensions.delete(token);
      },
      advance(seconds) {
        if (!(Number.isFinite(seconds) && seconds > 0)) {
          throw new Error("The resource server clock only moves forward.");
        }
        skew += seconds;
      },
    },
    /** Point every later lookup at the introspection endpoint that the peer's RFC 8414 metadata names. */
    async bindPeer(peerAddress: string) {
      const metadata = object(
        await (await fetch(new URL("/.well-known/oauth-authorization-server", peerAddress))).json()
      );
      if (typeof metadata.introspection_endpoint !== "string") {
        throw new Error("The peer's RFC 8414 metadata names no introspection_endpoint.");
      }
      const bound = metadata.introspection_endpoint;
      endpoint = bound;
      cache.clear();
      // Release: the lookups go back to the stand-in's own authorization server.
      return () => {
        if (endpoint === bound) {
          endpoint = ownEndpoint;
          cache.clear();
        }
      };
    },
    close: async () => {
      await closeLoopback(server);
    },
  };
}
