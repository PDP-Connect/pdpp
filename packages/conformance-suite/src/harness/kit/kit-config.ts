// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The part of a product's `parameters.json` (adapter contract `pdpp-conformance-controls/2`) that the seed and the
// authorization journey read, with the run's private values resolved. The suite sends every request, reads every
// answer and judges. Nothing here answers a question for the product.

import type { PageTask } from "../browser/owner-pages.ts";
import { checkRouteRules } from "./route-rules.ts";
import { type Actor, kitFault, type RouteContext, type RouteTemplate } from "./route-template.ts";

export interface KitIdentity {
  /** A `${NAME}` reference to a bearer the suite sends. */
  readonly credential?: string;
  readonly login?: string;
  /** A `${NAME}` reference to the secret a `sign-in` page task types. */
  readonly secret?: string;
  readonly signIn?: "route" | "page";
}

export interface KitClient {
  readonly clientId?: string;
  readonly name: "client" | "client2";
  readonly redirectUris?: readonly string[];
  readonly registration: "preregistered" | "route" | "metadata-document";
}

export interface KitParameters {
  /** `authorizationServerDiscovery`, and `ownerSignIn`: where an owner starts signing in, when the product's owner routes need a signed-in session. */
  readonly addresses?: Readonly<Record<string, string>>;
  readonly authorizationEntry?: {
    readonly flow: "authorization-code" | "pushed-authorization-request" | "device" | "api-approval";
    readonly parameters?: Readonly<Record<string, string>>;
    readonly pkce?: boolean;
  };
  readonly clients?: readonly KitClient[];
  readonly identities?: Readonly<Partial<Record<"owner" | "secondOwner" | "appUser" | "operator", KitIdentity>>>;
  readonly ownerReadScope?: Readonly<Record<string, string>>;
  readonly pages?: readonly PageTask[];
  readonly routes?: Readonly<Record<string, RouteTemplate>>;
  readonly sourceAliases?: Readonly<Record<string, string>>;
}

/** The parameters, the product's own base addresses, and the private values (`${NAME}` by name) of one run. */
export interface KitRun {
  /** `as`, `rs`: the product's own discovery bases, as the launcher reported them. */
  readonly bases: Readonly<Record<string, string>>;
  /** Whether the product stores more than one instance of a source (declaration item `multi-instance`). */
  readonly multiInstance: boolean;
  readonly parameters: KitParameters;
  readonly secrets: Readonly<Record<string, string>>;
}

const REFERENCE = /^\$\{([A-Z][A-Z0-9_]*)\}$/u;

/** Resolve a credential reference against the run's private values. */
export function secretOf(reference: string | undefined, secrets: Readonly<Record<string, string>>): string | undefined {
  const name = reference === undefined ? undefined : REFERENCE.exec(reference)?.[1];
  return name === undefined ? undefined : secrets[name];
}

/** The credential each actor sends on a route, from `identities`. */
export function routeContext(run: KitRun, session?: RouteContext["session"]): RouteContext {
  const credentials: Partial<Record<Actor, string>> = {};
  for (const [actor, identity] of Object.entries(run.parameters.identities ?? {})) {
    const value = secretOf(identity.credential, run.secrets);
    if (value !== undefined) {
      credentials[actor as Actor] = value;
    }
  }
  return { credentials, origins: declaredOrigins(run), secrets: run.secrets, ...(session && { session }) };
}

/** The origins of the addresses the product declared (`as`, `rs`, `app`, `peer.*`). The suite sends nothing anywhere else. */
export function declaredOrigins(run: KitRun): ReadonlySet<string> {
  const origins = new Set<string>();
  for (const base of Object.values(run.bases)) {
    try {
      origins.add(new URL(base).origin);
    } catch {
      // A base that is not an address declares no origin.
    }
  }
  return origins;
}

const DECLARED_START = /^\{(?:as|rs|app)\}/u;
const PAGE_START = /^\{(?:as|rs|app|request)\}/u;

/**
 * The only parameters a kit may add to an authorization request, beside what the suite always sends. A list of what is
 * allowed, not of what is refused: a parameter outside it (`request`, `request_uri`, `resource`, `claims`, `audience`,
 * `scope` and every other one a server may honour in place of the suite's own) can change what the owner is asked to
 * approve, so a kit may not set it.
 */
