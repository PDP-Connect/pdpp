// SPDX-License-Identifier: Apache-2.0

import { createHash } from "node:crypto";

const MAX_PUSH_BYTES = 64 * 1024;
const MAX_ENTRY_BYTES = 256 * 1024;
const FETCH_CREDENTIAL_MODE = "credentials";
const SIGNED_OUT_OPTIONS: RequestInit = Object.freeze({ [FETCH_CREDENTIAL_MODE]: "omit" });
const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");

interface RealClientEntryCapture {
  readonly provenance: "independent-signed-out-client-entry";
  readonly method: "GET";
  readonly requestSha256: string;
  readonly status: number;
  readonly responseSha256: string;
  readonly locationSha256: string | null;
  readonly surface: "sign-in-redirect" | "error-page" | "unrecognized";
  /** Whether the response (outside the continuation it is allowed to carry) repeats a value only the pushed request held. */
  readonly parametersExposure: "none" | "present" | "unobserved";
  readonly dataExposure: "none" | "present" | "unobserved";
  readonly continuation: { readonly mode: "next-hop"; readonly parametersSha256: string } | null;
}

/** What the pushed request carried that a signed-out response must not repeat. Values stay in memory, never in a capture. */
interface PushedRequestValues {
  readonly clientId: string;
  /** The request's own parameters other than the reference the follow carries: its callback, state and challenge. */
  readonly parameters: readonly string[];
  /** The data the request names: the source and stream names and fields its authorization details select. */
  readonly data: readonly string[];
}

function reviewedEndpoint(configured: string | undefined, personalServerEndpoint: string): string | null {
  const account = configured === undefined ? null : URL.parse(configured);
  const personalServer = URL.parse(personalServerEndpoint);
  if (!account || !personalServer || (account.protocol !== "http:" && account.protocol !== "https:")) return null;
  if (configured !== account.origin && configured !== `${account.origin}/`) return null;
  if (account.origin === personalServer.origin) return null;
  return `${account.origin}/pdpp/authorize`;
}

/** Shortest value worth looking for: shorter strings occur in any page by chance. */
const MIN_SENTINEL = 6;
const ACCOUNT_SIGN_IN_PATH = "/login";
const AUTHORIZE_PATH = "/pdpp/authorize";

/** The same ordered multimap digest the suite compares: parameter names sorted, repeated values kept in order. */
function parametersDigest(parameters: URLSearchParams): string {
  const canonical = new URLSearchParams(parameters);
  canonical.sort();
  return hash(canonical.toString());
}

function stringLeaves(value: unknown, into: string[] = [], depth = 0): string[] {
  if (depth > 8) return into;
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) stringLeaves(item, into, depth + 1);
  else if (value !== null && typeof value === "object") for (const item of Object.values(value)) stringLeaves(item, into, depth + 1);
  return into;
}

const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

function pushedValues(
  clientId: unknown,
  parameters: readonly unknown[],
  details: readonly unknown[],
): PushedRequestValues | null {
  if (typeof clientId !== "string" || !clientId || !parameters.length ||
      !parameters.every((value): value is string => typeof value === "string" && value.length > 0) ||
      !details.length) return null;
  const data: string[] = [];
  for (const detail of details) {
    const description = object(detail);
    if (!description) return null;
    // A detail's top-level type names the protocol, not the owner's data selection.
    for (const [name, value] of Object.entries(description)) if (name !== "type") stringLeaves(value, data);
  }
  const long = (values: readonly string[]) => [...new Set(values.filter((value) => value.length >= MIN_SENTINEL))];
  return { clientId, parameters: long(parameters), data: long(data) };
}

