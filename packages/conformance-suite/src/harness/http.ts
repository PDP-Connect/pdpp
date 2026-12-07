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

import type { Evidence } from "../report/result.ts";
import { EVIDENCE_BODY_LIMIT } from "../report/result.ts";
import { PreconditionFailed } from "./adapter.ts";
import { IncompleteExchange } from "./incomplete-exchange.ts";
import { isCredentialEvidenceName } from "./lifecycle-wire-trace.ts";

export const CORE_HTTP_VERSION = "0.1";
/**
 * The assertion that an RS selects Core 0.1 on a read. A read that finds another version cannot judge
 * its own behavior, so it is Not verified and cites this assertion, which carries the failure.
 */
export const VERSION_ASSERTION_CASE_ID = "RS-11/http-contract-confirmation-on-read";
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

/** Headers whose values are replaced before capture. */
const REDACTED = "<redacted>";
const HTTP_AUTH_SECRET = /\b(?<scheme>Bearer|Basic)\s+[\w.~+/=-]{8,}/giu;
const JWT_SECRET = /\beyJ[\w-]+\.[\w-]+\.[\w-]*/gu;
const FORM_PARAMETER = /(?:^|[?&;])[^?#&;\s=]+=/u;
const FREE_TEXT_CREDENTIAL =
  /\b(?:access[_-]?token|refresh[_-]?token|client[_-]?secret|password|api[_-]?key|authorization|credential)\s*[:=]\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;&}]+)/giu;
const PRIVATE_COMPONENT = /private/iu;
const PRIVATE_KEY_NAME = /private[_ -]?key/iu;
const CREDENTIAL_SEPARATOR = /[:=]/u;

function credentialEvidenceName(key: string): boolean {
  return isCredentialEvidenceName(key) && (!PRIVATE_COMPONENT.test(key) || PRIVATE_KEY_NAME.test(key));
}

const REDIRECT_SIGNATURE = /^(?:sig|signature|(?:x-amz|x-goog)-signature)$/iu;

const OPAQUE_PATH_VALUE = /^[A-Za-z0-9_~+=-]{24,}$/u;
const ROUTE_WORDS = /^[a-z]+(?:[-_][a-z]+)+$/u;

function opaquePathValue(value: string): boolean {
  if (!OPAQUE_PATH_VALUE.test(value) || ROUTE_WORDS.test(value)) {
    return false;
  }
  const counts = new Map<string, number>();
  for (const character of value) {
    counts.set(character, (counts.get(character) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const frequency = count / value.length;
    entropy -= frequency * Math.log2(frequency);
  }
  return entropy >= 3.7;
}

function redactPathSegment(segment: string): string {
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Invalid percent/UTF-8 encoding is still possible in captured URLs.
    decoded = segment.replace(/%(?<hex>[0-7][0-9a-f])/giu, (_match, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16))
    );
  }
  // A percent-encoded delimiter can be part of a value, never a pathname split.
  return decoded.search(JWT_SECRET) >= 0 || decoded.search(HTTP_AUTH_SECRET) >= 0 || opaquePathValue(decoded)
    ? encodeURIComponent(REDACTED)
    : segment;
}

function redactUrl(url: URL): string {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return REDACTED;
  }
  const safe = new URL(url);
  safe.hash = ""; // Fragments are not HTTP evidence and may carry credential material.
  safe.pathname = safe.pathname.split("/").map(redactPathSegment).join("/");
  for (const key of new Set(safe.searchParams.keys())) {
    if (credentialEvidenceName(key) || REDIRECT_SIGNATURE.test(key)) {
      safe.searchParams.set(key, REDACTED);
    }
  }
  if (safe.username) {
    safe.username = "";
  }
  if (safe.password) {
    safe.password = "";
  }
  return safe.toString();
}

