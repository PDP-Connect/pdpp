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

/**
 * Names a scoped recording (`keepingCredentialValues`) keeps in the private copy: the values a repro of a load-only fault
 * needs, and the callback `handoff` a verdict judges by value. A kept name is also exempt from the shape rule (a signed
 * handoff is JWT-shaped). The public report never reads the wire copy, and its own pass hides these again.
 */
export const KEPT_CREDENTIAL_NAMES: ReadonlySet<string> = new Set(["code", "code_verifier", "session_id", "handoff"]);
const KEEP_NONE: ReadonlySet<string> = new Set();

/** Whether a header, form field, query parameter or JSON member of this name carries a credential. */
export function wireCredentialName(name: string, keep: ReadonlySet<string> = KEEP_NONE): boolean {
  return !keep.has(name.toLowerCase()) && SECRET_NAME.test(name);
}

const ASSIGNMENT = /(?<lead>[?&#;\s"'])(?<name>[\w-]+)=(?<value>[^&#\s"']*)/gu;

/** A string with credential shapes removed, and `name=value` pairs (a callback URL's `code=`) whose name is a credential. */
function cleanString(value: string, keep: ReadonlySet<string> = KEEP_NONE): string {
  // A kept `name=value` pair leaves the shape pass untouched: set it aside, run the pass, put it back.
  const aside: string[] = [];
  const guarded =
    keep.size === 0
      ? value
      : value.replace(ASSIGNMENT, (whole, lead: string, name: string, kept: string) => {
          if (!keep.has(name.toLowerCase())) {
            return whole;
          }
          aside.push(kept);
          return `${lead}${name}=\uE000${aside.length - 1}\uE000`;
        });
  const shapes = redactCredentialShapes(guarded);
  const cleaned = shapes.includes("=")
    ? shapes.replace(ASSIGNMENT, (whole, lead: string, name: string) =>
        wireCredentialName(name, keep) ? `${lead}${name}=${JSON_REDACTED}` : whole
      )
    : shapes;
  return aside.length === 0
    ? cleaned
    : cleaned.replace(/\uE000(?<at>\d+)\uE000/gu, (_, at: string) => aside[Number(at)] ?? "");
}

/** The value of a named member: a kept name keeps it as sent, any other goes through `cleanString`. */
function memberString(name: string, value: string, keep: ReadonlySet<string>): string {
  return keep.has(name.toLowerCase()) ? value : cleanString(value, keep);
}

/**
 * Query parameters of a signed (pre-authorised) URL such as a `Location` to a storage object: whoever holds the URL
 * holds the access, so the value is a credential even though the name does not say token or secret.
 */
const SIGNED_URL_PARAMETER =
  /(?<lead>[?&])(?<name>sig|signature|x-amz-signature|x-amz-credential|x-amz-security-token|x-goog-signature|x-goog-credential)=[^&#\s"']*/giu;

/** A header value: the whole value goes for a credential header, credential shapes and signed-URL parameters go from any other. */
export function wireHeaderValue(name: string, value: string, keep: ReadonlySet<string> = KEEP_NONE): string {
  return wireCredentialName(name, keep)
    ? WIRE_REDACTED
    : cleanString(value, keep).replace(
        SIGNED_URL_PARAMETER,
        (_whole, lead: string, parameter: string) => `${lead}${parameter}=${JSON_REDACTED}`
      );
}

/** A request target (path and query) with credential parameters hidden and everything else as sent. */
export function wireTarget(url: string, keep: ReadonlySet<string> = KEEP_NONE): string {
  const parsed = URL.parse(url);
  if (!parsed) {
    return WIRE_REDACTED;
  }
  const query = new URLSearchParams(
    [...parsed.searchParams.entries()].map(([key, value]): [string, string] => [
      key,
      wireCredentialName(key, keep) ? WIRE_REDACTED : memberString(key, value, keep),
    ])
  ).toString();
  return parsed.pathname + (query ? `?${query}` : "");
}

function visit(value: unknown, parentKey: string, keep: ReadonlySet<string>): unknown {
  if (typeof value === "string") {
    return memberString(parentKey, value, keep);
  }
  if (Array.isArray(value)) {
    return value.map((member) => visit(member, parentKey, keep));
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, member]) => {
      // `error.code` is the protocol error word under test; a top-level `code` is an authorization code.
      const errorWord = key.toLowerCase() === "code" && parentKey.toLowerCase() === "error";
      return [key, wireCredentialName(key, keep) && !errorWord ? JSON_REDACTED : visit(member, key, keep)];
    })
  );
}

/** Body text with only credentials removed. JSON and form bodies keep every other member; other text keeps the broad rule. */
export function wireBodyText(
  text: string,
  contentType: string | undefined,
  keep: ReadonlySet<string> = KEEP_NONE
): string {
  if (contentType?.toLowerCase().includes("application/x-www-form-urlencoded")) {
    return new URLSearchParams(
      [...new URLSearchParams(text).entries()].map(([key, value]): [string, string] => [
        key,
        wireCredentialName(key, keep) ? WIRE_REDACTED : memberString(key, value, keep),
      ])
    ).toString();
  }
  try {
    return JSON.stringify(visit(JSON.parse(text), "", keep));
  } catch {
    // Not JSON (a page, a cut body): nothing here says which text is a value, so the broad rule applies.
    return redactCredentials(text);
  }
}
