// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the private record of an exchange hides: credentials, and nothing else.
//
// `redactCredentials` (adapter.ts) serves public views and diagnostics, so it hides every key that merely mentions a
// token, code, session or authorization. On the private wire copy that hid the values a verdict rests on:
// `authorization_details` (the grant's terms), `token_type`, `error.code` beside `errorCode`, the `code_challenge`
// method. Here a key is a credential only when its value is one: a token, secret, password, cookie, authorization
// header, authorization code, PKCE verifier, DPoP proof or session handle.

import { redactCredentialShapes, redactCredentials } from "./adapter.ts";

export const WIRE_REDACTED = "<redacted>";
const JSON_REDACTED = "[redacted]";

const SECRET_NAME = new RegExp(
  [
    // The whole name.
    "^(?:code|authorization|proxy-authorization|cookie|set-cookie|session|session_id|request_uri|bearer|dpop|credentials?",
    "|password|passwd|secret|api[_-]?key|private[_-]?key|assertion|client_assertion|code_verifier)$",
    // The last word of the name: access_token, x-pdpp-owner-token, client_secret, recovery_token, id_token.
    "|(?:^|[_-])(?:token|secret|password|passwd|verifier|assertion|cookie)$",
  ].join(""),
  "iu"
);

/** Whether a header, form field, query parameter or JSON member of this name carries a credential. */
export function wireCredentialName(name: string): boolean {
  return SECRET_NAME.test(name);
}

const ASSIGNMENT = /(?<lead>[?&#;\s"'])(?<name>[\w-]+)=(?<value>[^&#\s"']*)/gu;

/** A string with credential shapes removed, and `name=value` pairs (a callback URL's `code=`) whose name is a credential. */
function cleanString(value: string): string {
  const shapes = redactCredentialShapes(value);
  return shapes.includes("=")
    ? shapes.replace(ASSIGNMENT, (whole, lead: string, name: string) =>
        wireCredentialName(name) ? `${lead}${name}=${JSON_REDACTED}` : whole
      )
    : shapes;
}

/** A header value: the whole value goes for a credential header, credential shapes go from any other. */
export function wireHeaderValue(name: string, value: string): string {
  return wireCredentialName(name) ? WIRE_REDACTED : cleanString(value);
}

/** A request target (path and query) with credential parameters hidden and everything else as sent. */
export function wireTarget(url: string): string {
  const parsed = URL.parse(url);
  if (!parsed) {
    return WIRE_REDACTED;
  }
  const query = new URLSearchParams(
    [...parsed.searchParams.entries()].map(([key, value]): [string, string] => [
      key,
      wireCredentialName(key) ? WIRE_REDACTED : cleanString(value),
    ])
  ).toString();
  return parsed.pathname + (query ? `?${query}` : "");
}

function visit(value: unknown, parentKey: string): unknown {
  if (typeof value === "string") {
    return cleanString(value);
  }
  if (Array.isArray(value)) {
    return value.map((member) => visit(member, parentKey));
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, member]) => {
      // `error.code` is the protocol error word under test; a top-level `code` is an authorization code.
      const errorWord = key.toLowerCase() === "code" && parentKey.toLowerCase() === "error";
      return [key, wireCredentialName(key) && !errorWord ? JSON_REDACTED : visit(member, key)];
    })
  );
}

/** Body text with only credentials removed. JSON and form bodies keep every other member; other text keeps the broad rule. */
export function wireBodyText(text: string, contentType: string | undefined): string {
  if (contentType?.toLowerCase().includes("application/x-www-form-urlencoded")) {
    return new URLSearchParams(
      [...new URLSearchParams(text).entries()].map(([key, value]): [string, string] => [
        key,
        wireCredentialName(key) ? WIRE_REDACTED : cleanString(value),
      ])
    ).toString();
  }
  try {
    return JSON.stringify(visit(JSON.parse(text), ""));
  } catch {
    // Not JSON (a page, a cut body): nothing here says which text is a value, so the broad rule applies.
    return redactCredentials(text);
  }
}
