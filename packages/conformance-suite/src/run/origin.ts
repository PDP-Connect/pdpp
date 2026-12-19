// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Where the suite may send a request, and which values a product's reply may set. A product is not trusted with either:
// every URL is parsed after it is filled, its origin must be one the suite itself allocated, and a redirect is read, never
// followed (a redirect would carry the request, and its cookie, to a place the suite never checked).

/** The only values a route's `returns` may set (contract section 6.2). Everything else the suite owns. */
export const RETURN_NAMES: readonly string[] = ["grantId", "grantIds", "clientId", "connectionId", "authorizeUrl", "appKey", "session", "instructionId", "instructionAcceptedAt"];

/** The origin of an http(s) URL with no credentials in it; throws a sentence otherwise. */
export function originOf(text: string): string {
  if (text.includes("\\")) {
    throw new Error(`the address ${JSON.stringify(text)} has a backslash`);
  }
  let url: URL;
  try {
    url = new URL(text);
  } catch (cause) {
    throw new Error(`the address ${JSON.stringify(text)} is not an absolute URL`, { cause });
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`the address ${JSON.stringify(text)} is not http or https`);
  }
  if (url.username !== "" || url.password !== "") {
    throw new Error(`the address ${JSON.stringify(text)} carries a user name or password, which would name another host`);
  }
  return url.origin;
}

/** The URL itself when its origin is one of the allowed ones; throws a sentence naming both otherwise. */
export function checkedUrl(text: string, allowed: readonly string[]): string {
  const origin = originOf(text);
  if (!allowed.includes(origin)) {
    throw new Error(`the address ${JSON.stringify(text)} is at ${origin}, which is not one of the product's listeners or the suite's peers (${allowed.join(", ")})`);
  }
  return text;
}

/**
 * A request to an allowed origin. A redirect is returned as it is (status 3xx), never followed, and the request ends in
 * `timeoutMs` so a product that never answers cannot hold the run.
 */
export async function guardedFetch(text: string, init: RequestInit, allowed: readonly string[], timeoutMs: number): Promise<Response> {
  checkedUrl(text, allowed);
  return await fetch(text, { ...init, redirect: "manual", signal: init.signal ?? AbortSignal.timeout(timeoutMs) });
}

/** The values of a reply a route may keep: only the names the contract lists. */
export function keepReturns(reply: unknown, returns: Readonly<Record<string, string>> | undefined, read: (value: unknown, path: string) => unknown): Record<string, unknown> {
  const kept: Record<string, unknown> = {};
  for (const [name, path] of Object.entries(returns ?? {})) {
    if (RETURN_NAMES.includes(name)) {
      kept[name] = read(reply, path);
    }
  }
  return kept;
}
