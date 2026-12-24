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
import type { CaseStop } from "../case-stop.ts";
import type { PdppResponse } from "../http.ts";
import { type ClientProof, provenForm } from "./client-proof.ts";
import { request } from "../http.ts";

export type Actor = "none" | "owner" | "secondOwner" | "grantor" | "appUser" | "operator" | "client" | "ownerNarrow" | "ownerForeign";

export interface RouteTemplate {
  readonly as: Actor;
  readonly body?: unknown;
  /** flip:res. `blobUpload` only: the body is the blob's own octets (`values.blob.bytes`), sent as they are. */
  readonly bodyBytes?: true;
  readonly headers?: Readonly<Record<string, string>>;
  readonly method: string;
  /** JSON paths into the reply the suite extracts: `{ "clientId": "$.client_id" }`. A case judges the product's own value that a path selects, never the path. */
  readonly returns?: Readonly<Record<string, string>>;
  readonly url: string;
}

export type TemplateValues = Readonly<Record<string, unknown>>;

export interface RouteContext {
  /** The credential each actor sends, resolved from the run's secrets. */
  readonly credentials: Readonly<Partial<Record<Actor, string>>>;
  /** The owner's signed-in browser session, for a product whose owner routes need it with the bearer. Sent to its own origin only. */
  readonly session?: { readonly cookie: string; readonly origin: string };
  /** Each actor's declared cookie credential (presentation cookie, or page session), by actor. Sent to its own origin only. */
  readonly cookies?: Readonly<Partial<Record<Actor, { readonly cookie: string; readonly origin: string }>>>;
  /** The origins the product declared (`as`, `rs`, `app`, `peer.*`). A route to any other origin is never sent. */
  readonly origins: ReadonlySet<string>;
  readonly secrets: Readonly<Record<string, string>>;
  /** Mint the source-scoped owner credential before the first send, for an owner route that names `sourceAlias`. */
  readonly scopedOwnerFirst?: boolean;
  /**
   * Get the actor a fresh credential, when the kit says how (an identity that signs in by route). True when it did.
   * The suite calls it when it holds no credential for the actor, and once when the product answers 401 to one it sent.
   */
  readonly renew?: (actor: Actor) => Promise<boolean>;
  /**
   * The owner's credential for the source a request names, minted through the kit's `ownerTokenMint` route. The suite
   * supplies it as `{ownerToken}` to a route that places that name in a header, for a product whose owner routes sit
   * behind a second service that forwards the owner's own token (the owner's browser holds it there). Never a value of
   * the kit's own: the suite mints it, from the credential the kit gave the owner.
   */
  readonly mintOwnerToken?: (values: TemplateValues) => Promise<string>;
}

/** A fault in what the kit supplied: the case stops, naming the kit, and the product is not judged. */
export const kitFault = (where: string, text: string): CaseStop => stop.control(`kit.${where}`, `The kit's ${text}`);

/** Headers a kit may not set: the suite sends the actor's credential and the session itself, and frames its own request. */
const FORBIDDEN_HEADERS = new Set([
  "authorization",
  "connection",
  "content-length",
  "cookie",
  "host",
  "proxy-authorization",
  "transfer-encoding",
]);

const TOKEN = /\$\{([A-Z][A-Z0-9_]*)\}|\{([A-Za-z][A-Za-z0-9_.]*)(\?)?\}/gu;
const WHOLE = /^\{([A-Za-z][A-Za-z0-9_.]*)(\?)?\}$/u;
/**
 * Names whose value goes into an address as it is: the product's base addresses, and `ownerReviewQuery`, the owner's choice
 * as the review route's query (`field[stream]=name&since[stream]=...`), which the suite builds and percent-encodes itself.
 */
const BASE_ADDRESS = /^(?:as|rs|app|peer\..+|ownerReviewQuery)$/u;
const LOOP_NAME = /^[a-z][A-Za-z0-9]*$/u;