export const ALLOWED_AUTHORIZATION_ENTRY_PARAMETERS: ReadonlySet<string> = new Set([
  "acr_values",
  "display",
  "login_hint",
  "max_age",
  "nonce",
  "prompt",
  "ui_locales",
]);

/** Query members of a Core read. A kit's owner-read scope may not name one: it is added to the suite's own reads. */
const CORE_QUERY_MEMBERS: ReadonlySet<string> = new Set([
  "changes_since",
  "cursor",
  "expand",
  "fields",
  "filter",
  "instance_id",
  "limit",
  "order",
  "sort",
  "view",
]);

/** The only values a scope member may take: names of what the suite itself seeded. */
const SCOPE_VALUES: ReadonlySet<string> = new Set(["{source}", "{sourceAlias}"]);

/**
 * Refuse, before anything is sent, a kit that tries to steer the suite: a reserved authorization parameter, an
 * address or page that does not start at a declared origin, a scope that is not made from what the suite seeded.
 * Every refusal is a stop that names the kit; the product is not judged.
 */
export function validateKit(run: KitRun): void {
  const { addresses = {}, authorizationEntry, pages = [], ownerReadScope = {}, routes = {} } = run.parameters;
  // Adapter contract D4: a `${NAME}` credential reference is allowed only in an identity's credential or secret and a
  // client's secret. In a route, an address, a page task or an entry parameter it would send a credential somewhere
  // the suite did not choose (another actor's secret on an owner route, a secret in a URL).
  for (const [where, part] of [["routes", routes], ["addresses", addresses], ["pages", pages], ["authorizationEntry", authorizationEntry]] as const) {
    if (JSON.stringify(part ?? null).includes("${")) {
      throw kitFault("template", `${where} name a \${NAME} credential reference; a credential reference belongs only in an identity or a client secret.`);
    }
  }
  for (const name of Object.keys(authorizationEntry?.parameters ?? {})) {
    if (!ALLOWED_AUTHORIZATION_ENTRY_PARAMETERS.has(name)) {
      throw kitFault(
        "authorizationEntry",
        `authorization entry sets "${name.slice(0, 40)}", which a kit may not add to an authorization request (it may set ${[...ALLOWED_AUTHORIZATION_ENTRY_PARAMETERS].join(", ")}).`
      );
    }
  }
  for (const [name, address] of Object.entries(addresses)) {
    if (!DECLARED_START.test(address)) {
      throw kitFault("origin", `address "${name}" does not start at {as}, {rs} or {app}.`);
    }
  }
  for (const [name, route] of Object.entries(routes)) {
    if (!DECLARED_START.test(route.url)) {
      throw kitFault("origin", `route "${name}" does not start at {as}, {rs} or {app}.`);
    }
  }
  for (const page of pages) {
    if (!PAGE_START.test(page.match)) {
      throw kitFault("origin", `page task "${page.task}" does not match from {as}, {rs}, {app} or {request}.`);
    }
    // An address pattern is compared with the page's address; a secret in it would be filled, then compared and shown.
    if (page.match.includes("${")) {
      throw kitFault("origin", `page task "${page.task}" names a secret in its address pattern.`);
    }
  }
  for (const [name, value] of Object.entries(ownerReadScope)) {
    if (!/^[a-z][a-z0-9_]*$/u.test(name) || CORE_QUERY_MEMBERS.has(name) || !SCOPE_VALUES.has(value)) {
      throw kitFault(
        "ownerReadScope",
        `owner-read scope "${name}" is not allowed: a scope member is a plain name that Core does not use, valued {source} or {sourceAlias}.`
      );
    }
  }
  // Who sends each flow route and which case values it must carry are the suite's rules, not the kit's.
  checkRouteRules(run.parameters);
}

/** The kit's owner-read scope filled from what the suite seeded. Run `validateKit` first. */
export function ownerReadScopeOf(run: KitRun, source: string, sourceAlias: string): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(run.parameters.ownerReadScope ?? {}).map(([name, value]) => [name, value === "{source}" ? source : sourceAlias])
  );
}

/** The value of every route placeholder that is not about a case: the product's own base addresses. */
export function baseValues(run: KitRun): Readonly<Record<string, string>> {
  return { ...run.bases };
}
