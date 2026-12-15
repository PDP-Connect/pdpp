// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Selection requests for a product that takes the client's request by push (flow `pushed-authorization-request`): the
// suite, as the client, pushes the case's own details on the kit's `pushedRequest` route and reports the product's answer
// (`submitSelection`, `submitRetentionSelection`, and `selectionFixture.submit`).
//
// RFC 9126 section 2.2 lets the product check the request when it is pushed. A product may also accept the push and
// refuse the request only when the owner's page opens it. So an accepted push is opened on the consent page as the owner,
// and a refusal the product gives there (an error redirect to the client, or an OAuth error the page shows) is the
// answer the case reads. Otherwise the answer is the push reply itself. No owner decision is ever taken here.
//
// The fixture's `choose` (the owner's narrowing on the page) is not offered: the page tasks for it belong to the owner's
// page, and a case that needs it keeps its reason.

import { createHash, randomBytes } from "node:crypto";
import type { SelectionOutcome, SelectionRequest } from "../adapter.ts";
import { baseValues, declaredOrigins, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, declaredAddress, expandAddress, type RouteReply } from "../kit/route-template.ts";
import type { SelectionFixture, SelectionSubmission } from "../selection-fixture.ts";
import { sentRequestOf } from "../journey/api-approval.ts";
import { selectionDetail } from "../journey/selection-members.ts";
import type { PushedOwner } from "./flip-auth-pushed-approval.ts";

export interface PushedSelectionParts {
  readonly run: KitRun;
  readonly owner: () => Promise<PushedOwner>;
  readonly sourceId: () => Promise<string>;
  readonly selectionSource: () => Promise<{ readonly instanceId: string } | undefined>;
}

const outcomeOf = (sent: RouteReply): SelectionOutcome => {
  const errorCode = text(plainObject(sent.reply.json).error);
  return { status: sent.reply.status, body: sent.reply.json, request: sentRequestOf(sent), ...(errorCode !== undefined && { errorCode }) };
};

export function pushedSelectionMembers(parts: PushedSelectionParts) {
  const { run } = parts;
  const pushedRequest = run.parameters.routes?.pushedRequest;
  const entry = run.parameters.addresses?.consentEntry;
  if (run.parameters.authorizationEntry?.flow !== "pushed-authorization-request" || pushedRequest === undefined) return undefined;

  /** Push one request as the client; then, when the product took it, open it on the owner's page for any refusal there. */
  const send = async (details: readonly unknown[], clientId?: string): Promise<SelectionOutcome> => {
    const owner = await parts.owner();
    const client = owner.client();
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(12).toString("base64url");
    const values = {
      ...baseValues(run),
      clientId: clientId ?? client.id,
      redirectUri: client.redirectUri,
      state,
      responseType: "code",
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
      codeChallengeMethod: "S256",
      authorizationDetails: details,
      authorizationDetailsJson: JSON.stringify(details),
    };
    const sent = await callRoute(pushedRequest, values, routeContext(run));
    const pushed = outcomeOf(sent);
    const requestUri = sent.reply.status >= 200 && sent.reply.status < 300 ? text(plainObject(sent.reply.json).request_uri) : undefined;
    if (requestUri === undefined || entry === undefined) return pushed;
    const start = declaredAddress(expandAddress(entry, { ...values, requestUri }, run.secrets), declaredOrigins(run), "consent entry address");
    const opened = await owner.openReview(start);
    if (opened.outcome.kind === "returned") {
      const arrival = owner.lastArrival();
      const error = arrival?.get("error") ?? undefined;
      if (arrival?.get("state") === state && error !== undefined) {
        const description = arrival.get("error_description") ?? undefined;
        return { status: 302, body: { error, ...(description && { error_description: description }) }, errorCode: error };
      }
    }
    if (opened.outcome.kind === "stuck") {
      const refusal = await owner.shownRefusal();
      const errorCode = text(refusal?.error);
      if (refusal !== undefined && errorCode !== undefined) return { status: 400, body: refusal, errorCode };
    }
    return pushed;
  };

  return {
    submitSelection: async (wanted: SelectionRequest) => send([selectionDetail(wanted, await parts.sourceId())]),
    submitRetentionSelection: async (wanted: SelectionRequest, maxDuration: unknown) =>
      send([selectionDetail(wanted, await parts.sourceId(), { max_duration: maxDuration, on_expiry: "delete" })]),
    selectionFixture: async (): Promise<SelectionFixture | null> => {
      const seeded = await parts.selectionSource();
      if (seeded === undefined) return null;
      const submit: SelectionFixture["submit"] = async (details, options): Promise<SelectionSubmission | null> => {
        const outcome = await send(details, options?.clientId);
        return { outcome, ...(outcome.request && { sent: outcome.request }) };
      };
      return { clientId: (await parts.owner()).client().id, instanceId: seeded.instanceId, submit };
    },
  };
}