function lookup(values: TemplateValues, path: string, optional = false): unknown {
  let current: unknown = values;
  for (const part of path.split(".")) {
    if (typeof current !== "object" || current === null || !Object.hasOwn(current, part)) {
      if (optional) {
        return undefined;
      }
      throw kitFault("template", `route template names {${path}}, which the suite does not supply here.`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * Fill every `${NAME}` and `{name}` of a string in one pass, so a value that was just filled in is never read as a
 * placeholder again. `{name?}` is allowed only as a whole value: inside longer text the member cannot be dropped.
 */
function fillText(
  text: string,
  values: TemplateValues,
  secrets: Readonly<Record<string, string>>,
  encode: (value: string, name: string, secret: boolean) => string
): string {
  return text.replace(TOKEN, (_all, secretName: string | undefined, name: string | undefined, optional: string | undefined) => {
    if (secretName !== undefined) {
      const value = secrets[secretName];
      if (value === undefined) {
        throw kitFault("template", `route template names \${${secretName}}, which the run does not supply.`);
      }
      return encode(value, secretName, true);
    }
    if (optional) {
      throw kitFault("template", `route template writes {${name}?} inside longer text. An optional value is allowed only as a whole value.`);
    }
    return encode(String(lookup(values, name as string)), name as string, false);
  });
}

function repeat(
  record: Record<string, unknown>,
  values: TemplateValues,
  secrets: Readonly<Record<string, string>>,
  dropped: string[] | undefined,
  path: string
) {
  const source = (record.$each ?? record.$lines) as string;
  const name = typeof record.as === "string" ? record.as : "item";
  const list = lookup(values, source);
  if (!Array.isArray(list)) {
    throw kitFault("template", `route template repeats over {${source}}, which is not a list.`);
  }
  // The suite may already have one item of the list in scope under the loop's name (ingestDelete runs once per record,
  // with `{record}` and `{records}` both supplied): looping binds the same item again, so the name still means one thing.
  const sameItem = Object.hasOwn(values, name) && list.includes(values[name]);
  if (!LOOP_NAME.test(name) || (Object.hasOwn(values, name) && !sameItem)) {
    throw kitFault("template", `route template repeats with the name "${name}", which is not a free name (it is one the suite supplies or is not a plain word).`);
  }
  return list.map((item) => walk(record.body, { ...values, [name]: item }, secrets, dropped, `${path}[]`));
}

function walk(
  template: unknown,
  values: TemplateValues,
  secrets: Readonly<Record<string, string>>,
  dropped: string[] | undefined,
  path: string
): unknown {
  if (typeof template === "string") {
    const whole = WHOLE.exec(template);
    if (whole) {
      const value = lookup(values, whole[1] as string, whole[2] === "?");
      if (value === undefined) {
        dropped?.push(path);
      }
      return value;
    }
    return fillText(template, values, secrets, (value) => value);
  }
  if (Array.isArray(template)) {
    return template.map((item, index) => walk(item, values, secrets, dropped, `${path}[${index}]`)).filter((item) => item !== undefined);
  }
  if (typeof template === "object" && template !== null) {
    const record = template as Record<string, unknown>;
    if (typeof record.$each === "string") {
      return repeat(record, values, secrets, dropped, path);
    }
    if (typeof record.$lines === "string") {
      return repeat(record, values, secrets, dropped, path)
        .map((line) => `${JSON.stringify(line)}\n`)
        .join("");
    }
    return Object.fromEntries(
      Object.entries(record)
        .map(([key, value]) => [key, walk(value, values, secrets, dropped, `${path}.${key}`)] as const)
        .filter(([, value]) => value !== undefined)
    );
  }
  return template;
}

/**
 * Fill a template value. Strings are filled, objects and arrays are walked, repeat forms expand, unsupplied optional
 * members are dropped. A member dropped for want of an optional value is named in `dropped` (by its path in the
 * template), so the record of what was sent can say what was left out.
 */
export function expandTemplate(
  template: unknown,
  values: TemplateValues,
  secrets: Readonly<Record<string, string>>,
  dropped?: string[]
): unknown {
  return walk(template, values, secrets, dropped, "$");
}

/**
 * An address: each case value and each credential is percent-encoded, so a source URL can sit in a path or a query and
 * a credential cannot add to the address. The product's own base addresses are inserted as they are.
 */
export function expandAddress(
  address: string,
  values: TemplateValues,
  secrets: Readonly<Record<string, string>>
): string {
  return fillText(address, values, secrets, (value, name, secret) =>
    !secret && BASE_ADDRESS.test(name) ? value : encodeURIComponent(value)
  );
}

/**
 * A plain path into a reply: `$`, `.name`, `[n]` and `[*]` (the contract's forms). `[*]` takes every member of an array;
 * steps after it are read from each member, so `$.data[*].id` is the list of ids. A path that leaves the reply is undefined.
 */
export function jsonPath(body: unknown, path: string): unknown {
  const steps = [...path.replace(/^\$/u, "").matchAll(/\.([^.[\]]+)|\[(\d+|\*)\]/gu)].map((match) => match[1] ?? match[2] ?? "");
  const read = (current: unknown, rest: readonly string[]): unknown => {
    const [step, ...after] = rest;
    if (step === undefined) {
      return current;
    }
    if (step === "*") {
      return Array.isArray(current) ? current.map((member) => read(member, after)).filter((member) => member !== undefined) : undefined;
    }
    if (typeof current !== "object" || current === null) {
      return undefined;
    }
    return read((current as Record<string, unknown>)[step], after);
  };
  return read(body, steps);
}

export interface RouteReply {
  /** Members left out of what was sent because the suite had no value for their optional placeholder. */
  readonly dropped: readonly string[];
  readonly reply: PdppResponse;
  readonly returned: Readonly<Record<string, unknown>>;
  /** The expanded route URL the request was sent to. */
  readonly url: string;
}

/**
 * The authorization response a product answers as a browser redirect: a 302 or 303 whose absolute `Location` carries
 * `code` or `error` (RFC 6749 sections 4.1.2 and 4.1.2.1). Any other redirect (a sign-in, a next page) is not one.
 */
export function authorizationResponseIn(reply: Pick<PdppResponse, "headers" | "status">): string | undefined {
  if (reply.status !== 302 && reply.status !== 303) return undefined;
  const location = reply.headers.get("location") ?? "";
  const sent = URL.parse(location)?.searchParams;
  return sent?.has("code") === true || sent?.has("error") === true ? location : undefined;
}

/**
 * An endpoint the product's discovery document names: on a declared origin, and bare. A query would duplicate the
 * parameters the suite sets; a fragment would take them out of the request.
 */
export function declaredEndpoint(url: string, origins: ReadonlySet<string>, what: string): string {
  declaredAddress(url, origins, what);
  const { hash, search } = new URL(url);
  if (search !== "" || hash !== "") {
    throw kitFault("origin", `${what} carries a query or a fragment, which the suite does not send a request through.`);
  }
  return url;
}

/** The address, once filled, is on an origin the product declared. Otherwise nothing is sent and the kit is named. */
export function declaredAddress(url: string, origins: ReadonlySet<string>, what: string): string {
  let origin: string;
  let parsed: URL;
  try {
    parsed = new URL(url);
    origin = parsed.origin;
  } catch (cause) {
    // The address is not quoted: a kit may have written a credential into it.
    throw Object.assign(kitFault("origin", `${what} is not an address.`), { cause });
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw kitFault("origin", `${what} carries a user name or password in its address.`);
  }
  if (!origins.has(origin)) {
    throw kitFault(
      "origin",
      `${what} is not at one of the origins the product declared (${[...origins].join(", ")}). The suite sent nothing there.`
    );
  }
  return url;
}

function checkedHeaders(headers: Readonly<Record<string, string>>, values: TemplateValues, secrets: Readonly<Record<string, string>>, dropped: string[]) {
  const out: Record<string, string> = {};
  for (const [name, template] of Object.entries(headers)) {
    const value = expandTemplate(template, values, secrets, dropped);
    if (value === undefined) {
      continue;
    }
    const text = String(value);
    if (!/^[A-Za-z0-9-]+$/u.test(name) || FORBIDDEN_HEADERS.has(name.toLowerCase()) || /[\r\n]/u.test(text)) {
      throw kitFault("headers", `route sets the header "${name.slice(0, 40)}", which a kit may not set or which holds a line break.`);
    }
    out[name] = text;
  }
  return out;
}

/**
 * flip:res. The blob the suite uploads, as octets, for a route that sets `bodyBytes`. The route holds no `body` (two
 * bodies would leave it open which one the product gets), and the suite must hold a blob to send.
 */
function blobOctets(route: RouteTemplate, values: TemplateValues): { readonly bytes: Uint8Array; readonly contentType: string } {
  if (route.body !== undefined) {
    throw kitFault("template", "route sets both `body` and `bodyBytes`; a blob upload sends one of them.");
  }
  const blob = values.blob;
  const bytes = typeof blob === "object" && blob !== null ? (blob as Record<string, unknown>).bytes : undefined;
  const contentType = typeof blob === "object" && blob !== null ? (blob as Record<string, unknown>).contentType : undefined;
  if (!(bytes instanceof Uint8Array && typeof contentType === "string")) {
    throw kitFault("template", "route sets `bodyBytes`, and the suite holds no blob to send here.");
  }
  return { bytes, contentType };
}

/**
 * flip:res. `{sourceMethod}`: the last path segment of the product's name for the source (`sourceAlias`), which is the
 * name a product that keeps each source behind a configured method calls it by, as against its source address.
 */
function withSourceMethod(values: TemplateValues): TemplateValues {
  const alias = values.sourceAlias;
  if (typeof alias !== "string" || Object.hasOwn(values, "sourceMethod")) return values;
  const method = alias.split("/").filter(Boolean).pop();
  return method === undefined ? values : { ...values, sourceMethod: method };
}

/** Send one templated route and read the values it names from the reply. */
export async function callRoute(
  route: RouteTemplate,
  suppliedValues: TemplateValues,
  context: RouteContext
): Promise<RouteReply> {
  let values = withSourceMethod(suppliedValues);
  // A review route that names `{ownerReviewQuery}` reads the owner's choice; with none, the query is empty.
  if (!Object.hasOwn(values, "ownerReviewQuery")) values = { ...values, ownerReviewQuery: "" };
  if (context.mintOwnerToken && !Object.hasOwn(values, "ownerToken") && route.as === "owner" && JSON.stringify(route.headers ?? {}).includes("{ownerToken}")) {
    values = { ...values, ownerToken: await context.mintOwnerToken(values) };
  }
  const url = declaredAddress(expandAddress(route.url, values, context.secrets), context.origins, `route ${route.method} ${route.url.slice(0, 60)}`);
  const renew = route.as === "none" ? undefined : context.renew;
  if (route.as !== "none" && context.credentials[route.as] === undefined && renew) {
    await renew(route.as);
  }
  if (route.as !== "none" && context.credentials[route.as] === undefined) {
    throw stop.control(`identities.${route.as}`, `A credential for the ${route.as}, to send the product's own route`);
  }
  const dropped: string[] = [];
  const octets = route.bodyBytes ? blobOctets(route, values) : undefined;
  const body = route.body === undefined ? undefined : expandTemplate(route.body, values, context.secrets, dropped);
  const headers = checkedHeaders(route.headers ?? {}, values, context.secrets, dropped);
  // A confidential client authenticates itself (RFC 6749 section 2.3.1, RFC 7523). A kit may not set `Authorization` or a client
  // assertion: the suite adds the proof it holds for the client the request is made as, on a client-side route that carries no
  // actor credential.
  const proof = route.as === "none" && typeof values.clientAuthentication === "function" ? (values.clientAuthentication as () => ClientProof)() : undefined;
  const text =
    body === undefined
      ? undefined
      : typeof body === "string"
        ? proof?.fields ? provenForm(new URLSearchParams(body), proof).toString() : body
        : JSON.stringify(proof?.fields ? { ...(body as Record<string, unknown>), ...proof.fields } : body);
  const actorCookie = context.cookies?.[route.as] ?? (route.as === "owner" ? context.session : undefined);
  if (actorCookie && new URL(url).origin === actorCookie.origin) {
    headers.cookie = actorCookie.cookie;
  }
  Object.assign(headers, proof?.headers);
  if (octets !== undefined) {
    // flip:res. The blob's own media type, unless the route names a Content-Type header itself.
    if (!Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
      headers["content-type"] = octets.contentType;
    }
  } else if (text !== undefined && !Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
    headers["content-type"] = "application/json";
  }
  // A product whose owner credential only mints scoped ones answers 401 to it on its owner routes: the route is asked once
  // more under the credential minted for the case's source (`ownerTokenMint`), the way `introspect` is (contract 6.2).
  let scoped: string | undefined;
  // A caller that records the owner's exchange as evidence (AS-52 deny/review) asks for the source-scoped credential
  // first (`scopedOwnerFirst`), so one exchange is recorded instead of a 401 to the bootstrap credential and then the
  // real one. Other routes, the seed's among them, keep the bootstrap credential and the 401 retry below.
  if (
    context.scopedOwnerFirst === true &&
    route.as === "owner" &&
    context.mintOwnerToken &&
    typeof values.sourceAlias === "string" &&
    values.sourceAlias !== "" &&
    !JSON.stringify(route.headers ?? {}).includes("{ownerToken}")
  ) {
    scoped = await context.mintOwnerToken(values).catch(() => undefined);
  }
  const send = () => {
    const token = route.as === "none" ? undefined : (scoped ?? context.credentials[route.as]);
    return request(url, "", {
      method: route.method,
      headers,
      ...(token !== undefined && { token }),
      ...(octets !== undefined ? { body: octets.bytes } : text !== undefined && { body: text }),
    });
  };
  let reply = await send();
  // A credential that expired during a long run is renewed once, the way the kit says; the second answer stands.
  if (reply.status === 401 && renew && route.as !== "none" && (await renew(route.as))) {
    reply = await send();
  }
  if (reply.status === 401 && scoped === undefined && route.as === "owner" && context.mintOwnerToken && !JSON.stringify(route.headers ?? {}).includes("{ownerToken}")) {
    scoped = await context.mintOwnerToken(values).catch(() => undefined);
    if (scoped !== undefined) reply = await send();
  }
  const returned = Object.fromEntries(
    Object.entries(route.returns ?? {}).map(([name, where]) => [name, jsonPath(reply.json, where)])
  );
  const sentTo = returned.redirectUri === undefined ? authorizationResponseIn(reply) : undefined;
  return { dropped, reply, returned: sentTo === undefined ? returned : { ...returned, redirectUri: sentTo }, url };
}
