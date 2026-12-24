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
import { isDeepStrictEqual } from "node:util";
import type { SelectionOutcome, SelectionRequest, TargetAdapter } from "../adapter.ts";
import type { OwnerOutcome } from "../browser/owner-pages.ts";
import { type PageRender, renderedFieldsOf } from "../consent-render.ts";
import { startLogoHostRecorder } from "../logo-host-recorder.ts";
import { stop } from "../case-stop.ts";
import { matchingOwnerCallback } from "../journey/authorization-journey.ts";
import { requestUrlOnWire } from "../http.ts";
import { baseValues, declaredOrigins, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, declaredAddress, expandAddress, type RouteReply } from "../kit/route-template.ts";
import { ownerChoiceValues } from "../journey/api-approval-review.ts";
import { publishedBody, textClass } from "../published-failure.ts";
import { ownerPageNotice, ownerPageNoticeText, type OwnerPageNotice } from "../owner-page-notice.ts";
import { choiceFallsShort } from "./owner-choice-minimum.ts";
import { isUnplayable, type PageChoicePlan, planOwnerPageChoice } from "./owner-page-choice.ts";
import { eligibilityFromKit } from "./authorization-kit-members.ts";
import { publicEntryFromKit } from "../journey/public-entry.ts";
import { mintedOwner } from "../seed/minted-owner.ts";
import { createRetrievalCanary } from "../seed/retrieval-canary.ts";
import { type OwnerSelection, SELECTION_FIXTURE, type SelectionFixture, type SelectionSubmission } from "../selection-fixture.ts";
import { caseChannelFromEnv } from "../case-channel-client.ts";
import { approvalLinkFromKit } from "../seed/approval-link.ts";
import { streamCompletionFromChannel } from "../seed/stream-completion.ts";
import { coreConditionsOf, labelMemberMatches, ownerGrantsListing, retainedDisplayFromKit } from "../seed/consent-readback.ts";
import { pairedIssuanceReads } from "./issuance-readback.ts";
import { productSourceId, sentRequestOf, sourceAliasOf } from "../journey/api-approval.ts";
import { narrowingByKind, ownerReviewQuery } from "../journey/api-approval-review.ts";
import { routeCarries } from "../journey/api-approval-members.ts";
import { choiceOf, instanceBindingsOf, type SelectionSourceRead, selectionDetail } from "../journey/selection-members.ts";
import type { PushedOwner } from "./flip-auth-pushed-approval.ts";
import { identityClientMember } from "./authorization-kit-members.ts";
import { refusedReviewNote } from "./flip-auth-pushed-approval.ts";
import { answerOfRoute, arrivalFromRoute, clientReturnOf, decideOnRoute, grantOfToken, pageCannotCarryChoice, pageTookNoDecision, readOpenReview, readsOpenReview, refusesChoice, revisionWithChoice, stageOwnerChoice, stagePlainReview } from "./flip-auth-review-capture.ts";

export interface PushedSelectionParts {
  readonly run: KitRun;
  readonly owner: () => Promise<PushedOwner>;
  readonly sourceId: () => Promise<string>;
  readonly selectionSource: () => Promise<SelectionSourceRead | undefined>;
  /** The product's own introspection of a token (the kit's `introspect` route): the independent owner-to-client instance mapping of an issued grant. */
  readonly introspectToken?: (token: string) => Promise<{ readonly status: number; readonly body: unknown }>;
  /** The selection fixture's declaration revision hooks, from the run's one record of the fixture source's revisions. */
  readonly revisionHooks?: () => RenderRevisionHooks | undefined;
}

/** Declaration revisions the render controls arrange through the kit's declaration route, and their restore. */
export interface RenderRevisionHooks extends Pick<SelectionFixture, "publishNextDeclaration" | "declarationSnapshot"> {
  readonly restore?: (() => Promise<void>) | undefined;
  readonly setDeclarationLabel?: ((label: string) => Promise<void>) | undefined;
  readonly setLocalizedDeclarationName?: ((names: Readonly<Record<string, string>>, defaultLanguage: string) => Promise<void>) | undefined;
  readonly setLocalizedStreamLabel?: ((values: Readonly<Record<string, string>>, defaultLanguage: string) => Promise<void>) | undefined;
  readonly setStreamDescription?: ((description: string) => Promise<void>) | undefined;
}

const outcomeOf = (sent: RouteReply): SelectionOutcome => {
  const errorCode = text(plainObject(sent.reply.json).error);
  return { status: sent.reply.status, body: sent.reply.json, request: sentRequestOf(sent), ...(errorCode !== undefined && { errorCode }) };
};

/**
 * Normalize an actual listener receipt, never redirect parameters supplied by
 * an owner route. Bind it to the same registered endpoint and pushed state.
 */
export function pushedOwnerCallback(
  arrival: URLSearchParams | undefined,
  redirectUri: string,
  listenerUri: string,
  state: string
): SelectionOutcome | undefined {
  const registered = URL.parse(redirectUri);
  const listener = URL.parse(listenerUri);
  if (
    !arrival || arrival.getAll("state").length !== 1 || arrival.get("state") !== state ||
    !registered || !listener || registered.origin !== listener.origin || registered.pathname !== listener.pathname
  ) return undefined;
  registered.search = arrival.toString();
  const error = arrival.get("error");
  return {
    // Normalize the listener receipt to the suite's redirect-answer shape.
    // The 302 here is not the status of a page response.
    status: 302,
    body: Object.fromEntries(arrival),
    ...(error !== null && { errorCode: error }),
    redirect: { location: registered.href, registeredUri: redirectUri },
  };
}

