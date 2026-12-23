// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the suite, not the kit, decides about the routes that drive a flow: who sends each one and which values of the
// case it must carry. A kit may place a value in its own template; it may not drop it, hardcode it, or have the flow's
// request sent as another actor. A kit that breaks a rule is refused before anything is sent (a stop naming the kit),
// because a result must not depend on the kit being honest.
//
// The table below is the one place these rules live. docs/adapter-contract.md §3.3 quotes it.

import type { KitParameters, KitRouteName } from "./kit-config.ts";
import { type Actor, kitFault, type RouteTemplate } from "./route-template.ts";

/** An actor that is never the owner: client requests (authorize, push, token) carry no owner credential. */
const CLIENT_SIDE: readonly Actor[] = ["none", "client", "appUser"];

interface RouteRule {
  /** The actors that may send the route. */
  readonly actors: readonly Actor[];
  /** Placeholders the template must carry as `{name}`. An entry of several names is satisfied by any one of them. */
  readonly requires: readonly (readonly string[])[];
  /** Other actors the suite itself may send the kit's template as, for a case that names that actor. The kit cannot choose them. */
  readonly suiteSendsAs?: readonly Actor[];
  /** The one value the whole body must be, so the product receives it as the suite wrote it. */
  readonly wholeBody?: string;
}

const REQUEST_VALUES: readonly (readonly string[])[] = [
  ["clientId"],
  ["redirectUri"],
  ["state"],
  ["codeChallenge"],
  ["codeChallengeMethod"],
  ["responseType"],
  ["authorizationDetails", "authorizationDetailsJson"],
];

export const ROUTE_RULES: Readonly<Partial<Record<KitRouteName, RouteRule>>> = {
  authorizeRequest: { actors: CLIENT_SIDE, requires: REQUEST_VALUES },
  pushedRequest: { actors: CLIENT_SIDE, requires: REQUEST_VALUES },
  reviewRead: { actors: ["owner"], requires: [["sessionId"]] },
  // A representative's approval is the grantor's decision on the same route (owner-review.approve-as-grantor); the second
  // owner is the representative session with no authority over this owner's request.
  reviewDecision: { actors: ["owner"], requires: [["sessionId"], ["decision"]], suiteSendsAs: ["grantor", "secondOwner"] },
  // A lifecycle recovery (Core 1804) is asked for like any pushed request, read like a review and approved like a decision.
  recoveryRequest: { actors: CLIENT_SIDE, requires: REQUEST_VALUES },
  recoveryReview: { actors: ["owner"], requires: [["sessionId"]] },
  recoveryApprove: { actors: ["owner"], requires: [["sessionId"]] },
  tokenExchange: { actors: CLIENT_SIDE, requires: [["code"], ["codeVerifier"]] },
  instanceRegister: { actors: ["owner"], requires: [["instanceId", "instance"]] },
  // A product that chooses a connection's id itself: the owner adds an account, named by the suite's own fresh handle.
  instanceCreate: { actors: ["owner"], requires: [["source", "sourceAlias"], ["instanceId", "instance"]] },
  // A product may scope an owner credential by instance or by source (round-5 section 1.8: ownerNarrow, ownerForeign). The
  // template carries the scope it uses; the probe of rule K-e, not the template, decides what the credential reaches.
  ownerTokenMint: { actors: ["owner"], requires: [["instanceId", "source", "sourceAlias"]] },
  // Controls read back through Core (section 2.1, 2.2): what the suite changes is in the template.
  // flip:res — a product may take its declaration route, which carries the view, with the operator's credential.
  viewChange: { actors: ["owner", "operator"], requires: [["view"], ["fields"]] },
  // Section 4.4: the exact declaration document a case wrote, unknown members included; nothing in the kit rebuilds it.
  declarationDocumentSubmit: { actors: ["owner", "operator"], requires: [["document"]], wholeBody: "document" },
  declarationRead: { actors: ["none", "owner"], requires: [["source", "sourceAlias"]] },
  instanceDisconnect: { actors: ["owner"], requires: [["instanceId", "instance"]] },
  instanceDelete: { actors: ["owner"], requires: [["instanceId", "instance"]] },
  // Section 6.2: the retained approval is read for one grant; an owner's client-wide ending names the client.
  grantConsent: { actors: ["owner"], requires: [["grantId"]] },
  ownerClientEnd: { actors: ["owner"], requires: [["client.id"]] },
  // Section 6.2: the token the suite asks the product about, carried in the request body as the product's own form wants it.
  introspect: { actors: ["owner", "none"], requires: [["token"]] },
  // The owner's reads of what a disposition would apply to: one named grant, and a decommission's affected set.
  ownerOffer: { actors: ["owner"], requires: [["grantId"]] },
  ownerNarrowOffer: { actors: ["owner"], requires: [["grantId"]] },
  ownerClientOffer: { actors: ["owner"], requires: [["client.id"]] },
  // Whether the product holds an accepted declaration for the source the suite names: any answer but 404 says it does.
  // The instances the owner may read for a source now: the suite reads them to compare with the entry a signed-out client sees.
  instanceList: { actors: ["owner"], requires: [["source", "sourceAlias"]] },
  sourceAcceptance: { actors: ["none", "owner", "operator"], requires: [["source", "sourceAlias"]] },
  ownerDecommission: { actors: ["owner"], requires: [] },
  // The owner's other ending interfaces: the revoke route (one grant, with or without a choice), the decommission confirmation
  // (every active grant), and the owner app's own ending route.
  ownerRevoke: { actors: ["owner"], requires: [["grantId"], ["disposition"]] },
  ownerRevokeNoChoice: { actors: ["owner"], requires: [["grantId"]] },
  decommissionConfirm: { actors: ["owner"], requires: [["dispositions"]] },
  // `action` is what tells a grant ending from a client disconnect on this one route, so a template may not fix it.
  accountEnd: { actors: ["owner"], requires: [["action"], ["actionId"], ["dispositions"]] },
  // The sources the deployment serves, as the owner lists them: whole-deployment, no scope named.
  ownerSources: { actors: ["owner"], requires: [] },
  // The owner's read of the history's currency and the owner's re-establishment of it: whole-server owner actions, no grant named.
  lifecycleHistory: { actors: ["owner"], requires: [] },
  lifecycleReestablish: { actors: ["owner"], requires: [] },
  // Section 6.2: the product's trace of its own lookups for one request, read by the operator (the request id is in the URL).
  lookupTrace: { actors: ["operator"], requires: [["requestId"]] },
};

