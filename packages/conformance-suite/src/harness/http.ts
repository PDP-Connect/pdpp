// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The evidence-capturing HTTP client every case speaks through.
//
// Two reasons this exists rather than bare `fetch`. First, evidence: a `fail`
// has to carry the exchange that produced it, and capturing that at the call
// site in every test would be both noisy and easy to forget. Second, redaction:
// reports are published under the governance programme's public-results model,
// so bearer tokens must never reach a report file. Redaction happens here, on
// the way into the record, rather than as a cleanup pass that can be skipped.

import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import type { Evidence } from "../report/result.ts";
import {
  CORE_QUERY_ROUTES,
  isEvidenceQueryName,
  isEvidenceRouteSegment,
  REDACTED_TARGET_ORIGIN,
} from "./evidence-routes.ts";
import type { CapturedExchange, CapturedRequest } from "./http-evidence-shape.ts";
import { captureBodyShape, captureHeaderNames, captureHeaders } from "./http-evidence-shape.ts";
import { CaseStop, stop } from "./stop.ts";

export const CORE_HTTP_VERSION = "0.1";
/**
 * The record that holds the duty that an RS selects Core 0.1 on a read. A read that finds another version cannot judge
 * its own behavior, so its case is Not run and names this record, which carries the failure.
 */
export const VERSION_ASSERTION_RECORD_ID = "8.17-12";
export const PDPP_VERSION_HEADER = "PDPP-Version";

/**
 * A status that establishes no protocol decision: Core defines 429 rate_limit_exceeded (2431),
 * and permits 503 temporarily_unavailable at the authorization server (1739, 1825). Redirects,
 * transport failures, and transient gateway/time-out statuses likewise leave the leg unobserved.
 */
export function isNonDecision(status: number): boolean {
  return status === 0 || (status >= 300 && status < 400) || [408, 429, 502, 503, 504].includes(status);
}

/** A refusal or interruption before record validation cannot establish how expansion was handled. */
export function expansionValidationUnavailable(status: number): boolean {
  return status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;
}

const REDACTED = "<redacted>";
const TRAILING_SLASH = /\/$/u;
const MASKED_SEGMENT = encodeURIComponent(REDACTED);

interface EvidenceRoutes {
  readonly baseOrigins?: ReadonlySet<string> | undefined;
  readonly exact?: URL | undefined;
  readonly queryBase?: URL | undefined;
}

const caseRoutes = new AsyncLocalStorage<EvidenceRoutes>();

/** Bind discovery routes to this case, never to a process-wide or cross-target allowlist. */
export function withEvidenceRoutes<T>(
  baseUrl: string,
  queryBase: string | undefined,
  metadataPath: string | undefined,
  run: () => T,
  authorizationServerUrl?: string
): T {
  return caseRoutes.run(
    {
      // Only run configuration is trusted. Discovery URLs below may locate path
      // positions but cannot add an origin to the publication allowlist.
      baseOrigins: new Set(
        [baseUrl, authorizationServerUrl].flatMap((configured) => {
          const url = configured ? URL.parse(configured) : null;
          return url && (url.protocol === "https:" || url.protocol === "http:") ? [url.origin] : [];
        })
      ),
      exact: metadataPath ? (URL.parse(metadataPath, baseUrl) ?? undefined) : undefined,
      queryBase: queryBase ? (URL.parse(queryBase, baseUrl) ?? undefined) : undefined,
    },
    run
  );
}

function routeBaseIndex(url: URL, queryBase: URL | undefined): number {
  const prefix = queryBase?.origin === url.origin ? queryBase.pathname.replace(TRAILING_SLASH, "") : "";
  return prefix && (url.pathname === prefix || url.pathname.startsWith(`${prefix}/`)) ? prefix.split("/").length : 1;
}

const STREAM_ROUTE = CORE_QUERY_ROUTES.streams.slice(1);
const RECORD_ROUTE = CORE_QUERY_ROUTES.records.slice(1);
const STATIC_CHILDREN: Readonly<Record<string, readonly string[]>> = {
  ".well-known": ["oauth-authorization-server", "oauth-protected-resource"],
  oauth: ["token"],
  v1: [STREAM_ROUTE, CORE_QUERY_ROUTES.blobs.slice(1)],
};