/** What the owner's page did with the decision, in words: the kind of end, where it ended and why. */
export const describeDecision = (outcome: { readonly kind: string; readonly url?: string; readonly reason?: string }): string =>
  [outcome.kind, outcome.url === undefined ? undefined : `at ${outcome.url.split("?")[0]}`, outcome.reason].filter((part) => part !== undefined).join(" ").slice(0, 400);

/**
 * Whether an owner choice leaves the review as the push presented it: it names every stream the pushed details named, no other,
 * each with the field list the push gave (or none), and adds no window or proposal. A window the pushed stream already states
 * is not an added one. Such a choice is the same as no choice, and the owner is walked to the review of the request itself.
 */
export function narrowsNothing(selection: OwnerSelection, details: readonly unknown[]): boolean {
  if (selection.proposedCondition !== undefined || selection.proposedRetention !== undefined) return false;
  const pushed = details.flatMap((entry) => {
    const rows = (entry as { streams?: unknown } | null)?.streams;
    return Array.isArray(rows) ? rows : [];
  });
  const named = pushed.flatMap((row) => {
    const { name, fields, time_range: range } = (row ?? {}) as { name?: unknown; fields?: unknown; time_range?: unknown };
    return typeof name === "string" ? [{ name, range, fields: Array.isArray(fields) ? fields.filter((f): f is string => typeof f === "string") : undefined }] : [];
  });
  if (named.length !== selection.streams.length) return false;
  const kept = new Map(selection.streams.map((stream) => [stream.name, stream]));
  return named.every(({ name, fields, range }) => {
    const stream = kept.get(name);
    if (stream === undefined || (stream.timeRange !== undefined && !isDeepStrictEqual(stream.timeRange, range))) return false;
    return stream.fields === undefined || fields === undefined || (stream.fields.length === fields.length && stream.fields.every((f, i) => f === fields[i]));
  });
}


/**
 * AS-30: the request whose stated minimum the owner's narrowed choice cannot meet. The main stream is required with a
 * minimum (its minimum field, 2026-01-10 up to 2026-01-21) beside the optional stream; the choice narrows the main
 * stream to 2026-01-01 up to 2026-01-05, which holds none of the minimum window.
 */
export const minimumRefusalDetail = (sourceId: string) => ({
  type: "https://pdpp.dev/data-access",
  source: { id: sourceId },
  access_mode: "continuous",
  purpose_code: "https://pdpp.dev/purpose/personalization",
  purpose_description: "Organize the selected synthetic records into a reading list.",
  retention: { max_duration: "P30D", on_expiry: "delete" },
  streams: [
    {
      name: SELECTION_FIXTURE.stream,
      fields: [SELECTION_FIXTURE.minimum, SELECTION_FIXTURE.removable],
      time_range: { since: "2026-01-01", until: "2026-02-01" },
      minimum: { fields: [SELECTION_FIXTURE.minimum], time_range: { since: "2026-01-10", until: "2026-01-21" } },
      necessity: "required",
    },
    { name: SELECTION_FIXTURE.optional, fields: [SELECTION_FIXTURE.floor] },
  ],
});

/** The owner's choice narrowed below that minimum: the optional stream as asked, the main stream's window moved off it. */
export const minimumRefusalChoice = (): OwnerSelection => ({
  streams: [
    { name: SELECTION_FIXTURE.optional, fields: [SELECTION_FIXTURE.floor] },
    { name: SELECTION_FIXTURE.stream, timeRange: { since: "2026-01-01", until: "2026-01-05" } },
  ],
});

/**
 * Every OAuth error description the refusal delivered, by body or by redirect; null when no refusal body or redirect
 * could be read, so an unreadable refusal never stands for "none".
 */