/** The routes a flow cannot start without. */
const FLOW_ROUTES: Readonly<Record<string, readonly KitRouteName[]>> = {
  "api-approval": ["authorizeRequest", "reviewDecision", "tokenExchange"],
  "pushed-authorization-request": ["pushedRequest"],
};

/**
 * A value reaches the product only if what the route sends (URL, body, headers) carries it as a required placeholder
 * (`{name}`, not `{name?}`). `returns` and `as` are read by the suite, never sent, so a placeholder there carries nothing.
 */
const carries = (route: RouteTemplate, name: string) => JSON.stringify([route.url, route.body ?? null, route.headers ?? null]).includes(`{${name}}`);

/**
 * The OAuth request fields the suite governs, by the name a request carries them under, and the case value each must hold.
 * A template that carries the placeholder in some other field but writes one of these fields itself has put the placeholder
 * out of the product's reach: the field the product reads would hold a value of the kit's own.
 */
const GOVERNED_FIELDS: Readonly<Record<string, string>> = {
  client_id: "clientId",
  code: "code",
  code_challenge: "codeChallenge",
  code_challenge_method: "codeChallengeMethod",
  code_verifier: "codeVerifier",
  redirect_uri: "redirectUri",
  response_type: "responseType",
  state: "state",
};

/** Every name and value a route sends as a header, a query or form field, or a member of a JSON object, at any depth. */
function sentFields(route: RouteTemplate): [string, string][] {
  const found: [string, string][] = [];
  const text = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (value !== null && typeof value === "object") {
      for (const [key, member] of Object.entries(value)) {
        found.push([key, text(member)]);
        walk(member);
      }
    }
  };
  const pairs = (encoded: string): void => {
    for (const pair of encoded.split("&")) {
      const [key = "", ...rest] = pair.split("=");
      found.push([decodeURIComponent(key.replace(/\+/gu, " ")), rest.join("=")]);
    }
  };
  walk(route.headers);
  walk(route.body);
  const query = route.url.split("?")[1];
  if (query !== undefined) {
    pairs(query.split("#")[0] ?? "");
  }
  if (typeof route.body === "string") {
    pairs(route.body);
  }
  return found;
}

/** Dedicated machine introspection is intentionally not a generic credential-bearing template. */
export function machineIntrospectionRoute(route: RouteTemplate): boolean {
  return route.as === "none" && route.method === "POST" &&
    /^\{as\}\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/u.test(route.url) &&
    route.body === "token={token}" && route.bodyBytes === undefined &&
    Object.keys(route.headers ?? {}).length === 0 && Object.keys(route.returns ?? {}).length === 0;
}

/** The members of the document a wrapper may repeat beside it (section 6.3). */
export const DECLARATION_COMPANIONS: readonly string[] = [
  "document.declaration_version", "document.source.id", "document.publisher.id", "document.display.name", "document.streams?",
];