function routeSegments(segments: readonly string[], first: number, allowRecord: boolean): ReadonlySet<number> {
  const literal = new Set<number>();
  const root = segments[first];
  const second = segments[first + 1];
  if (root && isEvidenceRouteSegment(root)) {
    literal.add(first);
  }
  if (root && second && Object.hasOwn(STATIC_CHILDREN, root) && STATIC_CHILDREN[root]?.includes(second)) {
    literal.add(first + 1);
  }
  const streamSlot = root === "v1" && second === STREAM_ROUTE ? first + 1 : first;
  if (
    allowRecord &&
    segments[streamSlot] === STREAM_ROUTE &&
    segments[streamSlot + 1] &&
    segments[streamSlot + 2] === RECORD_ROUTE
  ) {
    literal.add(streamSlot + 2);
  }
  return literal;
}

function routePath(url: URL, { exact, queryBase }: EvidenceRoutes): string {
  const segments = url.pathname.split("/");
  const matchedExact = exact?.origin === url.origin && exact.pathname === url.pathname;
  // Case configuration can locate the structural suffix, not promote arbitrary path text.
  const literal = routeSegments(segments, routeBaseIndex(url, queryBase), !matchedExact);
  return segments.map((segment, index) => (!segment || literal.has(index) ? segment : MASKED_SEGMENT)).join("/");
}

function redactUrl(url: URL, routes: EvidenceRoutes = {}): string {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return REDACTED;
  }
  const origin = routes.baseOrigins?.has(url.origin) ? url.origin : REDACTED_TARGET_ORIGIN;
  const query = new URLSearchParams(
    [...url.searchParams.keys()].map((key) => [isEvidenceQueryName(key) ? key : REDACTED, REDACTED])
  ).toString();
  return origin + routePath(url, routes) + (query ? `?${query}` : "");
}

/**
 * The shape of an adapter-supplied body. An adapter may hand back the body as the text it received, so a
 * string is decoded as JSON first and only its value shape is kept; text that is not JSON is marked, never
 * shown. An absent body is marked as not captured.
 */
function capturedBodyShape(body: unknown): string {
  if (body === undefined) {
    return "<not-captured>";
  }
  if (typeof body !== "string") {
    return captureBodyShape(body, true);
  }
  if (body === "") {
    return "";
  }
  try {
    return captureBodyShape(JSON.parse(body), true);
  } catch {
    return captureBodyShape(undefined, true);
  }
}

/**
 * The exchange an adapter made and handed back, as report evidence: the real request (method, route
 * shape, header names) and the response's status, header names and body shape. The URL takes the same
 * redaction `request()` applies to the suite's own requests. A capture that carries no request, or a
 * URL that is not an http(s) URL, is not a recorded exchange, so this returns nothing and a verdict
 * resting on it stays bare.
 */
export function capturedExchangeEvidence(exchange: CapturedExchange | null | undefined): Evidence | undefined {
  const sent = exchange?.request;
  // A request an adapter took from `request()`'s own evidence arrives already redacted (a disposable server's origin
  // is not a configured base origin). It is the recorded exchange, so it is kept as it is; redacting it again would
  // fail to parse it and drop the exchange the verdict rests on.
  const alreadyRedacted = sent?.url.startsWith(`${REDACTED_TARGET_ORIGIN}/`) === true;
  const url = sent && !alreadyRedacted ? URL.parse(sent.url) : null;
  if (!(exchange && sent && (url || alreadyRedacted) && Number.isInteger(exchange.status))) {
    return;
  }
  const redacted = url ? redactUrl(url, caseRoutes.getStore()) : sent.url;
  if (redacted === REDACTED) {
    return;
  }
  const evidence: Evidence = {
    request: { method: sent.method.toUpperCase(), url: redacted, headers: captureHeaderNames(sent.headerNames) },
    response: {
      status: exchange.status,
      headers: captureHeaders(
        new Headers((exchange.headers ?? []).map(([name, value]): [string, string] => [name, value]))
      ),
      body: capturedBodyShape(exchange.body),
    },
  };
  // The URL as sent stays readable to the suite (`requestUrlOnWire`), as for `request()`; the evidence keeps the redacted one.
  if (url) {
    observedRequestUrls.set(evidence, url.href);
  }
  return evidence;
}