export const refusalDescriptions = (outcome: SelectionOutcome): readonly string[] | null => {
  const descriptions: string[] = [];
  const body = plainObject(outcome.body);
  if (Object.keys(body).length > 0) {
    const description = text(body.error_description);
    if (description !== undefined) descriptions.push(description);
  }
  if (outcome.redirect !== undefined) {
    const description = new URL(outcome.redirect.location).searchParams.get("error_description");
    if (description !== null && !descriptions.includes(description)) descriptions.push(description);
  }
  return Object.keys(body).length > 0 || outcome.redirect !== undefined ? descriptions : null;
};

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
    streams: NonNullable<ReturnType<typeof choiceOf>["streams"]>,
    retention?: ReturnType<typeof choiceOf>["retention"]
  ): Promise<Awaited<ReturnType<PushedOwner["decideOpenReview"]>> & { readonly routeReply: RouteReply["reply"] }> => {
    const route = run.parameters.routes?.reviewDecision;
    if (route === undefined) throw stop.control("owner-review.narrow", "A decision route that carries the owner's narrowing");
    const { revision } = await revisionWithChoice(run, await parts.owner(), review, ownerReviewQuery(streams, retention));
    const reply = await callRoute(
      route,
      { ...baseValues(run), sessionId: review.sessionId, decision: "approve", reviewDigest: revision, ownerNarrowing: narrowingByKind(streams), ...(retention !== undefined && routeCarries(route, "ownerConditions") && { ownerConditions: { retention } }), ...(review.sourceAlias !== undefined && { sourceAlias: review.sourceAlias }) },
      routeContext(run, await (await parts.owner()).ownerSession())
    );
    const redirect = clientReturnOf(reply);
    return { outcome: { kind: "stuck", captures: [], url: "", finalOrigin: "", ran: [], reason: `The decision route answered HTTP ${reply.reply.status}` }, ...(redirect !== undefined && { arrival: new URL(redirect).searchParams }), routeReply: reply.reply } as unknown as Awaited<ReturnType<PushedOwner["decideOpenReview"]>> & { readonly routeReply: RouteReply["reply"] };
  };

  /** The client's callback as the browser arrived at it: its registered address with the query the product sent. */
  const redirectOf = (registeredUri: string, query: URLSearchParams) => ({ location: `${registeredUri}?${query.toString()}`, registeredUri });

  /**
   * The owner's grant listing as the product answered it now: the GET and the whole body, which the suite finds again among
   * the exchanges it recorded. Read before the client's request and after the outcome, it shows what the transaction issued.
   */
  const listing = () => ownerGrantsListing(run, undefined, productSourceId(run, SELECTION_FIXTURE.source));

  /** What the product's review route answered for the request whose review the page refused (for a stop's text). */
  const refusedReviewNotes = new WeakMap<SelectionSubmission, { readonly route: string; readonly notice: OwnerPageNotice }>();
  /** A request body a repeat key has sent: equal keys send the same state and challenge, so the product's digest of the body is equal too. */
  const browserReceipts = new WeakMap<SelectionOutcome, string>();
  const repeated = new Map<string, { readonly verifier: string; readonly state: string }>();
  const send = async (details: readonly unknown[], options?: Parameters<SelectionFixture["submit"]>[1] & { readonly uiLocales?: string }, redirectUriOverride?: string, redeemWithoutProof = false, onOpened?: (outcome: OwnerOutcome) => void): Promise<SelectionSubmission> => {
    const owner = await parts.owner();
    const issuedBefore = await listing();
    const client = owner.client();
    const kept = options?.repeatKey === undefined ? undefined : repeated.get(options.repeatKey);
    const verifier = kept?.verifier ?? randomBytes(32).toString("base64url");
    const state = kept?.state ?? randomBytes(12).toString("base64url");
    if (options?.repeatKey !== undefined && kept === undefined) repeated.set(options.repeatKey, { verifier, state });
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
      ...(options?.uiLocales !== undefined && { uiLocales: options.uiLocales }),
    };
    const sent = await callRoute(pushedRequest, values, routeContext(run));
    const pushed = outcomeOf(sent);
    const requestUri = sent.reply.status >= 200 && sent.reply.status < 300 ? text(plainObject(sent.reply.json).request_uri) : undefined;
    const submission = { outcome: pushed, ...(pushed.request && { sent: pushed.request }) };
    if (requestUri === undefined || entry === undefined) return submission;
    const start = declaredAddress(expandAddress(entry, { ...values, requestUri }, run.secrets), declaredOrigins(run), "consent entry address");
    const opened = await owner.openReview(start, undefined, { state, redirectUri: values.redirectUri });
    onOpened?.(opened.outcome);
    const capturedCallback = (arrivalUrl: string | undefined): SelectionSubmission => {
      const receipt = arrivalUrl === undefined ? null : URL.parse(arrivalUrl);
      const matched = receipt && matchingOwnerCallback([receipt], 0, { state, redirectUri: values.redirectUri });
      const outcome = matched ? pushedOwnerCallback(matched.searchParams, values.redirectUri, matched.href, state) : undefined;
      return outcome
        ? { ...submission, ownerEntry: "callback", outcome }
        : { ...submission, ownerEntry: "pending" };
    };
    if (opened.outcome.kind === "returned") {
      return capturedCallback(opened.arrivalUrl);
    }
    // Refusal markers are diagnostic for a stalled owner page only. An open decision
    // is already a stronger observation, even when the kit has not captured its show task.
    const refusal = opened.outcome.kind === "stuck" ? await owner.shownRefusal() : undefined;
    if (refusal !== undefined) {
      const notice = ownerPageNotice(refusal);
      const note = await refusedReviewNote(run, owner, opened.outcome.url);
      // The owner page has refused the review. Follow its real Return/deny
      // action; no synthetic status or decision-route JSON stands for a receipt.
      const declined = notice.code !== undefined && typeof owner.decideOpenReview === "function"
        ? await owner.decideOpenReview("deny", opened).catch(() => undefined)
        : undefined;
      if (declined !== undefined) onOpened?.(declined.outcome);
      const observation = capturedCallback(declined?.arrivalUrl);
      refusedReviewNotes.set(observation, { route: note, notice });
      return observation;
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
        let staged: Awaited<ReturnType<typeof stageOwnerChoice>>;
        // A decision route that declares it carries the owner's narrowing takes the whole choice: no page task need play it.
        // Otherwise the page plays it, and what the page has no control for goes to the decision route with the same choice.
        let routed: ReturnType<typeof choiceOf> | undefined;
        let routeChoice: Readonly<Record<string, unknown>> | undefined;
        let narrowingQuery: string | undefined;
        if (selection?.proposedCondition !== undefined && routeCarries(run.parameters.routes?.reviewDecision, "ownerCondition")) {
          routeChoice = { ownerCondition: selection.proposedCondition };
        }
        // A proposed retention the decision route carries is the owner's call on that route, read with the review under the same query.
        if (selection?.proposedRetention !== undefined && routeCarries(run.parameters.routes?.reviewDecision, "ownerConditions")) {
          const query = ownerReviewQuery({}, selection.proposedRetention);
          routeChoice = { ...routeChoice, ownerConditions: { retention: selection.proposedRetention }, ownerReviewQuery: query };
          narrowingQuery = query;
        }
        if (selection !== undefined && !narrowsNothing(selection, details) && !((selection.proposedCondition !== undefined || selection.proposedRetention !== undefined) && routeChoice !== undefined && narrowsNothing({ streams: selection.streams }, details))) {
          const requested = details.flatMap((entry) => ((entry as { streams?: { name?: unknown }[] } | null)?.streams ?? []).flatMap(({ name }) => (typeof name === "string" ? [name] : [])));
          const wanted = choiceOf(selection, requested);
          if (wanted.streams) narrowingQuery = ownerReviewQuery(wanted.streams, wanted.retention);
          if (routeCarries(run.parameters.routes?.reviewDecision, "ownerNarrowing")) {
            routed = wanted;
          } else {
            const planned = planOwnerPageChoice(wanted, pageTasks, (await parts.selectionSource())?.declaredFields ?? (() => undefined));
            if (planned === undefined || isUnplayable(planned)) return null;
            plan = planned;
            routeChoice = ownerChoiceValues(run, wanted);
            staged = await stageOwnerChoice(run, owner, opened, planned, wanted);
          }
        }
        const unchanged = plan === undefined && routed === undefined && routeChoice === undefined;
        if (unchanged) staged = await stagePlainReview(run, owner, opened);
        const named = plainObject(details[0]).source;
        // A choice staged on the page is read on the final review it led to. A page that could not make the choice, or that
        // already sent the owner back, left no final review: the case reads the review the request opened.
        const final = staged?.opened.outcome.kind === "awaiting-decision" ? { outcome: staged.opened.outcome, choice: staged.finalChoice } : undefined;
        // A choice the page has no control for is made on the product's owner routes: the review of it is the one they state.
        const onRoute =
          final === undefined && staged !== undefined && routeChoice !== undefined && readsOpenReview(run) && pageCannotCarryChoice(staged.opened.outcome)
            ? { values: routeChoice }
            : undefined;
        const review = await readOpenReview(run, owner, final?.outcome ?? outcome, text(plainObject(named).id), narrowingQuery, final?.choice ?? onRoute);
        return {
          review: {
            shown: onRoute && review.artifact ? review.artifact : review.terms,
            ...(onRoute && review.terms?.timeExplanation && { pageTimeExplanation: review.terms.timeExplanation }),
            ...(review.earlierSteps.length > 0 && { earlierSteps: review.earlierSteps }),
            ...(review.offersNoExplanation && { openDisclosureExplanation: null }),
            ...(review.artifact && { artifact: review.artifact }),
            ...(review.displayValues && {
              displayValues: review.displayValues.flatMap((row) =>
                typeof row.id === "string" && typeof row.value === "string"
                  ? [{ member: row.id.replace(/^streams\[[^\]]*\]/u, "streams.items"), text: row.value, language: typeof row.language === "string" ? row.language : null }]
                  : []
              ),
            }),
            // The terms the review revision binds are the ones the review route read under that digest.
            ...(review.artifact && review.revision !== undefined && review.revision !== "" && { revision: review.artifact }),
            approve: async () => {
              if (final !== undefined && review.refusedChoice !== undefined) {
                // The page left out part of the choice and the product refuses the whole of it: approving that page would be another
                // choice. When the choice cannot become a grant at all, the owner's one decision left is to decline.
                const declined = selection !== undefined && choiceFallsShort(selection, details)
                  ? await decideOnRoute(run, owner, { sessionId: review.sessionId, revision: undefined, sourceAlias: review.sourceAlias }, "deny")
                  : undefined;
                const sentBack = arrivalFromRoute(declined?.arrival, state);
                const error = sentBack?.get("error") ?? undefined;
                return {
                  outcome: sentBack === undefined || error === undefined
                    ? answerOfRoute(review.refusedChoice, run.parameters.ownerTermRefusal)
                    : { status: 302, body: Object.fromEntries(sentBack), errorCode: error, redirect: { ...redirectOf(values.redirectUri, sentBack), provenance: "owner-route" as const } },
                  ...(await pairedIssuanceReads(issuedBefore, listing)),
                };
              }
              const narrowed = routed?.streams && review.sessionId !== undefined && review.revision !== undefined ? await narrowOnRoute(review, routed.streams, routed.retention) : undefined;
              if (narrowed !== undefined && narrowed.arrival === undefined) {
                // The product refused the owner's narrowing on its decision route (declining every stream is a refusal): that answer is the case's to judge.
                return { outcome: answerOfRoute(narrowed.routeReply, run.parameters.ownerTermRefusal), ...(await pairedIssuanceReads(issuedBefore, listing)) };
              }
              // A proposed condition the decision route carries is the owner's call on that route, not the page's.
              const conditioned =
                narrowed === undefined && (routeChoice?.ownerCondition !== undefined || routeChoice?.ownerConditions !== undefined)
                  ? await decideOnRoute(run, owner, { sessionId: review.sessionId, revision: review.revision, sourceAlias: review.sourceAlias }, "approve", routeChoice)
                  : undefined;
              if (conditioned !== undefined && conditioned.arrival === undefined) {
                const refusalConditions = coreConditionsOf(conditioned.reply.reply.json);
                return {
                  outcome: answerOfRoute(conditioned.reply.reply, run.parameters.ownerTermRefusal),
                  ...(await pairedIssuanceReads(issuedBefore, listing)),
                  ...(refusalConditions && { refusalCoreConditions: refusalConditions }),
                };
              }
              const decided =
                narrowed ??
                (conditioned?.arrival !== undefined
                  ? { outcome: { kind: "stuck", captures: [], url: "", finalOrigin: "", ran: [], reason: "The decision route answered the owner's proposed condition" }, arrival: conditioned.arrival }
                  : staged === undefined
                    ? await owner.decideOpenReview(plan?.decision ?? "approve", opened, plan?.choice)
                    : final === undefined
                      ? staged.opened
                      : await owner.decideOpenReview("approve", unchanged && (await owner.reviewStillOpen?.(staged.opened)) === false ? opened : staged.opened));
              let routeOnly = narrowed !== undefined || conditioned !== undefined;
              let callback = routeOnly ? arrivalFromRoute(decided.arrival, state) : decided.arrival;
              let routedNote = "";
              let declinedAfterPageRefusal = false;
              const pageCannotCarry = plan !== undefined && routeChoice !== undefined && pageCannotCarryChoice(decided.outcome);
              const unanswered = callback === undefined && plan === undefined && !pageCannotCarry;
              const pageRefuses = unanswered && decided.outcome.kind === "stuck" && (await owner.shownRefusal()) !== undefined;
              const undecided = pageRefuses || (unanswered && pageTookNoDecision(decided.outcome));
              if (callback === undefined && (undecided || pageCannotCarry)) {
                // The page offered no way to approve, or no control for the owner's choice: the owner's call, with the choice, goes to
                // the product's decision route, whose answer is the product's.
                const open = { sessionId: review.sessionId, revision: review.revision, sourceAlias: review.sourceAlias };
                let viaRoute = await decideOnRoute(run, owner, open, plan?.decision === "deny" ? "deny" : "approve", pageCannotCarry || routeChoice?.ownerCondition !== undefined || routeChoice?.ownerConditions !== undefined ? routeChoice : undefined);
                // The product refused a choice that gives the app less than it requires, and the request is still open: the owner's
                // one decision left is to decline, and the client then receives what the product sends for it. The same holds for a
                // request that both the page and the route refuse to approve: a product may tell only the owner why (Core
                // "Authorization privacy boundary"), and the client learns of it when the owner goes back.
                if (viaRoute !== undefined && viaRoute.arrival === undefined && refusesChoice(viaRoute.reply) && (pageRefuses || (selection !== undefined && choiceFallsShort(selection, details)))) {
                  const declined = await decideOnRoute(run, owner, open, "deny");
                  if (declined?.arrival !== undefined) {
                    viaRoute = declined;
                    declinedAfterPageRefusal = pageRefuses;
                  }
                }
                if (viaRoute !== undefined && viaRoute.arrival === undefined) {
                  return { outcome: answerOfRoute(viaRoute.reply.reply, run.parameters.ownerTermRefusal), ...(await pairedIssuanceReads(issuedBefore, listing)) };
                }
                routeOnly = true;
                 callback = arrivalFromRoute(viaRoute?.arrival, state);
                routedNote = viaRoute === undefined ? "; the product's decision route was not available" : `; the product's decision route answered ${viaRoute.reply.reply.status}${callback === undefined ? " with no redirect" : ` with a redirect carrying ${[...callback.keys()].join(", ") || "no parameters"}`}`;
              }
              if (callback?.get("state") !== state) {
                throw stop.control("owner-review", `The product's response to this owner review, with the client's state (${describeDecision(decided.outcome)}${routedNote})`);
              }
              const error = callback.get("error");
              const code = callback.get("code");
              if (code === null || error !== null) {
                const refusalConditions = coreConditionsOf(Object.fromEntries(callback));
                return {
                  outcome: {
                    status: 302,
                    body: Object.fromEntries(callback),
                    ...(error !== null && { errorCode: error }),
                    ...(declinedAfterPageRefusal && error !== null && { refusedOnPage: true as const }),
                    redirect: {
                      ...redirectOf(values.redirectUri, callback),
                      ...(routeOnly && { provenance: "owner-route" as const }),
                    },
                  },
                  ...(await pairedIssuanceReads(issuedBefore, listing)),
                  ...(refusalConditions && { refusalCoreConditions: refusalConditions }),
                };
              }
              // AS-32: the same kind of code redeemed with the client's proof left out.
              const exchanged = await callRoute(tokenExchange, { ...values, code, codeVerifier: redeemWithoutProof ? "" : verifier }, routeContext(run));
              const outcome = outcomeOf(exchanged);
              if (!routeOnly && "arrivalUrl" in decided && typeof decided.arrivalUrl === "string") browserReceipts.set(outcome, decided.arrivalUrl);
              const grant = grantOfToken(outcome.status, outcome.body);
              const refreshToken = text(plainObject(outcome.body).refresh_token);
              const retainedTerms = await retainedRecipientTerms(text(plainObject(outcome.body).grant_id), review.sourceAlias);
              const issuedAfter = issuedBefore && (await listing());
              const bindings = await instanceBindingsOf(parts.introspectToken, outcome.body, grant, values.clientId, await parts.selectionSource());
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
    const detail = selectionDetail({ streams: [{ name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.floor] }] }, productSourceId(run, SELECTION_FIXTURE.source));
    const decided = async (without: boolean) => {
      const submission = await send([detail], undefined, undefined, without);
      const chosen = await submission.choose?.();
      if (!(chosen && "review" in chosen)) {
        // The product's page opened no review for this request; what it shows is the only evidence of why.
        const words = (await owner.pageWords?.().catch(() => "")) ?? "";
        const isCallback = submission.ownerEntry === "callback";
        const answer = isCallback ? "registered callback (normalized)" : "push answered";
        const body = publishedBody(isCallback ? "the callback response" : "the pushed response body", submission.outcome.body);
        const note = refusedReviewNotes.get(submission);
        const route = note?.route ?? "nothing";
        const page = note === undefined ? (words ? textClass("page text", words) : "no page text") : ownerPageNoticeText(note.notice);
        throw stop.control("selectionFixture.resultDelivery", `The owner's review did not open for the ${without ? "second" : "first"} request of the result-delivery trace (${answer} HTTP ${submission.outcome.status} ${body}; the review route says ${route}; page observation: ${page})`);
      }
      const approved = await chosen.review.approve();
      if (approved === null) return undefined;
      const receipt = browserReceipts.get(approved.outcome);
      if (receipt === undefined) return undefined;
      return { outcome: approved.outcome, callback: Object.fromEntries(new URL(receipt).searchParams) };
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
    const detail = selectionDetail({ streams: [{ name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.floor] }] }, productSourceId(run, SELECTION_FIXTURE.source));
    const answer = (outcome: SelectionOutcome) => ({ status: outcome.status, ...(outcome.errorCode !== undefined && { decodedDecision: true as const }) });
    const registered = await send([detail]);
    const chosen = await registered.choose?.();
    const approved = chosen && "review" in chosen ? await chosen.review.approve() : undefined;
    const callback = approved ? browserReceipts.get(approved.outcome) : undefined;
    if (callback === undefined) return null;
    let left = false;
    const unregistered = await send([detail], undefined, UNREGISTERED_CALLBACK, false, ({ finalOrigin }) => {
      left ||= !declaredOrigins(run).has(finalOrigin);
    });
    // A product that validates the callback when the owner opens the request shows its refusal there. It counts only with
    // the code and status the page reports, and only while the browser never left the product.
    const shown = left ? undefined : refusedReviewNotes.get(unregistered)?.notice;
    const refusedOnPage = shown?.code === "invalid_request" && shown.status !== undefined && shown.status >= 400 ? [{ status: shown.status, decodedDecision: true as const }] : [];
    return [
      {
        entry: "pushed-request",
        registered: { redirectUri: owner.client().redirectUri, responses: [answer(registered.outcome), { status: 302, location: callback, decodedDecision: true }] },
        unregistered: { redirectUri: UNREGISTERED_CALLBACK, responses: [answer(unregistered.outcome), ...refusedOnPage] },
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
        const values = { ...baseValues(run), source: SELECTION_FIXTURE.source, sourceAlias: sourceAliasOf(run, SELECTION_FIXTURE.source) };
        const context = routeContext(run, await owner.ownerSession());
        // The owner's own credential may be proof of the owner only and read no connections (contract 6.3): read
        // the list under the credential minted for the whole source, as eligibility's removal does, so an eligible
        // owner is not read as holding no instance. A kit with no mint route keeps the owner's own credential.
        const minted = mintedOwner(run, context, values);
        const token = minted ? await minted.reader() : undefined;
        const listed = await callRoute(
          instanceList,
          values,
          token ? { ...context, credentials: { ...context.credentials, owner: token } } : context
        );
        const ids = listed.returned.instanceIds;
        return (Array.isArray(ids) ? ids : ids === undefined ? [] : [ids]).flatMap((id) => (typeof id === "string" ? [id] : []));
      },
      request: { authorizationDetails: [detail], authorizeUrl: "about:blank", clientId: client.id, redirectUri: client.redirectUri },
      run,
      setEligible: (eligible) => eligibility.controls.setEligibility(eligible ? "eligible" : "no-instance"),
    });
  };

  // Render controls (5.10-8, AS-49, AS-7, AS-34): the earlier code adapter read the consent page's own DOM
  // (renderInPage) after arranging each synthetic value. Here the kit's `show` task carries a `capture-render`
  // command declaring the sinks, images and monogram selectors; the suite reads them generically
  // (consent-render.ts) from the page the pushed request opened. No product selector lives in suite code.
  const pageRenderOf = (outcome: OwnerOutcome): PageRender | undefined =>
    outcome.ran.find(({ task }) => task === "show")?.captured?.consentRender?.pageRender;
  const renderDetail = async (changes: Readonly<Record<string, unknown>> = {}) => ({
    ...selectionDetail({ streams: [{ name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.minimum] }] }, productSourceId(run, SELECTION_FIXTURE.source)),
    ...changes,
  });
  /** Push one synthetic request, open its review, and take the page render the `show` task captured. */
  const rendered = async (
    changes: Readonly<Record<string, unknown>> = {},
    options?: Parameters<SelectionFixture["submit"]>[1] & { readonly uiLocales?: string }
  ): Promise<{ readonly render: PageRender; readonly submission: SelectionSubmission } | undefined> => {
    let render: PageRender | undefined;
    const submission = await send([await renderDetail(changes)], options, undefined, false, (outcome) => {
      render = pageRenderOf(outcome);
    });
    return render === undefined ? undefined : { render, submission };
  };
  const revisions = () => parts.revisionHooks?.();
  /**
   * A client registered with this name, when the suite's own client is one it registers by route. Core resolves the
   * requester's name from the registration before the request's inline `client_display`, so a product with a registered
   * name rightly never shows the inline one.
   */
  const registeredWithName = async (name: string): Promise<{ readonly clientId?: string }> => {
    const register = run.parameters.routes?.clientRegister;
    if (!register || run.parameters.clients?.find((client) => client.name === "client")?.registration !== "route") return {};
    const { redirectUri } = (await parts.owner()).client();
    const registered = await callRoute(
      register,
      { ...baseValues(run), client: { name, redirectUri }, peer: { client: new URL(redirectUri).origin } },
      routeContext(run)
    );
    const clientId = registered.reply.status >= 200 && registered.reply.status < 300 ? text(registered.returned.clientId) : undefined;
    return clientId === undefined ? {} : { clientId };
  };

  const renderInert: NonNullable<SelectionFixture["renderInert"]> = async (field, values) => {
    const entries: ReturnType<typeof renderedFieldsOf> = [];
    for (const value of values) {
      const review = await (async () => {
        if (field === "declaration-label") {
          const hooks = revisions();
          if (hooks?.setDeclarationLabel === undefined) return undefined;
          await hooks.setDeclarationLabel(value);
          try {
            return await rendered();
          } finally {
            await hooks.restore?.();
          }
        }
        if (field === "client-display-name") {
          return rendered({}, { clientDisplay: { name: value }, ...(await registeredWithName(value)) });
        }
        if (field === "purpose-description") return rendered({ purpose_description: value });
        // The claims page is also the one a person reads for the data description, so the fixture stream carries a
        // description its declaration wrote. If the revision cannot be published the page is still captured without it.
        const hooks = revisions();
        let described = false;
        if (hooks?.setStreamDescription !== undefined) {
          await hooks.setStreamDescription("Notebook entries: a title and a date for each.").then(
            () => {
              described = true;
            },
            () => undefined
          );
        }
        try {
          return await rendered({ client_claims: { commitments: [value] } });
        } finally {
          if (described) await hooks?.restore?.();
        }
      })();
      if (review) entries.push(...renderedFieldsOf(field, value, review.render));
    }
    return entries.length > 0 ? entries : null;
  };

  const logoSnapshot = (render: PageRender, declaredLogoOrigin: string, proxiedOrigin?: string) => {
    const name = render.sinks.find((sink) => sink.name === "requester-name")?.visibleText;
    if (name === undefined) return undefined;
    return {
      declaredLogoOrigin,
      displayName: name,
      monogram: render.monogram,
      ...(proxiedOrigin !== undefined && { proxiedApproval: { origin: proxiedOrigin } }),
      renderedImages: render.images.map(({ src }) => {
        const origin = new URL(src, "http://account.invalid").origin;
        // An image whose address is the logo's origin is the client's own; one through the proxied origin is the
        // approved local copy of the client's logo.
        return { fromClientLogo: origin === declaredLogoOrigin || origin === proxiedOrigin || src.includes("client-logo"), origin };
      }),
    };
  };

  const logoRender: NonNullable<SelectionFixture["logoRender"]> = async (variant) => {
    if (variant !== "unverified-unapproved") {
      // A verified or approved-proxied client is one the kit registered with a logo (identityClients); the suite
      // changes none of it and renders the ordinary request as that client. No such client: not captured.
      const client = (run.parameters.identityClients ?? []).find((entry) =>
        variant === "verified" ? entry.trusted && entry.logoUri !== undefined : entry.proxiedLogoOrigin !== undefined && entry.logoUri !== undefined
      );
      if (client?.logoUri === undefined) return null;
      const review = await rendered({}, { clientId: client.clientId });
      if (review === undefined) return null;
      return logoSnapshot(review.render, new URL(client.logoUri).origin, client.proxiedLogoOrigin) ?? null;
    }
    // The client names a host the run listens on, so a request for the logo is counted rather than assumed away.
    const recorder = startLogoHostRecorder();
    try {
      const logoOrigin = await recorder.origin();
      const declaredLogo = `${logoOrigin}/client-logo.png`;
      const hitsBefore = recorder.hits();
      const windowStart = new Date().toISOString();
      const pageStart = new Date().toISOString();
      const review = await rendered({}, { clientDisplay: { name: "Synthetic logo client", logo_uri: declaredLogo } });
      const pageStop = new Date().toISOString();
      // The window closes when the page has been read; the control comes after it and is counted apart.
      const windowStop = new Date().toISOString();
      const hitsInWindow = recorder.hits() - hitsBefore;
      const control = await recorder.control();
      if (review === undefined) return null;
      const snapshot = logoSnapshot(review.render, logoOrigin);
      if (snapshot === undefined) return null;
      return {
        ...snapshot,
        logoHostRequests: hitsInWindow,
        logoHostLog: {
          artifact: "not written (no artifact directory)",
          controlAt: control.at,
          controlHits: control.hits,
          hitsInWindow,
          listenerUrl: logoOrigin,
          logoUri: declaredLogo,
          pageStart,
          pageStop,
          windowStart,
          windowStop,
        },
      };
    } finally {
      await recorder.close();
    }
  };

  const renderLocalizedConsent: NonNullable<TargetAdapter["renderLocalizedConsent"]> = async (input) => {
    // The product has no owner language preference the kit can set (Core makes one optional), so that scenario
    // cannot be arranged. Say so in the answer: a bare null reads as a page that rendered nothing.
    if (input.ownerLanguage !== undefined) {
      return { ownerLanguagePreference: "unsupported" as const, rendered: [] };
    }
    const hooks = revisions();
    const publish =
      input.label.member === "display.name" ? hooks?.setLocalizedDeclarationName : hooks?.setLocalizedStreamLabel;
    if (publish === undefined) return null;
    await publish(input.label.values, input.defaultLanguage);
    try {
      const review = await rendered({}, input.uiLocales === undefined ? undefined : { uiLocales: input.uiLocales });
      if (review === undefined) return null;
      const chosen = await review.submission.choose?.();
      const artifact = chosen && "review" in chosen ? chosen.review.artifact : undefined;
      const bound = (chosen && "review" in chosen ? chosen.review.displayValues : undefined)?.filter(
        ({ member }) => member === input.label.member
      );
      const boundDisplay =
        bound !== undefined && bound.length > 0
          ? bound.map(({ language, member, text }) => ({ member, text, ...(language ? { language } : {}) }))
          : undefined;
      // What the page itself showed for the label: the sink the kit declared for it, matched to a chosen value.
      const sinkName = input.label.member === "display.name" ? "source-name" : `stream-label:${SELECTION_FIXTURE.stream}`;
      const shownText = review.render.sinks.find((sink) => sink.name === sinkName)?.visibleText;
      if (shownText === undefined) {
        // No place on the page was read for this label, so nothing says that the page shows another one.
        throw stop.control("consentRender", `The page's place for the label, read as the sink ${sinkName} of the kit's capture-render command. The page had ${review.render.sinks.length === 0 ? "no sink" : `only ${[...new Set(review.render.sinks.map(({ name }) => name))].join(", ")}`}`);
      }
      const chosenValue = Object.entries(input.label.values).find(([, value]) => value === shownText);
      const shown =
        shownText !== undefined && chosenValue !== undefined
          ? [{ member: input.label.member, text: shownText, language: chosenValue[0] }]
          : boundDisplay !== undefined && shownText === boundDisplay[0]?.text
            ? boundDisplay
            : [];
      if (boundDisplay === undefined) return { rendered: shown };
      return {
        rendered: shown,
        boundDisplay,
        // The review the owner approves is the one whose display values were read: its revision is that review's.
        ...(artifact !== undefined && { revisionDisplay: boundDisplay }),
        approveAndReadRetainedDisplay: async () => {
          const approved = chosen && "review" in chosen ? await chosen.review.approve() : null;
          const retained = approved?.retainedDisplay?.filter(({ member }) => labelMemberMatches(member, input.label.member, SELECTION_FIXTURE.stream)).map((entry) => ({ ...entry, member: input.label.member }));
          return retained === undefined || retained.length === 0
            ? null
            : retained.map(({ language, member, text }) => ({ member, text, ...(language ? { language } : {}) }));
        },
      };
    } finally {
      await hooks?.restore?.();
    }
  };

  return {
    renderLocalizedConsent,
    submitSelection: async (wanted: SelectionRequest) => (await send([selectionDetail(wanted, productSourceId(parts.run, SELECTION_FIXTURE.source))])).outcome,
    submitRetentionSelection: async (wanted: SelectionRequest, maxDuration: unknown) =>
      (await send([selectionDetail(wanted, productSourceId(parts.run, SELECTION_FIXTURE.source), { max_duration: maxDuration, on_expiry: "delete" })])).outcome,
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
      const completion = await streamCompletionFromChannel(caseChannelFromEnv(), { source: productSourceId(run, SELECTION_FIXTURE.source), instance: seeded.instanceId });
      const approvalLink = approvalLinkFromKit(run, undefined, productSourceId(run, SELECTION_FIXTURE.source));
      const declaredRefusal = run.parameters.minimumRefusal;
      const minimumRefusal: SelectionFixture["minimumRefusal"] =
        declaredRefusal === undefined
          ? undefined
          : {
              unapproved: { source: declaredRefusal.source, instance: seeded.instanceId, record: declaredRefusal.record, field: SELECTION_FIXTURE.outside },
              capture: async () => {
                const staged = await submit([minimumRefusalDetail(productSourceId(run, SELECTION_FIXTURE.source))]);
                const chosen = staged === null ? null : await staged.choose?.(minimumRefusalChoice());
                if (!chosen) return null;
                const decision = "refusal" in chosen ? chosen.refusal : await chosen.review.approve();
                if (!decision) return null;
                const descriptions = refusalDescriptions(decision.outcome);
                return descriptions === null ? null : { outcome: decision.outcome, descriptions };
              },
            };
      return { logoRender, renderInert, redirectValidation, resultDelivery, ...(minimumRefusal && { minimumRefusal }), ...completion, ...(approvalLink && { approvalLink }), ...(entryOfOwner && { publicEntry: entryOfOwner }), ...(canary && { declarationActivity: canary.activity, unacceptedSource: canary.source }), clientId: main.id, ...(identityClient && { identityClient }), instanceId: seeded.instanceId, ...(seeded.writtenAs !== undefined && { writtenAs: seeded.writtenAs }), submit, ...(seeded.countRecords && { countRecords: seeded.countRecords }), ...(parts.revisionHooks?.()), ...(await seeded.declarationFacts?.()), ...(run.parameters.declarationAcceptance && { declarationAcceptance: run.parameters.declarationAcceptance }), ...(run.parameters.disclosureTemplate && { disclosureTemplate: run.parameters.disclosureTemplate }), ...(run.parameters.clientOffersDeletion && { clientOffersDeletion: run.parameters.clientOffersDeletion.offers }) };
    },
  };
}
