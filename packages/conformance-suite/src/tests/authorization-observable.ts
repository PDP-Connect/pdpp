// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What a client can observe of one authorization response, with the legitimately per-request parts normalized away.
//
// Core 1216 forbids an externally observable authorization-processing result that depends on protected owner state
// before the owner is authenticated. Core 1228 makes the refusal for a request the owner's state cannot support the
// refusal of an owner declining: the same error, `error_description`, parameters and headers. A server that hides a
// private failure badly differs from the ordinary exchange in a way a status or an error class does not show, so the
// cases compare these snapshots, not classes.

/**
 * Every field the comparison normalizes, in one place. A normalized field still has to be present or absent in both
 * exchanges (and keep its type); only its value is set aside because a conforming server draws a fresh one per request.
 */
export const NORMALIZED_FIELDS = {
  /** Response headers whose value is per request or per connection. Presence is still compared. */
  headers: [
    "age",
    "cf-ray",
    "content-length",
    "date",
    "etag",
    "ratelimit",
    "ratelimit-remaining",
    "ratelimit-reset",
    "request-id",
    "server-timing",
    "traceparent",
    "tracestate",
    "x-amzn-trace-id",
    "x-correlation-id",
    "x-ratelimit-remaining",
    "x-ratelimit-reset",
    "x-request-id",
    "x-response-time",
    "x-trace-id",
  ],
  /** JSON body members whose value is per request (RFC 9126 `request_uri`, its `expires_in` countdown). Type is still compared. */
  members: ["expires_in", "request_uri"],
  /** Redirect query parameters whose value names one transaction. */
  parameters: ["handle", "interaction", "interaction_id", "request", "request_id", "request_uri", "session", "uid"],
  /** A redirect value, or path segment, is also set aside when it is an opaque identifier: a UUID, or a 16+ character token with a digit. */
  opaqueValue: /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?=[^\s]*\d)[\w.~-]{16,})$/iu,
  /** A cookie's value, and the date of its expiry, are per request; its name and the other attributes are compared. */
  cookies: ["value", "expires", "max-age"],
} as const;

const VARIES = "<varies>";
const NO_ORIGIN = "";
const BASE = "https://normalized.invalid";
const PER_REQUEST_HEADERS: ReadonlySet<string> = new Set(NORMALIZED_FIELDS.headers);
const PER_REQUEST_MEMBERS: ReadonlySet<string> = new Set(NORMALIZED_FIELDS.members);
const PER_REQUEST_PARAMETERS: ReadonlySet<string> = new Set(NORMALIZED_FIELDS.parameters);
const COOKIE_DATES: ReadonlySet<string> = new Set(NORMALIZED_FIELDS.cookies.filter((part) => part !== "value"));

/** A response as a client sees it, normalized. Two responses are equivalent when their snapshots are equal. */
export interface Observable {
  /** `none` for an empty body, `json` for a JSON object, `other` for any other non-empty body. */
  readonly body:
    | { readonly kind: "none" | "other" }
    | { readonly kind: "json"; readonly members: Readonly<Record<string, string>> };
  readonly headers: Readonly<Record<string, string>>;
  readonly location?: {
    readonly origin: string;
    readonly parameters: Readonly<Record<string, string>>;
    readonly path: string;
  };
  readonly status: number;
}

const opaque = (value: string) => NORMALIZED_FIELDS.opaqueValue.test(value);
const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/iu;

function normalizedCookie(cookie: string): string {
  const [pair = "", ...attributes] = cookie.split(";").map((part) => part.trim());
  const name = pair.split("=")[0] ?? "";
  const kept = attributes
    .map((attribute) => {
      const [key = "", ...value] = attribute.split("=");
      const lower = key.trim().toLowerCase();
      return value.length === 0 ? lower : `${lower}=${COOKIE_DATES.has(lower) ? VARIES : value.join("=").trim()}`;
    })
    .sort();
  return [`${name}=${VARIES}`, ...kept].join("; ");
}

function headersOf(response: Response): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of response.headers) {
    const lower = name.toLowerCase();
    if (lower === "location" || lower === "set-cookie") {
      continue;
    }
    headers[lower] = PER_REQUEST_HEADERS.has(lower) ? VARIES : value;
  }
  const cookies = response.headers.getSetCookie().map(normalizedCookie).sort();
  if (cookies.length > 0) {
    headers["set-cookie"] = cookies.join(" | ");
  }
  return headers;
}

