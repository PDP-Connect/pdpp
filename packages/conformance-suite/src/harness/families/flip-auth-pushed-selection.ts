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
// answer the case reads. Otherwise the answer is the push reply itself. Fixture submissions can continue the open
// review through an ordinary approval. A submission by itself never takes a decision.

import { createHash, randomBytes } from "node:crypto";
import type { SelectionOutcome, SelectionRequest } from "../adapter.ts";
import { stop } from "../case-stop.ts";
import { baseValues, declaredOrigins, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, declaredAddress, expandAddress, type RouteReply } from "../kit/route-template.ts";
import type { OwnerSelection, SelectionFixture, SelectionSubmission } from "../selection-fixture.ts";
import { productSourceId, sentRequestOf } from "../journey/api-approval.ts";
import { type SelectionSourceRead, selectionDetail } from "../journey/selection-members.ts";
import type { PushedOwner } from "./flip-auth-pushed-approval.ts";
import { identityClientMember } from "./authorization-kit-members.ts";
import { decideOnRoute, grantOfToken, pageOfferedNoDecision, readOpenReview } from "./flip-auth-review-capture.ts";

export interface PushedSelectionParts {
  readonly run: KitRun;
  readonly owner: () => Promise<PushedOwner>;
  readonly sourceId: () => Promise<string>;
  readonly selectionSource: () => Promise<SelectionSourceRead | undefined>;
  /** The selection fixture's declaration revision hook, from the run's one record of the fixture source's revisions. */
  readonly revisionHooks?: () => Pick<SelectionFixture, "publishNextDeclaration"> | undefined;
}

const outcomeOf = (sent: RouteReply): SelectionOutcome => {
  const errorCode = text(plainObject(sent.reply.json).error);
  return { status: sent.reply.status, body: sent.reply.json, request: sentRequestOf(sent), ...(errorCode !== undefined && { errorCode }) };
};

/**
 * Whether an owner choice leaves the review as the push presented it: it names every stream the pushed details named, no other,
 * each with the field list the push gave (or none), and adds no window or proposal. The pushed product shows the pushed request
 * to the owner and offers no narrowing, so such a choice is the same as no choice; any other choice cannot be taken.
 */
export function narrowsNothing(selection: OwnerSelection, details: readonly unknown[]): boolean {
  if (selection.proposedCondition !== undefined || selection.proposedRetention !== undefined) return false;
  const pushed = details.flatMap((entry) => {
    const rows = (entry as { streams?: unknown } | null)?.streams;
    return Array.isArray(rows) ? rows : [];
  });
  const named = pushed.flatMap((row) => {
    const { name, fields } = (row ?? {}) as { name?: unknown; fields?: unknown };
    return typeof name === "string" ? [{ name, fields: Array.isArray(fields) ? fields.filter((f): f is string => typeof f === "string") : undefined }] : [];
  });
  if (named.length !== selection.streams.length) return false;
  const kept = new Map(selection.streams.map((stream) => [stream.name, stream]));
  return named.every(({ name, fields }) => {
    const stream = kept.get(name);
    if (stream === undefined || stream.timeRange !== undefined) return false;
    return stream.fields === undefined || fields === undefined || (stream.fields.length === fields.length && stream.fields.every((f, i) => f === fields[i]));
  });
}

