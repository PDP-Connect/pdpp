// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client's entry to a product whose owner approves by its own routes (flow `api-approval`). A case sends an ordinary
// authorization request to the endpoint the product's metadata names. The suite sends it there first, as any client
// would. Only when that endpoint serves no client request (404 or 405) does the suite play the step: it sends the case's
// own request values on the kit's `authorizeRequest` route and answers the case with a redirect to the owner's review at
// the kit's `reviewEntry` address. A played step is named as played (`playedEntry`), so no case reads it as the product's
// own entry, and what was sent is handed back member for member, so a case can tell a value the route could not carry.
//
// `reviewEntry` is the address of the owner's review of one pending request, with {sessionId} where the product's session
// goes. The same address maps a location, played or the product's own redirect, back to the session the routes read.

import { stop } from "../case-stop.ts";
import { sessionFromParts } from "./session-of-location.ts";
import type { PdppResponse } from "../http.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, expandAddress, kitFault, type RouteContext } from "../kit/route-template.ts";
import type { SentParameters } from "../product-answer.ts";

/** OAuth request parameters and the case value each fills on the kit's route (adapter contract section 6.3). */
const REQUEST_VALUE: Readonly<Record<string, string>> = {
  client_id: "clientId",
  redirect_uri: "redirectUri",
  state: "state",
  code_challenge: "codeChallenge",
  code_challenge_method: "codeChallengeMethod",
  response_type: "responseType",
};
/** Parameters a client sends as JSON text in a query; the route carries them as JSON values. */
const JSON_PARAMETERS = new Set(["authorization_details", "client_display", "client_claims"]);

/** The session a location names, read against the kit's `reviewEntry` address; undefined when it is not that address. */
export function sessionOfLocation(run: KitRun, location: string, base?: string): string | undefined {
  const entry = run.parameters.addresses?.reviewEntry;
  if (entry === undefined) return undefined;
  const [before, after] = entry.split("{sessionId}") as [string, string | undefined];
  if (after === undefined) return undefined;
  const fill = (part: string) => expandAddress(part, baseValues(run), run.secrets);
  return sessionFromParts(fill(before), fill(after), location, base);
}

/** The owner's review address of one session. */
export function reviewEntryOf(run: KitRun, sessionId: string): string {
  const entry = run.parameters.addresses?.reviewEntry;
  if (entry === undefined) throw kitFault("addresses", 'address "reviewEntry" is not declared, so the suite has no owner review address for a session.');
  return expandAddress(entry, { ...baseValues(run), sessionId }, run.secrets);
}

export interface PlayedEntry {
  readonly response: Response;
  /** What the step really sent, decoded; undefined when the product's own endpoint took the request. */
  readonly sent?: SentParameters;
  /** Plain words on the played exchange; undefined when the product's own endpoint took the request. */
  readonly played?: string;
}

const asResponse = (reply: PdppResponse): Response =>
  new Response(reply.status === 204 || reply.status === 304 || reply.text === "" ? null : reply.text, { status: reply.status, headers: reply.headers });

/**
 * Send a case's authorization request. The product's endpoint answers it unless it serves no client request; then the
 * step is played on the kit's route as described above.
 */
export async function enterByApi(input: {
  readonly run: KitRun;
  readonly request: Request;
  readonly session?: RouteContext["session"];
  /** Send the request as it is to the product's own endpoint. */
  readonly direct: (request: Request) => Promise<Response>;
}): Promise<PlayedEntry> {
  const { run, request } = input;
  const direct = await input.direct(request);
  if (direct.status !== 404 && direct.status !== 405) return { response: direct };
  // A PAR handle names an already-submitted request, not a request the kit may replay from a template.
  if (new URL(request.url).searchParams.has("request_uri")) return { response: direct };
  const route = run.parameters.routes?.authorizeRequest;
  if (route === undefined) return { response: direct };
  const query = new URL(request.url).searchParams;
  const parameters: Record<string, unknown> = {};
  for (const [name, value] of query) {
    if (!JSON_PARAMETERS.has(name)) {
      parameters[name] = value;
      continue;
    }
    try {
      parameters[name] = JSON.parse(value) as unknown;
    } catch {
      // Unparseable JSON is still the client's request; the product judges it as sent.
      parameters[name] = value;
    }
  }
  const values: Record<string, unknown> = { ...baseValues(run), request: parameters };
  for (const [name, value] of Object.entries(REQUEST_VALUE)) {
    if (query.has(name)) values[value] = query.get(name);
  }
  if (parameters.authorization_details !== undefined) {
    values.authorizationDetails = parameters.authorization_details;
    values.authorizationDetailsJson = query.get("authorization_details");
  }
  const template = JSON.stringify(route);
  // A value the route requires that the client's request does not carry cannot be sent: the case's request, as built, is
  // not one this played step can send, and nothing is judged on it.
  for (const value of [...Object.values(REQUEST_VALUE), "authorizationDetails", "authorizationDetailsJson"]) {
    if (template.includes(`{${value}}`) && values[value] === undefined) {
      throw stop.control("authorization-entry", `A client entry for a request without {${value}}: the kit's authorizeRequest route requires it, so the played step cannot send the request as the case built it`);
    }
  }
  const sentRoute = await callRoute(route, values, routeContext(run, input.session));
  // What was sent: each parameter the route carried, standard by its case value, any other as {request.<name>}.
  const sent = Object.fromEntries(
    Object.entries(parameters).filter(([name]) => {
      const value = REQUEST_VALUE[name] ?? (name === "authorization_details" ? "authorizationDetails" : undefined);
      const carried = (placeholder: string) => template.includes(`{${placeholder}}`) || template.includes(`{${placeholder}?}`);
      return (value !== undefined && (carried(value) || (value === "authorizationDetails" && carried("authorizationDetailsJson")))) || carried(`request.${name}`);
    })
  );
  const played = `The kit's authorizeRequest route (${route.method}), played in place of a client entry: the advertised authorization_endpoint answered the client's request with HTTP ${direct.status}`;
  const sessionId = sentRoute.reply.status >= 200 && sentRoute.reply.status < 300 ? text(sentRoute.returned.sessionId) : undefined;
  if (sessionId === undefined) {
    // The product refused the request on its own route, or answered with no session: its answer goes to the case as it is.
    if (sentRoute.reply.status >= 200 && sentRoute.reply.status < 300 && plainObject(sentRoute.reply.json).error === undefined) {
      throw kitFault("returns", 'mapping "sessionId" for route authorizeRequest found nothing in the product\'s well-formed reply. Fix the JSON path; the suite does not guess.');
    }
    return { response: asResponse(sentRoute.reply), sent, played };
  }
  return { response: new Response(null, { status: 302, headers: { location: reviewEntryOf(run, sessionId) } }), sent, played };
}