/**
 * An adapter outcome read as a capture: the request it made beside the status and body it got.
 * An outcome with no status, or no request, is not a recorded exchange and cites nothing.
 */
export function outcomeExchange(
  outcome: { readonly body?: unknown; readonly request?: CapturedRequest; readonly status?: number } | null | undefined
): CapturedExchange | undefined {
  if (!outcome || outcome.status === undefined) {
    return;
  }
  return { request: outcome.request, status: outcome.status, body: outcome.body };
}

/** The recorded exchanges among these captures, in order. Captures without a request add none. */
export function capturedExchanges(...exchanges: readonly (CapturedExchange | null | undefined)[]): Evidence[] {
  return exchanges.flatMap((exchange) => capturedExchangeEvidence(exchange) ?? []);
}

export interface PdppResponse {
  /** The body exactly as received, for cases that compare bytes. */
  readonly body: Uint8Array;
  readonly evidence: Evidence;
  readonly headers: Headers;
  /** Parsed body, or undefined when the body is absent or not JSON. */
  readonly json: unknown;
  readonly status: number;
  readonly text: string;
}

/**
 * A response the adapter decided in its own process. No request was sent, so there is no exchange to
 * cite and the verdict that rests on it stays bare rather than naming a request that did not happen.
 */
export type InProcessResponse = Omit<PdppResponse, "evidence"> & { readonly evidence?: undefined };

/** The evidence a response carries: its one exchange, or none when it came from the adapter's own process. */
export function evidenceOf(response: PdppResponse | InProcessResponse | null | undefined): Evidence[] {
  return response?.evidence ? [response.evidence] : [];
}

/**
 * A response captured as raw bytes rather than decoded text.
 *
 * `request()` always decodes the body as UTF-8 text, which corrupts binary
 * content (a JSON `.text()` round-trip is lossy for arbitrary bytes). The
 * RS-1 blob-fetch case needs the exact bytes the server returned to compare
 * against a stored digest or the original upload — treating a stringified
 * body as "actual bytes" would prove nothing about byte-for-byte fidelity.
 */
export interface PdppBytesResponse {
  readonly body: Uint8Array;
  readonly evidence: Evidence;
  readonly headers: Headers;
  readonly status: number;
}

const wireUrls = new WeakMap<PdppResponse, string>();
const observedRequestUrls = new WeakMap<Evidence, string>();
const observedResponses = new WeakMap<Evidence, unknown>();
const observedRequestHeaders = new WeakMap<Evidence, Headers>();
const observedRequestBodies = new WeakMap<Evidence, string>();
const responseOnWire = new WeakMap<Evidence, { status: number; text: string; method: string; headers: Headers }>();

/** Check an adapter reply against the suite's independent HTTP capture, including projected JSON. */
export function matchesCapturedResponse(reply: PdppResponse, method?: string): boolean {
  const captured = responseOnWire.get(reply.evidence);
  return (
    !!captured &&
    captured.status === reply.status &&
    (method === undefined || method === captured.method) &&
    isDeepStrictEqual([...reply.headers], [...captured.headers]) &&
    isDeepStrictEqual(reply.json, parseJson(captured.text))
  );
}

/** Internal oracle utility; decoded values are not properties of captured Evidence. */
export function requestHeaderOnWire(evidence: Evidence, name: string): string | null {
  return observedRequestHeaders.get(evidence)?.get(name) ?? null;
}

/** Compare a submitted value locally without exposing the request body in evidence. */
export function requestFieldOnWire(evidence: Evidence, name: string): unknown {
  const body = observedRequestBodies.get(evidence);
  const type = requestHeaderOnWire(evidence, "content-type")?.split(";")[0]?.trim().toLowerCase();
  if (body === undefined) {
    return;
  }
  if (type === "application/x-www-form-urlencoded") {
    const values = new URLSearchParams(body).getAll(name);
    return values.length === 1 ? values[0] : undefined;
  }
  if (type === "application/json") {
    const json = parseJson(body);
    return typeof json === "object" && json !== null && Object.hasOwn(json, name)
      ? (json as Record<string, unknown>)[name]
      : undefined;
  }
  return undefined;
}

