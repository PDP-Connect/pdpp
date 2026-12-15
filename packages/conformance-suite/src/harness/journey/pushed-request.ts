// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The start of a grant for a product that takes the client's request by push (RFC 9126), not in the browser's address:
// the suite, as the client, sends the request to the product's own route and gets a request reference back. The owner
// is then sent to the product's consent entry with that reference and decides on the product's own pages, exactly as in
// the plain code flow. The suite never decides for the owner here; this only builds the address the owner's browser opens.

import { baseValues, declaredOrigins, type KitRun, routeContext } from "../kit/kit-config.ts";
import { callRoute, declaredAddress, expandAddress, kitFault } from "../kit/route-template.ts";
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
}

/** Push the request and return the address the owner's browser starts at. */
export async function pushedStartUrl(input: PushedRequestInput): Promise<string> {
  const { run } = input;
  const push = run.parameters.routes?.pushedRequest;
  if (!push) {
    throw kitFault("routes", 'parameters declare no "pushedRequest" route, which the pushed-authorization-request flow needs.');
  }
  const values = {
    ...baseValues(run),
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    state: input.state,
    codeChallenge: input.codeChallenge,
    codeChallengeMethod: "S256",
    authorizationDetails: input.authorizationDetails,
    authorizationDetailsJson: JSON.stringify(input.authorizationDetails),
  };
  const pushed = await callRoute(push, values, routeContext(run));
  const requestUri = typeof pushed.returned.requestUri === "string" && pushed.returned.requestUri !== "" ? pushed.returned.requestUri : undefined;
  if (pushed.reply.status < 200 || pushed.reply.status >= 300 || requestUri === undefined) {
    // The product refused the pushed request: its answer, which the suite judges.
    throw new ProductAnswer("pushedRequest", { status: pushed.reply.status, body: pushed.reply.json });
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
