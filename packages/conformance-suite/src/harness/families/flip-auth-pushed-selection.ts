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
import { requestUrlOnWire } from "../http.ts";
import { baseValues, declaredOrigins, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, declaredAddress, expandAddress, type RouteReply } from "../kit/route-template.ts";
import { ownerChoiceValues } from "../journey/api-approval-review.ts";
import { isUnplayable, type PageChoicePlan, planOwnerPageChoice } from "./owner-page-choice.ts";
import { eligibilityFromKit } from "./authorization-kit-members.ts";
import { publicEntryFromKit } from "../journey/public-entry.ts";
import { createRetrievalCanary } from "../seed/retrieval-canary.ts";
import { type OwnerSelection, SELECTION_FIXTURE, type SelectionFixture, type SelectionSubmission } from "../selection-fixture.ts";
import { caseChannelFromEnv } from "../case-channel-client.ts";
import { approvalLinkFromKit } from "../seed/approval-link.ts";
import { streamCompletionFromChannel } from "../seed/stream-completion.ts";
import { coreConditionsOf, ownerGrantsListing, retainedDisplayFromKit } from "../seed/consent-readback.ts";
import { productSourceId, sentRequestOf } from "../journey/api-approval.ts";
import { narrowingByKind, ownerReviewQuery } from "../journey/api-approval-review.ts";
import { routeCarries } from "../journey/api-approval-members.ts";
import { choiceOf, instanceBindingsOf, type SelectionSourceRead, selectionDetail } from "../journey/selection-members.ts";
import type { PushedOwner } from "./flip-auth-pushed-approval.ts";
import { identityClientMember } from "./authorization-kit-members.ts";
import { sessionOfPage } from "./flip-auth-pushed-approval.ts";
import { answerOfRoute, arrivalFromRoute, decideOnRoute, grantOfToken, pageCannotCarryChoice, pageOfferedNoDecision, readOpenReview, revisionWithChoice } from "./flip-auth-review-capture.ts";

export interface PushedSelectionParts {
  readonly run: KitRun;
  readonly owner: () => Promise<PushedOwner>;
  readonly sourceId: () => Promise<string>;
  readonly selectionSource: () => Promise<SelectionSourceRead | undefined>;
  /** The product's own introspection of a token (the kit's `introspect` route): the independent owner-to-client instance mapping of an issued grant. */
  readonly introspectToken?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
  /** The selection fixture's declaration revision hook, from the run's one record of the fixture source's revisions. */
  readonly revisionHooks?: () => Pick<SelectionFixture, "publishNextDeclaration"> | undefined;
}

const outcomeOf = (sent: RouteReply): SelectionOutcome => {
  const errorCode = text(plainObject(sent.reply.json).error);
  return { status: sent.reply.status, body: sent.reply.json, request: sentRequestOf(sent), ...(errorCode !== undefined && { errorCode }) };
};