export function responseJsonOnWire(evidence: Evidence): unknown {
  return observedResponses.get(evidence);
}

/** Internal wire assertion utility. The captured Evidence object never contains this URL. */
export function requestUrlOnWire(evidence: Evidence): string | undefined {
  return observedRequestUrls.get(evidence);
}

/** A copy of evidence (with its wire record attached, say) still answers `requestUrlOnWire` as the original did. */
export function keepingRequestUrl<Copy extends Evidence>(original: Evidence, copy: Copy): Copy {
  const url = observedRequestUrls.get(original);
  if (url !== undefined && !observedRequestUrls.has(copy)) {
    observedRequestUrls.set(copy, url);
  }
  return copy;
}

/** Resolve protocol links against the wire response, never the URL published in evidence. */
export function resolveResponseLink(response: PdppResponse, reference: string): string | undefined {
  return URL.parse(reference, wireUrls.get(response))?.href;
}

export interface RequestOptions {
  /** Discovery's static document prefix, never a record or stream URL. */
  readonly advertisedEvidenceQueryBase?: string;
  /** An exact endpoint explicitly advertised by discovery, not an arbitrary response URL. */
  readonly advertisedEvidenceRoute?: string;
  /** Request body, for the provisioning calls an adapter makes. Not captured as
   * evidence: it may carry adapter credentials, and no conformance case asserts
   * on it. */
  readonly body?: string | Uint8Array;
  /** Adapter-provided transport, when its setup and observations share a transport. */
  readonly fetch?: typeof fetch;
  readonly headers?: Record<string, string>;
  readonly method?: string;
  readonly query?: Record<string, string | undefined>;
  /** Raw evidence requests report a redirect as received; only an explicit "follow" crosses it. */
  readonly redirect?: "manual" | "follow";
  /** Bearer token. Sent as `Authorization: Bearer <token>`, redacted in evidence. */
  readonly token?: string;
}

/** One request the suite made, as the suite itself saw it. The bearer stays in this process and is never reported. */
export interface ObservedRequest {
  readonly bearer?: string;
  /** Suite clock, seconds, when the answer had fully arrived. */
  readonly finishedAt: number;
  readonly method: string;
  /** Suite clock, seconds, when the request was started. */
  readonly startedAt: number;
  readonly status: number;
  readonly url: string;
}

const requestObservers = new Set<(event: ObservedRequest) => void | Promise<void>>();

/**
 * Watch every request the suite makes with `request`, on the wire the suite owns. A peer that records what a product's server
 * asks it uses this to say which of the suite's reads caused which question. Returns the step that stops watching. An observer
 * may return a promise: `request` waits for it before it returns the answer, so what the observer reads from the product
 * straight after the answer is in place before the case sees the reply. A rejection is the observer's own and is ignored.
 */
export function observeRequests(observer: (event: ObservedRequest) => void | Promise<void>): () => void {
  requestObservers.add(observer);
  return () => {
    requestObservers.delete(observer);
  };
}

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

async function readBody(response: Response): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (response.body) {
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        throw stop.suiteError("The response exceeded the runner's 16 MiB observation limit.");
      }
      chunks.push(chunk);
    }
  }
  return Buffer.concat(chunks, size);
}

/** An exchange that broke off is Inconclusive: it decided nothing, so the case runs again. The runner's own limit is the suite's. */
function exchangeFailure(cause: unknown, partial: Evidence | undefined): CaseStop {
  if (cause instanceof CaseStop) {
    return cause;
  }
  const broken = partial ? stop.incomplete(BROKEN_OFF, partial, cause) : stop.rerun(BROKEN_OFF, undefined, cause);
  brokenOff.add(broken);
  return broken;
}

const BROKEN_OFF = "The runner could not finish the HTTP exchange within its observation limits.";
const brokenOff = new WeakSet<object>();