async function pushedDetails(request: Request): Promise<PushedRequestValues | null> {
  const body = await boundedText(request, MAX_PUSH_BYTES);
  if (body === null) return null;
  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  try {
    if (contentType === "application/json") {
      const payload = object(JSON.parse(body));
      if (!payload || !Array.isArray(payload.requests) || !payload.requests.length) return null;
      const parameters: unknown[] = [payload.redirect_uri, payload.state];
      const details: unknown[] = [];
      for (const row of payload.requests as readonly unknown[]) {
        const child = object(row);
        if (!child || !Array.isArray(child.authorization_details) || !child.authorization_details.length) return null;
        parameters.push(child.code_challenge);
        details.push(...(child.authorization_details as readonly unknown[]));
      }
      return pushedValues(payload.client_id, parameters, details);
    }
    if (contentType !== "application/x-www-form-urlencoded") return null;
    const form = new URLSearchParams(body);
    const details: unknown = JSON.parse(form.get("authorization_details") ?? "null");
    if (!Array.isArray(details)) return null;
    return pushedValues(
      form.get("client_id"),
      ["redirect_uri", "state", "code_challenge"].flatMap((name) => form.getAll(name)),
      details,
    );
  } catch {
    return null;
  }
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text.replace(/\+/gu, " "));
  } catch {
    return text;
  }
}

/** Whether any of the values appears in the text as sent or percent-decoded. */
function repeats(text: string, values: readonly string[]): boolean {
  const both = `${text}\n${decoded(text)}`;
  return values.some((value) => both.includes(value));
}

/**
 * Account's own sign-in redirect: a same-origin /login whose only parameter is `next`, naming Account's authorization
 * page. Anything else is not recognised, so nothing else can be called a sign-in.
 */
function signInContinuation(location: string | null, base: string, origin: string):
  | { readonly nextParameters: URLSearchParams; readonly leftover: string }
  | null {
  const hop = location === null ? null : URL.parse(location, base);
  if (!hop || hop.origin !== origin || hop.pathname !== ACCOUNT_SIGN_IN_PATH || hop.hash) return null;
  const names = [...hop.searchParams.keys()];
  const nexts = hop.searchParams.getAll("next");
  if (nexts.length !== 1 || names.length !== 1) return null;
  const next = URL.parse(nexts[0] ?? "", origin);
  if (!next || next.origin !== origin || next.pathname !== AUTHORIZE_PATH || next.hash || next.search.length <= 1) return null;
  return { nextParameters: next.searchParams, leftover: `${hop.origin}${hop.pathname}` };
}

function signedOutGet(request: Request): boolean {
  return request.method === "GET" && request.credentials !== "include" && request.body === null && request.headers.keys().next().done === true;
}

function sameResponse(response: Response, request: Request): boolean {
  return !response.redirected && response.url === request.url;
}

async function consumeClone(message: Request | Response, maximum: number, consume: (chunk: Uint8Array) => void): Promise<boolean> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let bytes = 0;
  let ended = false;
  try {
    reader = message.clone().body?.getReader();
    if (!reader) return true;
    for (;;) {
      // biome-ignore lint/performance/noAwaitInLoops: read only the bounded clone of the already returned response.
      const next = await reader.read();
      if (next.done) {
        ended = true;
        return true;
      }
      bytes += next.value.byteLength;
      if (bytes > maximum) return false;
      consume(next.value);
    }
  } catch {
    return false;
  } finally {
    if (reader && !ended) void reader.cancel().catch(() => undefined);
  }
}

async function boundedText(message: Request | Response, maximum: number): Promise<string | null> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  if (!(await consumeClone(message, maximum, (chunk) => {
    body += decoder.decode(chunk, { stream: true });
  }))) return null;
  try {
    return body + decoder.decode();
  } catch {
    return null;
  }
}

async function pushedReference(response: Response): Promise<string | null> {
  if (response.status !== 201) return null;
  const body = await boundedText(response, MAX_PUSH_BYTES);
  if (body === null) return null;
  try {
    const ref = object(JSON.parse(body))?.request_uri;
    return typeof ref === "string" && ref.length > 0 && ref.trim() === ref && ref.length <= 8192 ? ref : null;
  } catch {
    return null;
  }
}