function locationOf(value: string): NonNullable<Observable["location"]> {
  const absolute = ABSOLUTE_URL.test(value);
  const url = new URL(value, BASE);
  const parameters: Record<string, string> = {};
  for (const name of new Set(url.searchParams.keys())) {
    const values = url.searchParams.getAll(name).map((each) => (opaque(each) ? VARIES : each));
    parameters[name] = PER_REQUEST_PARAMETERS.has(name) ? VARIES : values.join(" | ");
  }
  return {
    origin: absolute ? url.origin : NO_ORIGIN,
    path: url.pathname
      .split("/")
      .map((segment) => (opaque(decodeURIComponent(segment)) ? VARIES : segment))
      .join("/"),
    parameters,
  };
}

function memberOf(name: string, value: unknown): string {
  if (!PER_REQUEST_MEMBERS.has(name)) {
    return JSON.stringify(value);
  }
  if (value === null) {
    return `${VARIES} null`;
  }
  return `${VARIES} ${Array.isArray(value) ? "array" : typeof value}`;
}

/** Read a response without consuming it. */
export async function observableOf(response: Response): Promise<Observable> {
  const location = response.headers.get("location");
  const text = await response.clone().text();
  let body: Observable["body"] = text.length === 0 ? { kind: "none" } : { kind: "other" };
  try {
    const decoded: unknown = JSON.parse(text);
    if (decoded !== null && typeof decoded === "object" && !Array.isArray(decoded)) {
      body = {
        kind: "json",
        members: Object.fromEntries(Object.entries(decoded).map(([name, value]) => [name, memberOf(name, value)])),
      };
    }
  } catch {
    // A body that is not JSON keeps its kind.
  }
  return {
    status: response.status,
    headers: headersOf(response),
    ...(location === null ? {} : { location: locationOf(location) }),
    body,
  };
}

function differing(
  what: string,
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>
): string[] {
  return [...new Set([...Object.keys(left), ...Object.keys(right)])]
    .sort((a, b) => a.localeCompare(b))
    .flatMap((name) => {
      const a = left[name];
      const b = right[name];
      if (a === b) {
        return [];
      }
      if (a === undefined || b === undefined) {
        return [
          `${what} "${name}" is ${a === undefined ? "absent" : "present"} here and ${b === undefined ? "absent" : "present"} in the other`,
        ];
      }
      return [`${what} "${name}" is ${a} here and ${b} in the other`];
    });
}

/** Each way one snapshot differs from the other, as a statement. Empty when the exchanges are equivalent. */
export function differences(left: Observable, right: Observable): string[] {
  const found: string[] = [];
  if (left.status !== right.status) {
    found.push(`status is ${left.status} here and ${right.status} in the other`);
  }
  found.push(...differing("header", left.headers, right.headers));
  if (left.location && right.location) {
    if (left.location.origin !== right.location.origin || left.location.path !== right.location.path) {
      found.push(
        `Location is ${left.location.origin}${left.location.path} here and ${right.location.origin}${right.location.path} in the other`
      );
    }
    found.push(...differing("Location parameter", left.location.parameters, right.location.parameters));
  } else if (left.location || right.location) {
    found.push(
      `Location is ${left.location ? "present" : "absent"} here and ${right.location ? "present" : "absent"} in the other`
    );
  }
  if (left.body.kind !== right.body.kind) {
    found.push(`body is ${left.body.kind} here and ${right.body.kind} in the other`);
  } else if (left.body.kind === "json" && right.body.kind === "json") {
    found.push(...differing("body member", left.body.members, right.body.members));
  }
  return found;
}

/** One line a reader can compare by eye: the normalized status, headers, redirect and body members. */
export function describe(observable: Observable): string {
  const headers = Object.entries(observable.headers).map(([name, value]) => `${name}: ${value}`);
  const location = observable.location
    ? [
        `Location ${observable.location.origin}${observable.location.path}${
          Object.keys(observable.location.parameters).length === 0
            ? ""
            : `?${Object.entries(observable.location.parameters)
                .map(([name, value]) => `${name}=${value}`)
                .join("&")}`
        }`,
      ]
    : [];
  const body =
    observable.body.kind === "json"
      ? [
          `body {${Object.entries(observable.body.members)
            .map(([name, value]) => `${name}: ${value}`)
            .join(", ")}}`,
        ]
      : [`body ${observable.body.kind}`];
  return [`HTTP ${observable.status}`, ...headers, ...location, ...body].join("; ");
}