/** What the owner's page did with the decision, in words: the kind of end, where it ended and why. */
export const describeDecision = (outcome: { readonly kind: string; readonly url?: string; readonly reason?: string }): string =>
  [outcome.kind, outcome.url === undefined ? undefined : `at ${outcome.url.split("?")[0]}`, outcome.reason].filter((part) => part !== undefined).join(" ").slice(0, 400);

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
  const pageTasks: ReadonlySet<string> = new Set((run.parameters.pages ?? []).map(({ task }) => task));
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
  /** The recipient terms the owner's retained record of one grant names (`grantConsent`'s `evidence.recipient_terms`), or none. */
  const retainedRecipientTerms = async (grantId: string | undefined, sourceAlias: string | undefined): Promise<{ readonly id: string; readonly version: string } | undefined> => {
    const route = run.parameters.routes?.grantConsent;
    if (route === undefined || grantId === undefined) return undefined;
    const { reply } = await callRoute(route, { ...baseValues(run), grantId, ...(sourceAlias !== undefined && { sourceAlias }) }, routeContext(run, await (await parts.owner()).ownerSession()));
    if (reply.status !== 200) return undefined;
    const terms = plainObject(plainObject(plainObject(reply.json).evidence).recipient_terms);
    const [id, version] = [text(terms.id), text(terms.version)];
    return id !== undefined && version !== undefined ? { id, version } : undefined;
  };

  /** The owner's approval with its narrowing, on the product's decision route (the route says it carries the narrowing). */
  const narrowOnRoute = async (
    review: { readonly sessionId: string | undefined; readonly revision: string | undefined; readonly sourceAlias?: string | undefined },
    streams: NonNullable<ReturnType<typeof choiceOf>["streams"]>
  ): Promise<Awaited<ReturnType<PushedOwner["decideOpenReview"]>> & { readonly routeReply: RouteReply["reply"] }> => {
    const route = run.parameters.routes?.reviewDecision;
    if (route === undefined) throw stop.control("owner-review.narrow", "A decision route that carries the owner's narrowing");
    const revision = await revisionWithChoice(run, await parts.owner(), review, ownerReviewQuery(streams));
    const reply = await callRoute(
      route,
      { ...baseValues(run), sessionId: review.sessionId, decision: "approve", reviewDigest: revision, ownerNarrowing: narrowingByKind(streams), ...(review.sourceAlias !== undefined && { sourceAlias: review.sourceAlias }) },
      routeContext(run, await (await parts.owner()).ownerSession())
    );
    const redirect = text(reply.returned.redirectUri);
    const ok = redirect !== undefined && reply.reply.status >= 200 && reply.reply.status < 300;
    return { outcome: { kind: "stuck", captures: [], url: "", finalOrigin: "", ran: [], reason: `The decision route answered HTTP ${reply.reply.status}` }, ...(ok && { arrival: new URL(redirect).searchParams }), routeReply: reply.reply } as unknown as Awaited<ReturnType<PushedOwner["decideOpenReview"]>> & { readonly routeReply: RouteReply["reply"] };
  };

  /** The client's callback as the browser arrived at it: its registered address with the query the product sent. */
  const redirectOf = (registeredUri: string, query: URLSearchParams) => ({ location: `${registeredUri}?${query.toString()}`, registeredUri });

  /**
   * The owner's grant listing as the product answered it now: the GET and the whole body, which the suite finds again among
   * the exchanges it recorded. Read before the client's request and after the outcome, it shows what the transaction issued.
   */
  const listing = () => ownerGrantsListing(run);

  const send = async (details: readonly unknown[], options?: Parameters<SelectionFixture["submit"]>[1], redirectUriOverride?: string, redeemWithoutProof = false): Promise<SelectionSubmission> => {
    const owner = await parts.owner();
    const issuedBefore = await listing();
    const client = owner.client();
    const verifier = randomBytes(32).toString("base64url");
    const state = randomBytes(12).toString("base64url");
    const values = {
      ...baseValues(run),
      clientId: options?.clientId ?? client.id,
      // A registered identity client asks with the address the product registered for it, not the suite's own listener.
      redirectUri: redirectUriOverride ?? run.parameters.identityClients?.find(({ clientId }) => clientId === options?.clientId)?.redirectUri ?? client.redirectUri,
      state,
      responseType: "code",
      codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
      codeChallengeMethod: "S256",
      authorizationDetails: details,
      authorizationDetailsJson: JSON.stringify(details),
      // Read by a route as {request.client_display?} (the template follows the dotted path into this member).
      ...(options?.clientDisplay && { request: { client_display: options.clientDisplay } }),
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
        return { ...submission, outcome: { status: 302, body: { error, ...(description && { error_description: description }) }, errorCode: error, redirect: redirectOf(values.redirectUri, arrival) } };
      }
    }
    if (opened.outcome.kind !== "returned") {
      const refusal = await owner.shownRefusal();
      const errorCode = text(refusal?.error);
      if (refusal !== undefined && errorCode !== undefined) {
        // The review the owner was refused offers the owner one action, declining it on the same session (the signed run did):
        // the client then sees the owner's decline, not the product's refusal of the review.
        const sessionId = opened.outcome.kind === "stuck" ? await sessionOfPage(run, owner, opened.outcome.url) : undefined;
        const declined = sessionId === undefined ? undefined : await decideOnRoute(run, owner, { sessionId, revision: undefined, sourceAlias: text(plainObject(plainObject(details[0]).source).id) }, "deny");
        const arrival = arrivalFromRoute(declined?.arrival, state);
        const declinedError = arrival?.get("error") ?? undefined;
        if (arrival !== undefined && declinedError !== undefined) {
          const description = arrival.get("error_description") ?? undefined;
          return { ...submission, outcome: { status: 302, body: { error: declinedError, ...(description && { error_description: description }) }, errorCode: declinedError, redirect: redirectOf(values.redirectUri, arrival) } };
        }
        return { ...submission, outcome: { status: 400, body: refusal, errorCode } };
      }
    }
    const outcome = opened.outcome;
    if (outcome.kind !== "awaiting-decision" || !outcome.ran.some(({ task }) => task === "show") || tokenExchange === undefined) return submission;
    // The labels the owner's page drew before any choice, when the kit names where they are (`stream.{stream}.necessity`).
    const namesNecessity = JSON.stringify(run.parameters.pages ?? []).includes(".necessity");
    const preChoice = namesNecessity ? (await readOpenReview(run, owner, outcome, text(plainObject(plainObject(details[0]).source).id))).streamChoices : undefined;
    return {
      ...submission,
      ...(preChoice && { streamChoices: preChoice }),
      choose: async (selection) => {
        // A choice that names what the push named narrows nothing: the case asks to read the review its own request opened.
        // A narrowing the product's own page tasks can play is played on the page with the approval; any other cannot be taken.
        let plan: PageChoicePlan | undefined;
        // A decision route that declares it carries the owner's narrowing takes the whole choice: no page task need play it.
        // Otherwise the page plays it, and what the page has no control for goes to the decision route with the same choice.
        let routed: ReturnType<typeof choiceOf> | undefined;
        let routeChoice: Readonly<Record<string, unknown>> | undefined;
        let narrowingQuery: string | undefined;
        if (selection?.proposedCondition !== undefined && routeCarries(run.parameters.routes?.reviewDecision, "ownerCondition")) {
          routeChoice = { ownerCondition: selection.proposedCondition };
        }
        if (selection !== undefined && !narrowsNothing(selection, details) && !(selection.proposedCondition !== undefined && routeChoice !== undefined && narrowsNothing({ streams: selection.streams }, details))) {
          const requested = details.flatMap((entry) => ((entry as { streams?: { name?: unknown }[] } | null)?.streams ?? []).flatMap(({ name }) => (typeof name === "string" ? [name] : [])));
          const wanted = choiceOf(selection, requested);
          if (wanted.streams) narrowingQuery = ownerReviewQuery(wanted.streams);
          if (routeCarries(run.parameters.routes?.reviewDecision, "ownerNarrowing")) {
            routed = wanted;
          } else {
            const planned = planOwnerPageChoice(wanted, pageTasks, (await parts.selectionSource())?.declaredFields ?? (() => undefined));
            if (planned === undefined || isUnplayable(planned)) return null;
            plan = planned;
            routeChoice = ownerChoiceValues(run, wanted);
          }
        }
        const named = plainObject(details[0]).source;
        const review = await readOpenReview(run, owner, outcome, text(plainObject(named).id), narrowingQuery);
        return {
          review: {
            shown: review.terms,
            ...(review.earlierSteps.length > 0 && { earlierSteps: review.earlierSteps }),
            ...(review.offersNoExplanation && { openDisclosureExplanation: null }),
            ...(review.artifact && { artifact: review.artifact }),
            // The terms the review revision binds are the ones the review route read under that digest.
            ...(review.artifact && review.revision !== undefined && review.revision !== "" && { revision: review.artifact }),
            approve: async () => {
              const narrowed = routed?.streams && review.sessionId !== undefined && review.revision !== undefined ? await narrowOnRoute(review, routed.streams) : undefined;
              if (narrowed !== undefined && narrowed.arrival === undefined) {
                // The product refused the owner's narrowing on its decision route (declining every stream is a refusal): that answer is the case's to judge.
                return { outcome: answerOfRoute(narrowed.routeReply) };
              }
              // A proposed condition the decision route carries is the owner's call on that route, not the page's.
              const conditioned =
                narrowed === undefined && routeChoice?.ownerCondition !== undefined
                  ? await decideOnRoute(run, owner, { sessionId: review.sessionId, revision: review.revision, sourceAlias: review.sourceAlias }, "approve", routeChoice)
                  : undefined;
              if (conditioned !== undefined && conditioned.arrival === undefined) {
                const refusalConditions = coreConditionsOf(conditioned.reply.reply.json);
                const refusedAfter = issuedBefore && (await listing());
                return {
                  outcome: answerOfRoute(conditioned.reply.reply),
                  ...(issuedBefore && refusedAfter && { issuanceReads: { before: issuedBefore, after: refusedAfter } }),
                  ...(refusalConditions && { refusalCoreConditions: refusalConditions }),
                };
              }
              const decided =
                narrowed ??
                (conditioned?.arrival !== undefined
                  ? { outcome: { kind: "stuck", captures: [], url: "", finalOrigin: "", ran: [], reason: "The decision route answered the owner's proposed condition" }, arrival: conditioned.arrival }
                  : await owner.decideOpenReview(plan?.decision ?? "approve", opened, plan?.choice));
              let callback = narrowed === undefined && conditioned === undefined ? decided.arrival : arrivalFromRoute(decided.arrival, state);
              let routedNote = "";
              const pageCannotCarry = plan !== undefined && routeChoice !== undefined && pageCannotCarryChoice(decided.outcome);
              if (callback === undefined && ((plan === undefined && pageOfferedNoDecision(decided.outcome)) || pageCannotCarry)) {
                // The page offered no way to approve, or no control for the owner's choice: the owner's call, with the choice, goes to
                // the product's decision route, whose answer is the product's.
                const viaRoute = await decideOnRoute(run, owner, { sessionId: review.sessionId, revision: review.revision, sourceAlias: review.sourceAlias }, plan?.decision === "deny" ? "deny" : "approve", pageCannotCarry || routeChoice?.ownerCondition !== undefined ? routeChoice : undefined);
                if (viaRoute !== undefined && viaRoute.arrival === undefined) {
                  return { outcome: answerOfRoute(viaRoute.reply.reply) };
                }
                callback = arrivalFromRoute(viaRoute?.arrival, state);
                routedNote = viaRoute === undefined ? "; the product's decision route was not available" : `; the product's decision route answered ${viaRoute.reply.reply.status}${callback === undefined ? " with no redirect" : ` with a redirect carrying ${[...callback.keys()].join(", ") || "no parameters"}`}`;
              }
              if (callback?.get("state") !== state) {
                throw stop.control("owner-review", `The product's response to this owner review, with the client's state (${describeDecision(decided.outcome)}${routedNote})`);
              }
              const error = callback.get("error");
              const code = callback.get("code");
              if (code === null || error !== null) {
                const refusedAfter = issuedBefore && (await listing());
                const refusalConditions = coreConditionsOf(Object.fromEntries(callback));
                return {
                  outcome: { status: 302, body: Object.fromEntries(callback), ...(error !== null && { errorCode: error }), redirect: redirectOf(values.redirectUri, callback) },
                  ...(issuedBefore && refusedAfter && { issuanceReads: { before: issuedBefore, after: refusedAfter } }),
                  ...(refusalConditions && { refusalCoreConditions: refusalConditions }),
                };
              }
              // AS-32: the same kind of code redeemed with the client's proof left out.
              const exchanged = await callRoute(tokenExchange, { ...values, code, codeVerifier: redeemWithoutProof ? "" : verifier }, routeContext(run));
              const outcome = outcomeOf(exchanged);
              const grant = grantOfToken(outcome.status, outcome.body);
              const refreshToken = text(plainObject(outcome.body).refresh_token);
              const retainedTerms = await retainedRecipientTerms(text(plainObject(outcome.body).grant_id), review.sourceAlias);
              const issuedAfter = issuedBefore && (await listing());
              const bindings = await instanceBindingsOf(parts.introspectToken, outcome.body, grant, values.clientId);
              const retainedDisplay = await retainedDisplayFromKit(run, text(plainObject(outcome.body).grant_id), review.sourceAlias, await owner.ownerSession());
              return {
                ...(retainedDisplay && { retainedDisplay }),
                outcome,
                ...(bindings.length > 0 && { instanceBindings: bindings }),
                ...(issuedBefore && issuedAfter && { issuanceReads: { before: issuedBefore, after: issuedAfter } }),
                ...(retainedTerms && { retainedRecipientTerms: retainedTerms }),
                ...(grant && { issuance: [{ phase: "approved" as const, grant }] }),
                ...(refreshToken !== undefined && { refresh: () => refreshGrant(values.clientId, refreshToken) }),
              };
            },
          },
        };
      },
    };
  };

  /**
   * AS-32: the ordinary authorization's callback and its exchange with the client's proof, and a second fresh code redeemed
   * without that proof. The client is public (parameters.clients `client`), so its proof is the PKCE code verifier.
   */
  const resultDelivery: NonNullable<SelectionFixture["resultDelivery"]> = async () => {
    const seeded = await parts.selectionSource();
    if (seeded === undefined || tokenExchange === undefined) return null;
    const owner = await parts.owner();
    const detail = selectionDetail({ streams: [{ name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.floor] }] }, productSourceId(run, await parts.sourceId()));
    const decided = async (without: boolean) => {
      const submission = await send([detail], undefined, undefined, without);
      const chosen = await submission.choose?.();
      if (!(chosen && "review" in chosen)) return undefined;
      const approved = await chosen.review.approve();
      return approved === null ? undefined : { outcome: approved.outcome, callback: Object.fromEntries(owner.lastArrival() ?? []) as Record<string, string> };
    };
    const withProof = await decided(false);
    const withoutProof = await decided(true);
    if (withProof === undefined || withoutProof === undefined) return null;
    return {
      callback: withProof.callback,
      kind: "public",
      // The suite itself sent the verifier on the proof exchange and none on the other (send's redeemWithoutProof).
      proofsPresent: ["code_verifier"],
      withoutProof: withoutProof.outcome,
      withProof: withProof.outcome,
    };
  };

  /** A reserved host that no client registers: never a redirect destination. */
  const UNREGISTERED_CALLBACK = "https://unregistered.conformance.invalid/callback";
  /**
   * The same ordinary request pushed with the registered callback, taken to the owner's approval, and with an unregistered one.
   * The registered flow's responses are the push answer and the callback the owner's browser was sent to (what the suite's own
   * listener received); the unregistered request's are the product's answer to it, a refusal it decoded or none.
   */
  const redirectValidation: NonNullable<SelectionFixture["redirectValidation"]> = async () => {
    const seeded = await parts.selectionSource();
    if (seeded === undefined) return null;
    const owner = await parts.owner();
    const detail = selectionDetail({ streams: [{ name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.floor] }] }, productSourceId(run, await parts.sourceId()));
    const answer = (outcome: SelectionOutcome) => ({ status: outcome.status, ...(outcome.errorCode !== undefined && { decodedDecision: true as const }) });
    const registered = await send([detail]);
    const chosen = await registered.choose?.();
    if (chosen && "review" in chosen) await chosen.review.approve();
    const arrival = owner.lastArrival();
    const callback = arrival === undefined ? undefined : `${owner.client().redirectUri}?${arrival.toString()}`;
    if (callback === undefined) return null;
    const unregistered = await send([detail], undefined, UNREGISTERED_CALLBACK);
    return [
      {
        entry: "pushed-request",
        registered: { redirectUri: owner.client().redirectUri, responses: [answer(registered.outcome), { status: 302, location: callback, decodedDecision: true }] },
        unregistered: { redirectUri: UNREGISTERED_CALLBACK, responses: [answer(unregistered.outcome)] },
      },
    ];
  };

  /**
   * The AS-52 retrieval measurement, when the kit declares where the product answers whether it accepted a source: the
   * suite's own listener stands as the named authority, and the product's answer on `sourceAcceptance` is the trust record.
   */
  const acceptance = run.parameters.routes?.sourceAcceptance;
  const canary = acceptance && createRetrievalCanary(async (named) => (await callRoute(acceptance, { ...baseValues(run), source: named, sourceAlias: named }, routeContext(run))).reply.status !== 404);

  /**
   * The signed-out entry the client sees with the owner's connection present and removed (AS-52, public capability
   * decision). The suite removes and restores the connection through the kit's owner routes (`eligibilityFromKit`), and reads
   * the instances the owner may read from the kit's `instanceList` route.
   */
  const instanceList = run.parameters.routes?.instanceList;
  const publicEntry = async (): Promise<SelectionFixture["publicEntry"]> => {
    const owner = await parts.owner();
    const eligibility = instanceList && entry !== undefined ? eligibilityFromKit({ run, session: await owner.ownerSession() }) : undefined;
    if (eligibility === undefined || instanceList === undefined) return undefined;
    const client = owner.client();
    // Eligibility disconnects the selection source's connection, so the instances read and the detail built
    // must name that source, not the cast source parts.sourceId() gives.
    const named = productSourceId(run, SELECTION_FIXTURE.source);
    const detail = selectionDetail({ streams: [{ name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.floor] }] }, named);
    return publicEntryFromKit({
      eligibleInstances: async () => {
        const listed = await callRoute(instanceList, { ...baseValues(run), source: SELECTION_FIXTURE.source, sourceAlias: named }, routeContext(run, await owner.ownerSession()));
        const ids = listed.returned.instanceIds;
        return (Array.isArray(ids) ? ids : ids === undefined ? [] : [ids]).flatMap((id) => (typeof id === "string" ? [id] : []));
      },
      request: { authorizationDetails: [detail], authorizeUrl: "about:blank", clientId: client.id, redirectUri: client.redirectUri },
      run,
      setEligible: (eligible) => eligibility.controls.setEligibility(eligible ? "eligible" : "no-instance"),
    });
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
      const entryOfOwner = await publicEntry();
      const completion = await streamCompletionFromChannel(caseChannelFromEnv(), { source: productSourceId(run, await parts.sourceId()), instance: seeded.instanceId });
      const approvalLink = approvalLinkFromKit(run, undefined, productSourceId(run, await parts.sourceId()));
      return { redirectValidation, resultDelivery, ...completion, ...(approvalLink && { approvalLink }), ...(entryOfOwner && { publicEntry: entryOfOwner }), ...(canary && { declarationActivity: canary.activity, unacceptedSource: canary.source }), clientId: main.id, ...(identityClient && { identityClient }), instanceId: seeded.instanceId, submit, ...(seeded.countRecords && { countRecords: seeded.countRecords }), ...(parts.revisionHooks?.()), ...(await seeded.declarationFacts?.()), ...(run.parameters.declarationAcceptance && { declarationAcceptance: run.parameters.declarationAcceptance }), ...(run.parameters.disclosureTemplate && { disclosureTemplate: run.parameters.disclosureTemplate }), ...(run.parameters.clientOffersDeletion && { clientOffersDeletion: run.parameters.clientOffersDeletion.offers }) };
    },
  };
}