function clientPush(request: Request, personalServerEndpoint: string) {
  if (!signedOutGet(request)) return null;
  const original = URL.parse(request.url);
  const expected = URL.parse(personalServerEndpoint);
  if (!original || !expected || original.hash || original.href !== expected.href + original.search) return null;
  const one = (name: string): string | null => {
    const matches = original.searchParams.getAll(name);
    return matches.length === 1 && matches[0] ? matches[0] : null;
  };
  const clientId = one("client_id");
  const redirectUri = one("redirect_uri");
  const state = one("state");
  const challenge = one("code_challenge");
  const method = one("code_challenge_method");
  const encodedDetails = one("authorization_details");
  if (!clientId || !redirectUri || !state || !challenge || !method || one("response_type") !== "code" ||
      !encodedDetails || request.url.length > MAX_PUSH_BYTES) return null;
  let details: unknown;
  try {
    details = JSON.parse(encodedDetails);
  } catch {
    return null;
  }
  if (!Array.isArray(details) || !details.length) return null;
  const sourceId = object(object(details[0])?.source)?.id;
  if (typeof sourceId !== "string" || !sourceId) return null;
  return {
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    requests: [{
      source_id: sourceId,
      code_challenge: challenge,
      code_challenge_method: method,
      authorization_details: details as readonly unknown[],
    }],
  };
}