function redact(headers: Headers | Record<string, string>, responseUrl?: URL): Record<string, string> {
  const out: Record<string, string> = {};
  const entries = headers instanceof Headers ? [...headers.entries()] : Object.entries(headers);
  for (const [key, value] of entries) {
    const name = key.toLowerCase();
    if (name === "location" && responseUrl) {
      const target = URL.parse(value, responseUrl);
      out[name] =
        target && (target.protocol === "http:" || target.protocol === "https:") ? redactUrl(target) : REDACTED;
    } else {
      out[name] = credentialEvidenceName(key) || name === "set-cookie" ? REDACTED : scrubEvidenceValue(value);
    }
  }
  return out;
}

const ABSOLUTE_URL = /\b[a-z][a-z0-9+.-]*:(?:\/\/[^\s"'<>]+|(?:[^\s"'<>]+))/giu;

const SPECIAL_URL_SCHEME = /^(?:data|javascript|file|blob):/iu;

function scrubEvidenceValue(value: string): string {
  return value
    .replace(ABSOLUTE_URL, (candidate) => {
      // Do not mistake prose labels such as "error:invalid_grant" for URLs.
      if (!(candidate.includes("://") || SPECIAL_URL_SCHEME.test(candidate))) {
        return candidate;
      }
      const url = URL.parse(candidate);
      if (!url) {
        return REDACTED;
      }
      const safe = redactUrl(url);
      return safe === url.toString() ? candidate : safe;
    })
    .replace(FREE_TEXT_CREDENTIAL, (match) => `${match.slice(0, match.search(CREDENTIAL_SEPARATOR) + 1)} ${REDACTED}`)
    .replace(HTTP_AUTH_SECRET, `$<scheme> ${REDACTED}`)
    .replace(JWT_SECRET, REDACTED);
}

function redactBody(text: string): string {
  const scrubValue = scrubEvidenceValue;
  try {
    const parsed: unknown = JSON.parse(text);
    let changed = false;
    const visit = (value: unknown, parentKey = ""): unknown => {
      if (Array.isArray(value)) {
        return value.map((member) => visit(member, parentKey));
      }
      if (typeof value === "string") {
        const safe = scrubValue(value);
        changed ||= safe !== value;
        return safe;
      }
      if (typeof value !== "object" || value === null) {
        return value;
      }
      return Object.fromEntries(
        Object.entries(value).map(([key, member]) => {
          const normalizedKey = key.toLowerCase().replaceAll(/[^a-z0-9]/gu, "");
          const normalizedParent = parentKey.toLowerCase().replaceAll(/[^a-z0-9]/gu, "");
          const protocolErrorCode = normalizedKey === "code" && normalizedParent === "error";
          if (credentialEvidenceName(key) && !protocolErrorCode) {
            changed = true;
            return [key, REDACTED];
          }
          return [key, visit(member, key)];
        })
      );
    };
    const safe = visit(parsed);
    if (changed) {
      return JSON.stringify(safe);
    }
  } catch {
    // Keep non-JSON response bodies readable below.
  }

  const scrubbedText = scrubValue(text);
  if (!FORM_PARAMETER.test(text)) {
    return scrubbedText;
  }
  const parameters = new URLSearchParams(text);
  let changed = false;
  for (const [key, value] of parameters) {
    if (credentialEvidenceName(key)) {
      parameters.set(key, REDACTED);
      changed = true;
    } else {
      const safe = scrubValue(value);
      if (safe !== value) {
        parameters.set(key, safe);
        changed = true;
      }
    }
  }
  if (changed) {
    return scrubValue(parameters.toString());
  }
  return scrubbedText;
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

export interface RequestOptions {
  /** Request body, for the provisioning calls an adapter makes. Not captured as
   * evidence: it may carry adapter credentials, and no conformance case asserts
   * on it. */
  readonly body?: string;
  readonly headers?: Record<string, string>;
  readonly method?: string;
  readonly query?: Record<string, string | undefined>;
  /** Raw evidence requests report a redirect as received; only an explicit "follow" crosses it. */
  readonly redirect?: "manual" | "follow";
  /** Bearer token. Sent as `Authorization: Bearer <token>`, redacted in evidence. */
  readonly token?: string;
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
        throw new PreconditionFailed("The response exceeded the runner's 16 MiB observation limit.");
      }
      chunks.push(chunk);
    }
  }
  return Buffer.concat(chunks, size);
}