/** Whether a case stopped because an exchange broke off, so nothing about the product was decided. */
export const exchangeBrokeOff = (cause: unknown): boolean => typeof cause === "object" && cause !== null && brokenOff.has(cause);

async function readExchange(baseUrl: string, path: string, options: RequestOptions) {
  const url = new URL(path, baseUrl);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }

  const headers: Record<string, string> = { ...options.headers };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const method = options.method ?? "GET";
  const scoped = caseRoutes.getStore();
  const routes: EvidenceRoutes = {
    baseOrigins: scoped?.baseOrigins,
    exact: options.advertisedEvidenceRoute
      ? (URL.parse(options.advertisedEvidenceRoute, baseUrl) ?? undefined)
      : scoped?.exact,
    queryBase: options.advertisedEvidenceQueryBase
      ? (URL.parse(options.advertisedEvidenceQueryBase, baseUrl) ?? undefined)
      : scoped?.queryBase,
  };
  let partial: Evidence | undefined;
  try {
    const response = await (options.fetch ?? fetch)(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      method,
      headers,
      // Evidence is the response the target itself gave. A redirect is reported, never followed.
      redirect: options.redirect ?? "manual",
      ...(options.body !== undefined && { body: options.body }),
    });
    partial = {
      request: { method, url: redactUrl(url, routes), headers: captureHeaders(headers) },
      response: { status: response.status, headers: captureHeaders(response.headers), body: "<incomplete>" },
    };
    observedRequestUrls.set(partial, url.href);
    return { url, headers, method, response, routes, body: await readBody(response) };
  } catch (cause) {
    throw exchangeFailure(cause, partial);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Perform a raw request for discovery, OAuth, or a version-negotiation oracle.
 * Ordinary Core RS operations use requestCore() so their evidence is scoped.
 *
 * `path` is appended to the target base URL. Query values are encoded here so a
 * case can pass a raw parameter name like `filter[status]` without escaping it
 * by hand — several negative oracles depend on sending exactly the parameter
 * form the spec names.
 */
export async function request(baseUrl: string, path: string, options: RequestOptions = {}): Promise<PdppResponse> {
  const startedAt = Date.now() / 1000;
  const { url, headers, method, response, routes, body } = await readExchange(baseUrl, path, options);
  const finishedAt = Date.now() / 1000;
  for (const observer of requestObservers) {
    await Promise.resolve(
      observer({ method, url: url.href, status: response.status, startedAt, finishedAt, ...(options.token && { bearer: options.token }) })
    ).catch(() => undefined);
  }
  const text = new TextDecoder().decode(body);

  const json = parseJson(text);

  const result: PdppResponse = {
    status: response.status,
    headers: response.headers,
    body,
    text,
    json,
    evidence: {
      request: { method, url: redactUrl(url, routes), headers: captureHeaders(headers) },
      response: {
        status: response.status,
        headers: captureHeaders(response.headers),
        body: captureBodyShape(json, text.length > 0),
      },
    },
  };
  wireUrls.set(result, response.url || url.href);
  observedResponses.set(result.evidence, json);
  responseOnWire.set(result.evidence, {
    status: response.status,
    text,
    method,
    headers: new Headers(response.headers),
  });
  observedRequestUrls.set(result.evidence, url.href);
  observedRequestHeaders.set(result.evidence, new Headers(headers));
  if (typeof options.body === "string") {
    observedRequestBodies.set(result.evidence, options.body);
  }
  return result;
}

/**
 * Perform one request and capture the response body as raw bytes, for cases
 * that must prove byte-for-byte fidelity (RS-1 blob fetch) rather than parsed
 * JSON or decoded text. Evidence records only the byte length, never raw
 * binary, so reports stay text-safe.
 *
 * Redirects are never followed (`redirect: "manual"`). Section 8 permits a
 * blob-fetch response to be either a direct 200 or a 302 to a short-lived
 * signed URL, and the two carry different required headers. Auto-following
 * (the default `fetch` behaviour) would hide a bare 302 from the case and
 * could forward the target's `Authorization` header to whatever the signed
 * URL's host turns out to be.
 */
export async function requestBytes(
  baseUrl: string,
  path: string,
  options: RequestOptions = {}
): Promise<PdppBytesResponse> {
  const { url, headers, method, response, routes, body } = await readExchange(baseUrl, path, {
    ...options,
    redirect: "manual",
  });
  const result: PdppBytesResponse = {
    status: response.status,
    headers: response.headers,
    body,
    evidence: {
      request: { method, url: redactUrl(url, routes), headers: captureHeaders(headers) },
      response: {
        status: response.status,
        headers: captureHeaders(response.headers),
        body: `<${body.length} bytes>`,
      },
    },
  };
  observedRequestUrls.set(result.evidence, url.href);
  observedRequestHeaders.set(result.evidence, new Headers(headers));
  return result;
}

/**
 * A different or unconfirmed contract cannot supply evidence for another Core behavior. The read stops, Not run,
 * blocked by the record that holds the version duty.
 */
export function coreContractUnavailable(response: Pick<PdppResponse, "status" | "headers" | "evidence">): CaseStop {
  const selected = response.headers.get(PDPP_VERSION_HEADER);
  const detail = `Core HTTP ${CORE_HTTP_VERSION} was not confirmed on HTTP ${response.status} (${selected === null ? "missing" : "different or invalid"} PDPP-Version).`;
  return stop.blockedBy(
    {
      recordId: VERSION_ASSERTION_RECORD_ID,
      detail,
      evidence: [{ source: "HTTP exchange", observation: detail }],
    },
    `${detail} The version duty (${VERSION_ASSERTION_RECORD_ID}) assesses the contract.`,
    response.evidence
  );
}

function requireCoreContract(response: Pick<PdppResponse, "status" | "headers" | "evidence">): void {
  const selected = response.headers.get(PDPP_VERSION_HEADER);
  // Authentication can refuse a request before the target selects a contract.
  if (selected === null && response.status === 401) {
    return;
  }
  // Headers.get combines repeated lines with commas. Only the exact token is valid.
  if (selected !== CORE_HTTP_VERSION) {
    throw coreContractUnavailable(response);
  }
}

function coreRequestOptions(options: RequestOptions): RequestOptions {
  const headers = Object.fromEntries(
    Object.entries(options.headers ?? {}).filter(([name]) => name.toLowerCase() !== "pdpp-version")
  );
  return { ...options, headers: { ...headers, [PDPP_VERSION_HEADER]: CORE_HTTP_VERSION }, redirect: "manual" };
}

/** Send a locked Core RS operation. Discovery, OAuth and version probes use raw request(). */
export async function requestCore(baseUrl: string, path: string, options: RequestOptions = {}): Promise<PdppResponse> {
  const response = await request(baseUrl, path, coreRequestOptions(options));
  requireCoreContract(response);
  return response;
}

/** Send a locked Core RS binary read. A signed-URL destination is a separate endpoint. */
export async function requestCoreBytes(
  baseUrl: string,
  path: string,
  options: RequestOptions = {}
): Promise<PdppBytesResponse> {
  const response = await requestBytes(baseUrl, path, coreRequestOptions(options));
  requireCoreContract(response);
  return response;
}

/**
 * The Section 8 structured error body, when the response carries one.
 *
 * Returns undefined rather than throwing on a malformed body: several cases
 * assert that a well-formed error IS present, and they need to distinguish
 * "absent" from "present but wrong" to report a useful detail.
 */
export function errorBody(
  response: PdppResponse
): { type?: string; code?: string; message?: string; param?: string } | undefined {
  const body = response.json;
  if (typeof body !== "object" || body === null || !("error" in body)) {
    return undefined;
  }
  const { error } = body as { error: unknown };
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  return error as { type?: string; code?: string; message?: string; param?: string };
}

/**
 * A resumed session or page the server expired: 410 with error code `cursor_expired`. Core 321 and 2599 let a
 * resource server expire change history and fail the session this way, with no minimum retention period, so the
 * answer is allowed. It serves no later page, so what that page would show is unobserved, not failed. A 410 with any
 * other code is not this answer.
 */
export function isCursorExpired(response: PdppResponse): boolean {
  return response.status === 410 && errorBody(response)?.code === "cursor_expired";
}