export function pushedSelectionMembers(parts: PushedSelectionParts) {
  const { run } = parts;
  const pushedRequest = run.parameters.routes?.pushedRequest;
  const tokenExchange = run.parameters.routes?.tokenExchange;
  const entry = run.parameters.addresses?.consentEntry;
  if (run.parameters.authorizationEntry?.flow !== "pushed-authorization-request" || pushedRequest === undefined) return undefined;

  /** RFC 6749 section 6: the client's refresh request, sent to the token address the kit names, as the actor it names. */
  const refreshGrant = async (clientId: string, refreshToken: string): Promise<SelectionOutcome | null> => {
    if (tokenExchange === undefined) return null;
    const refresh = {
      as: tokenExchange.as,
      method: "POST" as const,
      url: tokenExchange.url,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "grant_type=refresh_token&refresh_token={refreshToken}&client_id={clientId}",
    };
    const sent = await callRoute(refresh, { ...baseValues(run), clientId: encodeURIComponent(clientId), refreshToken: encodeURIComponent(refreshToken) }, routeContext(run));
    return outcomeOf(sent);
  };

  /** Push one request as the client; then, when the product took it, open it on the owner's page for any refusal there. */
  const send = async (details: readonly unknown[], options?: Parameters<SelectionFixture["submit"]>[1]): Promise<SelectionSubmission> => {
    const owner = await parts.owner();
    const client = owner.client();
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(12).toString("base64url");
    const values = {
      ...baseValues(run),
      clientId: options?.clientId ?? client.id,
      redirectUri: client.redirectUri,
      state,
      responseType: "code",
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
      codeChallengeMethod: "S256",
      authorizationDetails: details,
      authorizationDetailsJson: JSON.stringify(details),
      ...(options?.clientDisplay && { "request.client_display": options.clientDisplay }),
    };
    const sent = await callRoute(pushedRequest, values, routeContext(run));
    const pushed = outcomeOf(sent);
    const requestUri = sent.reply.status >= 200 && sent.reply.status < 300 ? text(plainObject(sent.reply.json).request_uri) : undefined;
    const submission = { outcome: pushed, ...(pushed.request && { sent: pushed.request }) };
    if (requestUri === undefined || entry === undefined) return submission;
    const start = declaredAddress(expandAddress(entry, { ...values, requestUri }, run.secrets), declaredOrigins(run), "consent entry address");
    const opened = await owner.openReview(start);
    if (opened.outcome.kind === "returned") {
      const arrival = owner.lastArrival();
      const error = arrival?.get("error") ?? undefined;
      if (arrival?.get("state") === state && error !== undefined) {
        const description = arrival.get("error_description") ?? undefined;
        return { ...submission, outcome: { status: 302, body: { error, ...(description && { error_description: description }) }, errorCode: error } };
      }
    }
    if (opened.outcome.kind !== "returned") {
      const refusal = await owner.shownRefusal();
      const errorCode = text(refusal?.error);
      if (refusal !== undefined && errorCode !== undefined) return { ...submission, outcome: { status: 400, body: refusal, errorCode } };
    }
    const outcome = opened.outcome;
    if (outcome.kind !== "awaiting-decision" || !outcome.ran.some(({ task }) => task === "show") || tokenExchange === undefined) return submission;
    return {
      ...submission,
      choose: async (selection) => {
        // A choice that names what the push named narrows nothing: the case asks to read the review its own request opened.
        if (selection !== undefined && !narrowsNothing(selection, details)) return null;
        const named = plainObject(details[0]).source;
        const review = await readOpenReview(run, owner, outcome, text(plainObject(named).id));
        return {
          review: {
            shown: review.terms,
            ...(review.artifact && { artifact: review.artifact }),
            approve: async () => {
              const decided = await owner.decideOpenReview("approve", opened);
              let callback = decided.arrival;
              if (callback === undefined && pageOfferedNoDecision(decided.outcome)) {
                // The page offered no way to approve: the owner's call goes to the product's decision route, whose answer is the product's.
                const routed = await decideOnRoute(run, owner, { sessionId: review.sessionId, revision: review.revision, sourceAlias: review.sourceAlias }, "approve");
                if (routed !== undefined && routed.arrival === undefined) {
                  const body = plainObject(routed.reply.reply.json);
                  const errorCode = text(body.error);
                  return { outcome: { status: routed.reply.reply.status, body, ...(errorCode !== undefined && { errorCode }) } };
                }
                callback = routed?.arrival;
              }
              if (callback?.get("state") !== state) {
                throw stop.control("owner-review", "The product's response to this owner review, with the client's state");
              }
              const error = callback.get("error");
              const code = callback.get("code");
              if (code === null || error !== null) {
                return { outcome: { status: 302, body: Object.fromEntries(callback), ...(error !== null && { errorCode: error }) } };
              }
              const exchanged = await callRoute(tokenExchange, { ...values, code, codeVerifier: verifier }, routeContext(run));
              const outcome = outcomeOf(exchanged);
              const grant = grantOfToken(outcome.status, outcome.body);
              const refreshToken = text(plainObject(outcome.body).refresh_token);
              return {
                outcome,
                ...(grant && { issuance: [{ phase: "approved" as const, grant }] }),
                ...(refreshToken !== undefined && { refresh: () => refreshGrant(values.clientId, refreshToken) }),
              };
            },
          },
        };
      },
    };
  };

  return {
    submitSelection: async (wanted: SelectionRequest) => (await send([selectionDetail(wanted, productSourceId(parts.run, await parts.sourceId()))])).outcome,
    submitRetentionSelection: async (wanted: SelectionRequest, maxDuration: unknown) =>
      (await send([selectionDetail(wanted, productSourceId(parts.run, await parts.sourceId()), { max_duration: maxDuration, on_expiry: "delete" })])).outcome,
    selectionFixture: async (): Promise<SelectionFixture | null> => {
      const seeded = await parts.selectionSource();
      if (seeded === undefined) return null;
      const submit: SelectionFixture["submit"] = async (details, options): Promise<SelectionSubmission | null> => {
        return send(details, options);
      };
      const main = (await parts.owner()).client();
      // The requester identity states the kit registered clients for: the same members `controls.identityClient` answers from.
      const identityClient = run.parameters.identityClients !== undefined ? identityClientMember(run.parameters.identityClients, main) : undefined;
      return { clientId: main.id, ...(identityClient && { identityClient }), instanceId: seeded.instanceId, submit, ...(seeded.countRecords && { countRecords: seeded.countRecords }), ...(parts.revisionHooks?.()), ...(await seeded.declarationFacts?.()), ...(run.parameters.declarationAcceptance && { declarationAcceptance: run.parameters.declarationAcceptance }), ...(run.parameters.disclosureTemplate && { disclosureTemplate: run.parameters.disclosureTemplate }) };
    },
  };
}
