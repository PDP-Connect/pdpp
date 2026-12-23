// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The start of a grant for a product that takes the client's request by push (RFC 9126), not in the browser's address:
// the suite, as the client, sends the request to the product's own route and gets a request reference back. The owner
// is then sent to the product's consent entry with that reference and decides on the product's own pages, exactly as in
// the plain code flow. The suite never decides for the owner here; this only builds the address the owner's browser opens.

import { baseValues, declaredOrigins, heldConfidentialClient, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, declaredAddress, expandAddress, kitFault } from "../kit/route-template.ts";
import { jsonObjectOf, text } from "../kit/reply-reading.ts";
import type { PdppResponse } from "../http.ts";
import { ProductAnswer } from "../product-answer.ts";

export interface PushedRequestInput {
  /** The authorization endpoint the product's metadata names; the consent entry when the kit declares no address of its own. */
  readonly authorizeUrl: string;
  readonly authorizationDetails: readonly unknown[];
  readonly clientId: string;
  readonly codeChallenge: string;
  readonly redirectUri: string;
  readonly run: KitRun;
  readonly state: string;
  /** Called with the product's answer to the push that stood (after any rate-limit wait), before the reference is read from it. */
  readonly onPushed?: (reply: PdppResponse) => void;
  /** Waits out a rate limit (tests pass a no-op). */
  readonly wait?: (milliseconds: number) => Promise<void>;
}

/** The source each pushed request named, by the product's own reference to it, so a later read of its review is for that source. */
const pushedSources = new Map<string, string>();
let lastPushedSource: string | undefined;
/** Orders the requests the suite sends, so a source named by a later request is not overruled by an earlier push. */
let requestOrder = 0;
let lastPushedOrder = 0;
export function nextRequestOrder(): number {
  requestOrder += 1;
  return requestOrder;
}
const PUSHED_SOURCES_LIMIT = 4096;

/**
 * The source (as the product knows it) the request behind this consent address, or request reference, named. A product
 * that answers the owner's start with a redirect to a session page no longer shows the reference in the address; the
 * review is then of the request the suite pushed last (the suite decides one review before it pushes the next).
 */
export function sourceOfPushedRequest(address: string, named?: { readonly source: string | undefined; readonly order: number }): string | undefined {
  const reference = URL.parse(address, "https://pushed.invalid/")?.searchParams.get("request_uri") ?? address;
  const exact = pushedSources.get(reference);
  if (exact !== undefined) return exact;
  // The review is of the latest request: a direct request that named a source after the last push is that request.
  if (named?.source !== undefined && named.order > lastPushedOrder) return named.source;
  return lastPushedSource;
}

/** Push the request and return the address the owner's browser starts at. */
export async function pushedStartUrl(input: PushedRequestInput): Promise<string> {
  const { run } = input;
  // `validateKit` has refused a kit without the route, or that sends it as the owner, or leaves out a value of the request.
  const push = run.parameters.routes?.pushedRequest;
  if (!push) {
    throw kitFault("routes", 'parameters declare no "pushedRequest" route, which the pushed-authorization-request flow needs.');
  }
  // A confidential client authenticates here as it does at the token endpoint (RFC 9126 section 2).
  const held = heldConfidentialClient(run);
  const values = {
    ...baseValues(run),
    clientId: input.clientId,
    ...(held?.clientId === input.clientId && { clientAuthentication: held.authenticate }),
    redirectUri: input.redirectUri,
    state: input.state,
    responseType: "code",
    codeChallenge: input.codeChallenge,
    codeChallengeMethod: "S256",
    authorizationDetails: input.authorizationDetails,
    authorizationDetailsJson: JSON.stringify(input.authorizationDetails),
  };
  // A product that limits pushes per minute says how long to wait; the suite waits (at most 65 s, three times) and sends the same request again.
  let pushed = await callRoute(push, values, routeContext(run));
  for (let attempt = 0; attempt < 3 && pushed.reply.status === 429; attempt += 1) {
    const seconds = Number(pushed.reply.headers.get("retry-after") ?? "5");
    await (input.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))))(Math.min(Math.max(Number.isFinite(seconds) ? seconds : 5, 1), 65) * 1000);
    pushed = await callRoute(push, values, routeContext(run));
  }
  input.onPushed?.(pushed.reply);
  // The reference is the product's own `request_uri` (RFC 9126), read from its reply by the suite, not a kit mapping.
  const reply = jsonObjectOf(pushed.reply, "pushedRequest");
  const requestUri = text(reply.request_uri);
  const expiresIn = reply.expires_in;
  if (requestUri === undefined || (expiresIn !== undefined && !(typeof expiresIn === "number" && expiresIn > 0))) {
    throw new ProductAnswer("pushedRequest", { status: pushed.reply.status, body: pushed.reply.json });
  }
  const named = input.authorizationDetails[0];
  const sourceName = typeof named === "object" && named !== null ? (named as { source?: { id?: unknown } }).source?.id : undefined;
  if (typeof sourceName === "string") {
    if (pushedSources.size >= PUSHED_SOURCES_LIMIT) {
      pushedSources.clear();
    }
    pushedSources.set(requestUri, sourceName);
    lastPushedSource = sourceName;
    lastPushedOrder = nextRequestOrder();
  }
  const entry = run.parameters.addresses?.consentEntry;
  if (entry === undefined) {
    const url = new URL(input.authorizeUrl);
    url.searchParams.set("client_id", input.clientId);
    url.searchParams.set("request_uri", requestUri);
    return url.href;
  }
  return declaredAddress(expandAddress(entry, { ...values, requestUri }, run.secrets), declaredOrigins(run), "consent entry address");
}