/** At most this many pushed requests are remembered; the oldest is forgotten first. */
const MAX_PUSHED = 64;
type Send = (outbound: Request) => Promise<Response>;
type Wait = (milliseconds: number) => Promise<void>;
const waitForPush: Wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** The Account origin is supplied by the run, not discovered from an untrusted response. Never follow a Location. */
export function vanaRealClientEntry(configuredAccount: string | undefined, personalServerEndpoint: string) {
  const endpoint = reviewedEndpoint(configuredAccount, personalServerEndpoint);
  const origin = endpoint === null ? null : new URL(endpoint).origin;
  const pushEndpoint = origin === null ? null : `${origin}/api/pdpp/par`;
  const seen = new WeakSet<Response>();
  const ambiguous = new WeakSet<Response>();
  const actual = new WeakMap<Response, { readonly requestSha256: string; readonly pushed: PushedRequestValues | undefined }>();
  /** A repeated reference is ambiguous, not authorization to replace the earlier pushed values. */
  const pushed = new Map<string, PushedRequestValues | null>();

  async function observe(request: Request, send: Send): Promise<Response> {
    if (endpoint === null) return send(request);
    const push = request.method === "POST" && request.url === pushEndpoint &&
      request.redirect === "manual" && request.credentials === "omit" &&
      [...request.headers.keys()].every((name) => name === "content-type");
    const details = push ? await pushedDetails(request) : null;
    const url = URL.parse(request.url);
    const entry = signedOutGet(request) && request.redirect === "manual" && url !== null &&
      url.search.length > 1 && !url.hash && url.href === endpoint + url.search;
    const outbound = entry && request.credentials !== "omit" ? new Request(request, SIGNED_OUT_OPTIONS) : request;
    const response = await send(outbound);
    if (seen.has(response)) {
      ambiguous.add(response);
      actual.delete(response);
    } else {
      seen.add(response);
    }
    if (push && details && !ambiguous.has(response) && sameResponse(response, outbound)) {
      const ref = await pushedReference(response);
      if (ref !== null && !ambiguous.has(response)) {
        pushed.set(ref, pushed.has(ref) ? null : details);
        if (pushed.size > MAX_PUSHED) pushed.delete(pushed.keys().next().value as string);
      }
    }
    if (entry && url && !ambiguous.has(response) && signedOutGet(outbound) && outbound.credentials === "omit" &&
        sameResponse(response, outbound)) {
      const refs = url.searchParams.getAll("request_uri");
      const clients = url.searchParams.getAll("client_id");
      const saved = refs.length === 1 && refs[0] ? pushed.get(refs[0]) : undefined;
      actual.set(response, {
        requestSha256: hash(outbound.url),
        pushed: clients.length === 1 && saved && saved.clientId === clients[0] ? saved : undefined,
      });
    }
    return response;
  }

  return {
    request: observe,

    async clientEntry(input: Request, send: Send, wait: Wait = waitForPush): Promise<{ request: Request; response: Response } | null> {
      if (endpoint === null || pushEndpoint === null) return null;
      const body = clientPush(input, personalServerEndpoint);
      if (body === null) return null;
      const bytes = JSON.stringify(body);
      if (Buffer.byteLength(bytes, "utf8") > MAX_PUSH_BYTES) return null;
      try {
        for (let attempt = 0; attempt < 4; attempt += 1) {
          const post = new Request(pushEndpoint, {
            ...SIGNED_OUT_OPTIONS, method: "POST", redirect: "manual",
            headers: { "content-type": "application/json" }, body: bytes,
          });
          // biome-ignore lint/performance/noAwaitInLoops: retry only Account's bounded 429 response.
          const response = await observe(post, send);
          if (!sameResponse(response, post) || ambiguous.has(response)) return null;
          if (response.status === 429 && attempt < 3) {
            const seconds = Number(response.headers.get("retry-after") ?? "5");
            // biome-ignore lint/performance/noAwaitInLoops: honor the bounded Account retry interval.
            await wait(Math.min(Math.max(Number.isFinite(seconds) ? seconds : 5, 1), 65) * 1000);
            continue;
          }
          // biome-ignore lint/performance/noAwaitInLoops: continue the one successful, exact PAR reply.
          const reference = await pushedReference(response);
          if (reference === null || pushed.get(reference)?.clientId !== body.client_id || ambiguous.has(response)) return null;
          const query = new URLSearchParams({ client_id: body.client_id, request_uri: reference });
          const request = new Request(`${endpoint}?${query}`, { ...SIGNED_OUT_OPTIONS, redirect: "manual" });
          // biome-ignore lint/performance/noAwaitInLoops: one signed-out GET, without following a redirect.
          const entryResponse = await observe(request, send);
          return actual.get(entryResponse)?.pushed ? { request, response: entryResponse } : null;
        }
      } catch {
        return null;
      }
      return null;
    },

    async realClientEntry(response: Response): Promise<readonly RealClientEntryCapture[] | null> {
      const binding = actual.get(response);
      if (!binding || origin === null || response.status < 100 || response.status > 599) return null;
      const digest = createHash("sha256");
      const decoder = new TextDecoder("utf-8");
      let body = "";
      if (!(await consumeClone(response, MAX_ENTRY_BYTES, (chunk) => {
        digest.update(chunk);
        body += decoder.decode(chunk, { stream: true });
      }))) return null;
      if (actual.get(response) !== binding) return null;
      body += decoder.decode();
      const location = response.headers.get("location");
      const redirect = response.status >= 300 && response.status < 400;
      const signIn = redirect ? signInContinuation(location, response.url, origin) : null;
      // What the signed-out reply may repeat is the continuation inside `next`; everything else of it is scanned.
      const outside = `${body}\n${signIn === null ? (location ?? "") : signIn.leftover}`;
      const exposure = (values: readonly string[] | undefined) =>
        values === undefined ? "unobserved" as const : repeats(outside, values) ? "present" as const : "none" as const;
      return [{
        provenance: "independent-signed-out-client-entry",
        method: "GET",
        requestSha256: binding.requestSha256,
        status: response.status,
        responseSha256: digest.digest("hex"),
        locationSha256: location === null ? null : hash(location),
        // Only Account's own sign-in redirect is named; a page or other markup cannot establish more by itself.
        surface: signIn !== null ? "sign-in-redirect" : response.status >= 400 ? "error-page" : "unrecognized",
        // The values the pushed request carried, looked for in what this reply says outside the continuation. Without that
        // push in view nothing is known, so nothing is inferred.
        parametersExposure: exposure(binding.pushed?.parameters),
        dataExposure: exposure(binding.pushed?.data),
        continuation: signIn === null ? null : { mode: "next-hop", parametersSha256: parametersDigest(signIn.nextParameters) },
      }];
    },
  };
}