/** A declaration route must carry the exact document unchanged, with no second source of truth. */
export function declarationDocumentBodyError(body: unknown): string | undefined {
  if (body === "{document}") return undefined;
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return "must send {document} or a JSON object containing it exactly once.";
  }
  const allowed = new Set(["sourceAlias", ...DECLARATION_COMPANIONS].map((name) => `{${name}}`));
  let documents = 0;
  function valid(value: unknown, insideArray: boolean): boolean {
    if (value === "{document}") {
      documents += 1;
      return !insideArray;
    }
    if (typeof value === "string") return allowed.has(value) || !/[{}]/u.test(value);
    if (typeof value === "number" || typeof value === "boolean") return true;
    if (Array.isArray(value)) return value.every((item) => valid(item, true));
    if (value === null || typeof value !== "object") return false;
    return Object.entries(value).every(([key, member]) =>
      key !== "$each" && key !== "$lines" && !/[{}]/u.test(key) && valid(member, insideArray)
    );
  }
  return valid(body, false) && documents === 1
    ? undefined
    : "must contain exactly one {document} outside arrays and only fixed leaves or allowed declaration-derived values.";
}

/** Refuse a kit whose route breaks a rule, before anything is sent. */
export function checkRouteRules(parameters: KitParameters): void {
  const { routes = {}, addresses = {}, authorizationEntry } = parameters;
  const introspect = routes.introspect;
  if (introspect?.as === "none" && (!parameters.introspectionCaller || !machineIntrospectionRoute(introspect))) {
    throw kitFault("routes", "Machine introspection needs introspectionCaller and a POST to a static {as} path with exactly token={token} as its form body and no custom headers or return mappings.");
  }
  if (parameters.introspectionCaller && introspect?.as !== "none") {
    throw kitFault("routes", "introspectionCaller requires routes.introspect to use the machine form.");
  }
  const flow = authorizationEntry?.flow;
  for (const name of FLOW_ROUTES[flow ?? ""] ?? []) {
    if (!routes[name]) {
      throw kitFault("routes", `parameters declare no "${name}" route, which the ${flow} flow needs.`);
    }
  }
  for (const [name, rule] of Object.entries(ROUTE_RULES) as [KitRouteName, RouteRule][]) {
    const route = routes[name];
    if (!route) continue;
    if (!rule.actors.includes(route.as)) {
      throw kitFault("routes", `route "${name}" is sent as "${route.as}"; the suite sends it only as ${rule.actors.map((actor) => `"${actor}"`).join(" or ")}.`);
    }
    if (name === "declarationDocumentSubmit") {
      const error = declarationDocumentBodyError(route.body);
      if (error) throw kitFault("routes", `route "${name}" ${error}`);
    } else if (rule.wholeBody !== undefined && route.body !== `{${rule.wholeBody}}`) {
      throw kitFault("routes", `route "${name}" must send exactly {${rule.wholeBody}} as its body, so the product receives the document as the suite wrote it.`);
    }
    for (const alternatives of rule.requires) {
      if (!alternatives.some((placeholder) => carries(route, placeholder))) {
        throw kitFault("routes", `route "${name}" does not carry {${alternatives.join("} or {")}}, a value the suite must be able to send and judge. Place it in the template; do not drop or hardcode it.`);
      }
    }
  }
  for (const [name, rule] of Object.entries(ROUTE_RULES) as [KitRouteName, RouteRule][]) {
    const route = routes[name];
    if (!route) continue;
    const required = new Set(rule.requires.flat());
    for (const [field, value] of sentFields(route)) {
      const placeholder = GOVERNED_FIELDS[field];
      if (placeholder !== undefined && required.has(placeholder) && !value.includes(`{${placeholder}}`)) {
        throw kitFault("routes", `route "${name}" sends "${field}" without {${placeholder}}: the suite's value must be the one the product reads there, not a value of the kit's own.`);
      }
    }
  }
  if ((flow === "api-approval" || flow === "pushed-authorization-request") && Object.keys(authorizationEntry?.parameters ?? {}).length > 0) {
    throw kitFault("authorizationEntry", `entry parameters have no browser address to go on in the ${flow} flow; the suite does not drop them silently, so the kit must not declare them.`);
  }
  if (addresses.reviewEntry !== undefined && addresses.reviewEntry.split("{sessionId}").length !== 2) {
    throw kitFault("addresses", 'address "reviewEntry" does not carry {sessionId} exactly once, the session whose review the owner opens.');
  }
  const retained = routes.declarationRead;
  if (retained && (retained.method !== "GET" || !retained.url.startsWith("{as}/") || retained.url.startsWith("{as}//") ||
    retained.body !== undefined || retained.bodyBytes !== undefined || typeof retained.returns?.artifact !== "string" ||
    !/\{source(?:Alias)?\}/u.test(retained.url))) {
    throw kitFault("routes", "declarationRead must GET the named source from the AS without a body and map its full artifact.");
  }
  const entry = addresses.consentEntry;
  if (entry !== undefined && flow === "pushed-authorization-request" && !entry.includes("{requestUri}")) {
    throw kitFault("addresses", 'address "consentEntry" does not carry {requestUri}, the reference the product gave for the pushed request.');
  }
}

/** True when the suite may send the kit's route as this actor (the template's own actor, or one the rule lets the suite use). */
export function suiteMaySendAs(name: KitRouteName, route: RouteTemplate, actor: Actor): boolean {
  return route.as === actor || (ROUTE_RULES[name]?.suiteSendsAs ?? []).includes(actor);
}
