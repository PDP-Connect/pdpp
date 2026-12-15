// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A product's routes that Core does not name (declaration submit, record ingest, client registration, ...), written as
// templates the suite fills and sends (adapter contract, `parameters.routes`). The suite sends every request and reads
// every answer; the product only supplies the method, the address, which actor's credential to send and the shape of
// the body it expects.
//
// Placeholders:
//   `${NAME}`   a credential or private value by reference, from the run's secrets. Never logged or reported.
//   `{name}`    a case value the suite supplies (`{source}`, `{stream}`, `{records}`, `{as}`, `{rs}`, `{client.name}`).
//               In an address it is percent-encoded, except the product's own base addresses (`as`, `rs`, `app`, `peer.*`).
//   `{name?}`   as above, optional: when the suite has no value, the member that holds it is left out.
// A body that is exactly one placeholder keeps the value's type. Two repeat forms go beyond the contract's open
// question Q1: `{"$each": "streams", "as": "stream", "body": {...}}` repeats `body` for each item of a list, and
// `{"$lines": "records", "as": "record", "body": {...}}` does the same into newline-delimited JSON text.

import { stop } from "../case-stop.ts";
import type { PdppResponse } from "../http.ts";
import { request } from "../http.ts";

export type Actor = "none" | "owner" | "secondOwner" | "appUser" | "operator" | "client";

export interface RouteTemplate {
  readonly as: Actor;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly method: string;
  /** JSON paths into the reply the suite extracts: `{ "clientId": "$.client_id" }`. These arrange a case; they never decide a result. */
  readonly returns?: Readonly<Record<string, string>>;
  readonly url: string;
}

export type TemplateValues = Readonly<Record<string, unknown>>;

export interface RouteContext {
  /** The credential each actor sends, resolved from the run's secrets. */
  readonly credentials: Readonly<Partial<Record<Actor, string>>>;
  /** The owner's signed-in browser session, for a product whose owner routes need it with the bearer. Sent to its own origin only. */
  readonly session?: { readonly cookie: string; readonly origin: string };
  readonly secrets: Readonly<Record<string, string>>;
}

const SECRET = /\$\{([A-Z][A-Z0-9_]*)\}/gu;
const PLACEHOLDER = /\{([A-Za-z][A-Za-z0-9_.]*)(\?)?\}/gu;
const WHOLE = /^\{([A-Za-z][A-Za-z0-9_.]*)(\?)?\}$/u;
const BASE_ADDRESS = /^(?:as|rs|app|peer\..+)$/u;

function lookup(values: TemplateValues, path: string, optional = false): unknown {
  let current: unknown = values;
  for (const part of path.split(".")) {
    if (typeof current !== "object" || current === null || !Object.hasOwn(current, part)) {
      if (optional) {
        return undefined;
      }
      throw new Error(`The route template names {${path}}, which the suite does not supply here.`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function fillSecrets(text: string, secrets: Readonly<Record<string, string>>): string {
  return text.replace(SECRET, (_whole, name: string) => {
    const value = secrets[name];
    if (value === undefined) {
      throw new Error(`The route template names \${${name}}, which the run does not supply.`);
    }
    return value;
  });
}

function repeat(record: Record<string, unknown>, values: TemplateValues, secrets: Readonly<Record<string, string>>) {
  const source = (record.$each ?? record.$lines) as string;
  const name = typeof record.as === "string" ? record.as : "item";
  const list = lookup(values, source);
  if (!Array.isArray(list)) {
    throw new Error(`The route template repeats over {${source}}, which is not a list.`);
  }
  return list.map((item) => expandTemplate(record.body, { ...values, [name]: item }, secrets));
}

/** Fill a template value. Strings are filled, objects and arrays are walked, repeat forms expand, unsupplied optional members are dropped. */
export function expandTemplate(
  template: unknown,
  values: TemplateValues,
  secrets: Readonly<Record<string, string>>
): unknown {
  if (typeof template === "string") {
    const whole = WHOLE.exec(template);
    if (whole) {
      return lookup(values, whole[1] as string, whole[2] === "?");
    }
    return fillSecrets(template, secrets).replace(PLACEHOLDER, (_all, path: string) => String(lookup(values, path)));
  }
  if (Array.isArray(template)) {
    return template.map((item) => expandTemplate(item, values, secrets));
  }
  if (typeof template === "object" && template !== null) {
    const record = template as Record<string, unknown>;
    if (typeof record.$each === "string") {
      return repeat(record, values, secrets);
    }
    if (typeof record.$lines === "string") {
      return repeat(record, values, secrets)
        .map((line) => `${JSON.stringify(line)}\n`)
        .join("");
    }
    return Object.fromEntries(
      Object.entries(record)
        .map(([key, value]) => [key, expandTemplate(value, values, secrets)] as const)
        .filter(([, value]) => value !== undefined)
    );
  }
  return template;
}

/** An address: each case value is percent-encoded, so a source URL can sit in a path or a query. */
export function expandAddress(
  address: string,
  values: TemplateValues,
  secrets: Readonly<Record<string, string>>
): string {
  return fillSecrets(address, secrets).replace(PLACEHOLDER, (_all, name: string) => {
    const text = String(lookup(values, name));
    return BASE_ADDRESS.test(name) ? text : encodeURIComponent(text);
  });
}

function jsonPath(body: unknown, path: string): unknown {
  let current = body;
  for (const part of path.replace(/^\$\.?/u, "").split(".").filter(Boolean)) {
    if (typeof current !== "object" || current === null) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export interface RouteReply {
  readonly reply: PdppResponse;
  readonly returned: Readonly<Record<string, unknown>>;
}

/** Send one templated route and read the values it names from the reply. */
export async function callRoute(
  route: RouteTemplate,
  values: TemplateValues,
  context: RouteContext
): Promise<RouteReply> {
  const url = expandAddress(route.url, values, context.secrets);
  const token = route.as === "none" ? undefined : context.credentials[route.as];
  if (route.as !== "none" && token === undefined) {
    throw stop.control(`identities.${route.as}`, `A credential for the ${route.as}, to send the product's own route`);
  }
  const body = route.body === undefined ? undefined : expandTemplate(route.body, values, context.secrets);
  const headers = Object.fromEntries(
    Object.entries(route.headers ?? {}).map(([name, value]) => [name, String(expandTemplate(value, values, context.secrets))])
  );
  const text = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  if (route.as === "owner" && context.session && new URL(url).origin === context.session.origin) {
    headers.cookie = context.session.cookie;
  }
  if (text !== undefined && !Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
    headers["content-type"] = "application/json";
  }
  const reply = await request(url, "", {
    method: route.method,
    headers,
    ...(token !== undefined && { token }),
    ...(text !== undefined && { body: text }),
  });
  const returned = Object.fromEntries(
    Object.entries(route.returns ?? {}).map(([name, where]) => [name, jsonPath(reply.json, where)])
  );
  return { reply, returned };
}