function exchangeFailure(cause: unknown, partial: Evidence | undefined): PreconditionFailed {
  const message =
    cause instanceof PreconditionFailed
      ? cause.message
      : "The runner could not finish the HTTP exchange within its observation limits.";
  if (partial) {
    return new IncompleteExchange(message, partial, { cause });
  }
  return cause instanceof PreconditionFailed ? cause : new PreconditionFailed(message, { cause });
}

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
  let partial: Evidence | undefined;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      method,
      headers,
      // Evidence is the response the target itself gave. A redirect is reported, never followed.
      redirect: options.redirect ?? "manual",
      ...(options.body !== undefined && { body: options.body }),
    });
    partial = {
      request: { method, url: redactUrl(url), headers: redact(headers) },
      response: { status: response.status, headers: redact(response.headers, url), body: "<incomplete>" },
    };
    return { url, headers, method, response, body: await readBody(response) };
  } catch (cause) {
    throw exchangeFailure(cause, partial);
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
  const { url, headers, method, response, body } = await readExchange(baseUrl, path, options);
  const text = new TextDecoder().decode(body);

  let json: unknown;
  try {
    json = text.length > 0 ? JSON.parse(text) : undefined;
  } catch {
    json = undefined;
  }

  return {
    status: response.status,
    headers: response.headers,
    body,
    text,
    json,
    evidence: {
      request: { method, url: redactUrl(url), headers: redact(headers) },
      response: {
        status: response.status,
        headers: redact(response.headers, url),
        body: (() => {
          const safe = redactBody(text);
          return safe.length > EVIDENCE_BODY_LIMIT ? `${safe.slice(0, EVIDENCE_BODY_LIMIT)}…[truncated]` : safe;
        })(),
      },
    },
  };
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
  const { url, headers, method, response, body } = await readExchange(baseUrl, path, {
    ...options,
    redirect: "manual",
  });
  return {
    status: response.status,
    headers: response.headers,
    body,
    evidence: {
      request: { method, url: redactUrl(url), headers: redact(headers) },
      response: {
        status: response.status,
        headers: redact(response.headers, url),
        body: `<${body.length} bytes>`,
      },
    },
  };
}

/** A different or unconfirmed contract cannot supply evidence for another Core behavior. */
export class CoreContractUnavailable extends PreconditionFailed {
  readonly blockedBy = VERSION_ASSERTION_CASE_ID;
  readonly evidence: Evidence;

  constructor(response: Pick<PdppResponse, "status" | "headers" | "evidence">) {
    const selected = response.headers.get(PDPP_VERSION_HEADER);
    super(
      `Core HTTP ${CORE_HTTP_VERSION} was not confirmed on HTTP ${response.status} (${selected === null ? "missing" : "different or invalid"} PDPP-Version). The version assertion (RS-11/http-contract-confirmation-on-read) assesses the contract.`
    );
    this.name = "CoreContractUnavailable";
    this.evidence = response.evidence;
  }
}

function requireCoreContract(response: Pick<PdppResponse, "status" | "headers" | "evidence">): void {
  const selected = response.headers.get(PDPP_VERSION_HEADER);
  // Authentication can refuse a request before the target selects a contract.
  if (selected === null && response.status === 401) {
    return;
  }
  // Headers.get combines repeated lines with commas. Only the exact token is valid.
  if (selected !== CORE_HTTP_VERSION) {
    throw new CoreContractUnavailable(response);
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
