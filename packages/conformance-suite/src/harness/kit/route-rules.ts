// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the suite, not the kit, decides about the routes that drive a flow: who sends each one and which values of the
// case it must carry. A kit may place a value in its own template; it may not drop it, hardcode it, or have the flow's
// request sent as another actor. A kit that breaks a rule is refused before anything is sent (a stop naming the kit),
// because a result must not depend on the kit being honest.
//
// The table below is the one place these rules live. docs/adapter-contract.md §3.3 quotes it.

import type { KitParameters } from "./kit-config.ts";
import { type Actor, kitFault, type RouteTemplate } from "./route-template.ts";

/** An actor that is never the owner: client requests (authorize, push, token) carry no owner credential. */
const CLIENT_SIDE: readonly Actor[] = ["none", "client", "appUser"];

interface RouteRule {
  /** The actors that may send the route. */
  readonly actors: readonly Actor[];
  /** Placeholders the template must carry as `{name}`. An entry of several names is satisfied by any one of them. */
  readonly requires: readonly (readonly string[])[];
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

export const ROUTE_RULES: Readonly<Record<string, RouteRule>> = {
  authorizeRequest: { actors: CLIENT_SIDE, requires: REQUEST_VALUES },
  pushedRequest: { actors: CLIENT_SIDE, requires: REQUEST_VALUES },
  reviewRead: { actors: ["owner"], requires: [["sessionId"]] },
  reviewDecision: { actors: ["owner"], requires: [["sessionId"], ["decision"]] },
  tokenExchange: { actors: CLIENT_SIDE, requires: [["code"], ["codeVerifier"]] },
  instanceRegister: { actors: ["owner"], requires: [["instanceId"]] },
  ownerTokenMint: { actors: ["owner"], requires: [["instanceId"]] },
};

/** The routes a flow cannot start without. */
const FLOW_ROUTES: Readonly<Record<string, readonly string[]>> = {
  "api-approval": ["authorizeRequest", "reviewDecision", "tokenExchange"],
  "pushed-authorization-request": ["pushedRequest"],
};

/** A value reaches the product only if the template carries it as a required placeholder (`{name}`, not `{name?}`). */
const carries = (route: RouteTemplate, name: string) => JSON.stringify(route).includes(`{${name}}`);

/** Refuse a kit whose route breaks a rule, before anything is sent. */
export function checkRouteRules(parameters: KitParameters): void {
  const { routes = {}, addresses = {}, authorizationEntry } = parameters;
  const flow = authorizationEntry?.flow;
  for (const name of FLOW_ROUTES[flow ?? ""] ?? []) {
    if (!routes[name]) {
      throw kitFault("routes", `parameters declare no "${name}" route, which the ${flow} flow needs.`);
    }
  }
  for (const [name, rule] of Object.entries(ROUTE_RULES)) {
    const route = routes[name];
    if (!route) continue;
    if (!rule.actors.includes(route.as)) {
      throw kitFault("routes", `route "${name}" is sent as "${route.as}"; the suite sends it only as ${rule.actors.map((actor) => `"${actor}"`).join(" or ")}.`);
    }
    for (const alternatives of rule.requires) {
      if (!alternatives.some((placeholder) => carries(route, placeholder))) {
        throw kitFault("routes", `route "${name}" does not carry {${alternatives.join("} or {")}}, a value the suite must be able to send and judge. Place it in the template; do not drop or hardcode it.`);
      }
    }
  }
  if ((flow === "api-approval" || flow === "pushed-authorization-request") && Object.keys(authorizationEntry?.parameters ?? {}).length > 0) {
    throw kitFault("authorizationEntry", `entry parameters have no browser address to go on in the ${flow} flow; the suite does not drop them silently, so the kit must not declare them.`);
  }
  const entry = addresses.consentEntry;
  if (entry !== undefined && flow === "pushed-authorization-request" && !entry.includes("{requestUri}")) {
    throw kitFault("addresses", 'address "consentEntry" does not carry {requestUri}, the reference the product gave for the pushed request.');
  }
}
