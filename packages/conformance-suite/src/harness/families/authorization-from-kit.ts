// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The authorization-server family, built by the suite from a product's `parameters.json` (adapter contract
// `pdpp-conformance-controls/2`). The suite sends every authorization request itself, plays the owner on the product's
// own pages in its own browser, and reads what the product sent back to the client on its own listener. The product
// supplies addresses, the client's registration and page tasks. It answers no question for the suite.
//
// A member this file cannot build from those parameters is left out of the family, so a case that needs it stops with
// the member's name (a missing input), never with a verdict.

import { openRecovering } from "../kit/history-recovery.ts";
import { disclosureStatementsOf } from "./flip-auth-disclosure.ts";
import { stop } from "../case-stop.ts";
import { caseChannelFromEnv } from "../case-channel-client.ts";
import { requireProductRepair } from "../case-time-limit.ts";
import type { AuthorizationJourney, OwnerCallbackExpectation } from "../journey/authorization-journey.ts";
import { enterByApi, reviewEntryOf, sessionOfLocation } from "../journey/api-approval-entry.ts";
import { productSourceId, sourceAliasOf, stageByApi } from "../journey/api-approval.ts";
import { mintedOwner } from "../seed/minted-owner.ts";
import { nextRequestOrder, sourceOfPushedRequest } from "../journey/pushed-request.ts";
import { narrowingByKind, ownerChoiceValues, ownerReviewQuery, reviewBySession } from "../journey/api-approval-review.ts";
import { routeCarries } from "../journey/api-approval-members.ts";
import { SELECTION_FIXTURE } from "../selection-fixture.ts";
import type { KitRun } from "../kit/kit-config.ts";
import { baseValues, ownerReadScopeOf, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, declaredEndpoint } from "../kit/route-template.ts";
import { declarationControls } from "../seed/declaration-facts.ts";
import { servedResourceOf } from "../authorization-origins.ts";
import { admissionClass, declarationDocumentMember } from "../seed/declaration-submit.ts";
import { ProductAnswer, registeredCode, type SentParameters } from "../product-answer.ts";
import { PAGE_TAKES_ONE_CHOICE } from "../browser/owner-pages.ts";
import { OneAccountPerRequest, OwnerPageRefusal } from "../owner-page-notice.ts";
import type { SeededSelection } from "../seed/selection-seed.ts";
import type { AuthorizationControls, AuthorizationFamily, AuthorizationNavigationIntent, AuthorizationOwnerChoice, AuthorizationReview, CompanionAuthorization } from "./authorization.ts";
import { type DeclarationRevisionMembers, type EligibilityMembers, identityClientMember } from "./authorization-kit-members.ts";
import { declaredFieldsOfDeclaration, isUnplayable, planOwnerPageChoice } from "./owner-page-choice.ts";
import { CLIENT_REQUEST_STATE } from "../client-selection.ts";
import { afterOwnerRefusal } from "./owner-refusal.ts";
import { arrivalFromRoute, clientReturnOf, decideOnRoute, grantOfToken, type FinalChoice, pageCannotCarryChoice, pageTookNoDecision, readOpenReview, readsOpenReview, stageOwnerChoice, stagePlainReview } from "./flip-auth-review-capture.ts";
import { displayValuesOf, ownerGrantsListing, retainedDisplayOf } from "../seed/consent-readback.ts";
import { sessionOfPage } from "./flip-auth-pushed-approval.ts";
import { serialized } from "../serialized.ts";
import { statusChannelsFromKit } from "./status-channels.ts";
import { declarationFetchFromKit, declarationPointerProbeFromKit } from "./declaration-pointer.ts";
import { narrowingFromKit } from "./flip-owner-evidence.ts";
import { retainedTermsOf } from "./retained-terms.ts";
import { bindRetainedOwnerFloor } from "./retained-owner-floor.ts";
import { observeDisplayFixture, pairedDisplayObservation } from "../kit-display-observation.ts";

/** The address a decision route answered, as the client receives it: the route may leave the client's state off, so the request's own is put on (arrivalFromRoute). */
function withClientState(address: string, state: string): string {
  const url = new URL(address);
  const arrival = arrivalFromRoute(url.searchParams, state);
  if (arrival !== undefined) url.search = arrival.toString();
  return url.href;
}


const REQUEST_TIMEOUT_MS = 30_000;
/** The Accept header a browser sends when it navigates to a page (the authorization endpoint is a navigation). */
const BROWSER_NAVIGATION_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

const plainObjectOf = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** True when the kit's routes start a request and read the owner's review of it. */
const readsByReview = (run: KitRun | undefined): run is KitRun => {
  const routes = run?.parameters.routes;
  return routes?.authorizeRequest !== undefined && routes.reviewRead !== undefined && routes.reviewDecision !== undefined && routes.tokenExchange !== undefined;
};

export interface KitAuthorizationParts {
  /** One request with several details (several-grants-from-kit.ts), when the kit's owner page takes it. */
  readonly companionAuthorization?: CompanionAuthorization;
  /** Open, with the suite's client registered. */
  readonly journey: AuthorizationJourney;
  readonly metadataUrl: string;
  readonly declarationSnapshot?: () => object;
  /** What seeding the suite's fixture source did: the source in the product, or the product's own answer that kept it out. */
  readonly selection?: { readonly failure: Error } | { readonly seeded: SeededSelection };
  /** The kit's `authorizationEntry.flow`: the entry the product's client requests take. */
  readonly entryFlow?: "authorization-code" | "pushed-authorization-request" | "device";
  /**
   * The run, when its owner approves by the product's own routes and the kit names the owner's review address
   * (`reviewEntry`): the entry is sent, or played, by journey/api-approval-entry.ts and the review is read from the routes.
   */
  readonly run?: KitRun;
  /** The kit's second client, when the run registered one (in another sector than `client`). */
  readonly otherClient?: { readonly id: string; readonly redirectUri: string } | undefined;
  /** The valid, malformed and policy-denied hosted client ids the run published. */
  readonly hostedClients?: AuthorizationFamily["hostedClients"] | undefined;
  /** The persisted authorization state loaded through the launcher's stored-state faults (contract 4.12). */
  readonly persistedState?: AuthorizationControls["loadAuthorizationState"] | undefined;
  readonly missingBinding?: AuthorizationControls["loadStateMissingBindingFact"] | undefined;
  /** One stored grant taken outside the supported contract, for a product that versions each stored grant (contract 6.4). */
  readonly storedGrantFault?: AuthorizationControls["storeGrantOutsideContract"] | undefined;
  /** The owner's eligibility made through the kit's owner routes. */
  readonly eligibility?: EligibilityMembers | undefined;
  /** The product's answer to a token question under the owner's credential, from the kit's `introspect` route. */
  readonly introspect?: ((token: string) => Promise<{ readonly status: number; readonly body: unknown }>) | undefined;
  /** New revisions of the fixture source's declaration, sent through the kit's declaration document route. */
  readonly revisions?: DeclarationRevisionMembers | undefined;
  /**
   * The product keeps no owner language preference: the kit lists `owner-review.set-language` as not offered. The cases then
   * judge the request-language and default vectors and leave out the one that needs an owner preference (Core, Display language).
   */
  readonly ownerLanguageUnsupported?: boolean;
  /** The co-located resource server's query base, when discovery named one: the client-view control reads there. */
  readonly clientViewQueryBase?: string;
}

/** The source a pushed or direct client request names in its `authorization_details`, read from a copy of the request. */
async function sourceNamedBy(outbound: Request): Promise<string | undefined> {
  const url = new URL(outbound.url);
  let raw = url.searchParams.get("authorization_details");
  if (raw === null && outbound.method === "POST") {
    const body = await outbound.clone().text().catch(() => "");
    raw = new URLSearchParams(body).get("authorization_details");
    if (raw === null) {
      try {
        const asJson: unknown = JSON.parse(body);
        const field = (asJson as { authorization_details?: unknown } | null)?.authorization_details;
        raw = typeof field === "string" ? field : field === undefined ? null : JSON.stringify(field);
      } catch {
        // Not a JSON body: it names no source.
      }
    }
  }
  if (raw === null) return undefined;
  try {
    const details: unknown = JSON.parse(raw);
    const first = Array.isArray(details) ? details[0] : details;
    const id = (first as { source?: { id?: unknown } } | null)?.source?.id;
    return typeof id === "string" && id !== "" ? id : undefined;
  } catch {
    return undefined;
  }
}

/** The fields each stream of the suite's own declaration of the seeded source declares: what an owner who keeps some may clear. */
function declaredFieldsOf(selection: KitAuthorizationParts["selection"]): (stream: string) => readonly string[] | undefined {
  return declaredFieldsOfDeclaration(selection && "seeded" in selection ? (selection.seeded.declaration as { streams?: unknown }) : undefined);
}

/** True when the owner's review of this run is read from the product's routes rather than played on its pages. */
export const reviewsByRoutes = (run: KitRun | undefined): run is KitRun =>
  run?.parameters.authorizationEntry?.flow === "api-approval" && run.parameters.addresses?.reviewEntry !== undefined;

/**
 * What the suite builds from parameters alone. A redirect to the client's address is the product's answer to the
 * owner's decision: the suite's listener received it, and the response handed to a case is that redirect as received.
 * Reviews open and read one at a time (serialized), so a parallel review cannot make the read name
 * another request's session; the decision navigates back to its own review.
 */
export function authorizationFamilyFromKit(parts: KitAuthorizationParts): AuthorizationFamily {
  const { journey } = parts;
  const disclosureDeclaration = parts.run?.parameters.disclosure;
  const disclosureTemplate = parts.run?.parameters.disclosureTemplate;
  const pageTasks: ReadonlySet<string> = new Set((parts.run?.parameters.pages ?? []).map(({ task }) => task));
  const target = journey.client();
  const initialDeclarationSnapshot = {};
  const authorizationEndpoint = new URL(journey.authorizationEndpoint());
  // The source the client's latest request named: the review it opens is the owner's for that source, and the product
  // scopes the owner's credential to one source.
  let requestedSource: string | undefined;
  let requestedOrder = 0;
  // The owner's retained record of what one approval kept, read through the kit's `grantConsent` route. The grant an approval
  // issued is the one the client's token answer names; the declaration version each review showed comes from the review route.
  const reviewedVersions = new Map<string, string | null>();
  const grantByApprovalCode = new Map<string, string | null>();
  let lastReviewedSource: string | undefined;
  /** The source kind and declaration revision the product's last owner review named (the review route's `sourceKind`, `declarationVersion`). */
  let lastReviewedDeclaration: { readonly kind: string; readonly version?: string } | undefined;
  const readRetained = async (grantId: string, source: string | undefined): Promise<{ readonly record: Record<string, unknown>; readonly earlier: unknown } | null> => {
    const kit = parts.run;
    const route = kit?.parameters.routes?.grantConsent;
    if (kit === undefined || route === undefined) return null;
    const { reply, returned } = await callRoute(route, { ...baseValues(kit), grantId, ...(source !== undefined && { sourceAlias: source }) }, routeContext(kit, await journey.signedInOwner()));
    return reply.status === 200 ? { record: plainObject(reply.json), earlier: returned.earlierDisplayValues } : null;
  };
  const retainedRecord = async (grantId: string, source: string | undefined) => (await readRetained(grantId, source))?.record ?? null;
  /** The grant an approval issued when the client never exchanged its code: the owner's grant listing holds the one whose retained record names this review's digest. */
  const grantOfReview = async (code: string | undefined, revision: string | undefined, source: string | undefined): Promise<string | undefined> => {
    const known = code === undefined ? undefined : grantByApprovalCode.get(code);
    if (known) return known;
    const kit = parts.run;
    if (code === undefined || !revision || kit === undefined) {
      return undefined;
    }
    const listing = await ownerGrantsListing(kit, await journey.signedInOwner()).catch(() => undefined);
    const listed = plainObject(listing === undefined ? undefined : (() => { try { return JSON.parse(listing.body); } catch { return undefined; } })()).grants;
    const ids = (Array.isArray(listed) ? listed : []).flatMap((row) => { const id = text(plainObject(row).grant_id); return id ? [id] : []; });
    // Newest first, and on to the oldest: a grant that is not among the latest is still the one this review issued.
    for (const id of [...ids].reverse()) {
      const record = await retainedRecord(id, source).catch(() => null);
      const digest = plainObject(plainObject(record).evidence).review_digest;
      if (digest === revision) return id;
    }
    return undefined;
  };
  const request = async (outbound: Request, intent: AuthorizationNavigationIntent = "signed-out"): Promise<Response> => {
    const namedNow = await sourceNamedBy(outbound);
    if (namedNow !== undefined) requestedOrder = nextRequestOrder();
    requestedSource = namedNow ?? requestedSource;
    if (parts.selection && "failure" in parts.selection) {
      // The seeding step's own stop or product answer, as it was: the cases that need the fixture name it.
      throw parts.selection.failure;
    }
    const url = new URL(outbound.url);
    const atEndpoint = outbound.method === "GET" && url.origin === authorizationEndpoint.origin && url.pathname === authorizationEndpoint.pathname;
    if (atEndpoint && intent === "owner" && reviewsByRoutes(parts.run)) {
      const entered = await enterByApi({ run: parts.run, request: outbound, session: await journey.signedInOwner(), direct: (original) => send(original, intent) });
      if (entered.played !== undefined) played.set(entered.response, { played: entered.played, sent: entered.sent ?? {} });
      return entered.response;
    }
    const isExchange = outbound.method === "POST" && url.href === journey.discoveredTokenAddress();
    const form = isExchange ? await outbound.clone().formData().catch(() => undefined) : undefined;
    const code = form?.get("grant_type") === "authorization_code" ? form.get("code") : null;
    const sent = await send(outbound, intent);
    if (isExchange && sent.status === 200) {
      const issued = plainObject(await sent.clone().json().catch(() => undefined));
      const nested = text(grantOfToken(sent.status, issued)?.grant_id);
      if (typeof code === "string" && code !== "" && nested !== undefined && nested !== "") {
        if (!grantByApprovalCode.has(code) && grantByApprovalCode.size >= 64) {
          const oldest = grantByApprovalCode.keys().next().value;
          if (oldest !== undefined) grantByApprovalCode.delete(oldest);
        }
        const previous = grantByApprovalCode.get(code);
        grantByApprovalCode.set(code, previous === undefined || previous === nested ? nested : null);
      }
    }
    return sent;
  };
  /** Played client entries: what the suite sent in place of the product's entry, by the response it answered the case with. */
  const played = new WeakMap<Response, { readonly played: string; readonly sent: SentParameters }>();
  const send = async (outbound: Request, intent: AuthorizationNavigationIntent): Promise<Response> => {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    const url = new URL(outbound.url);
    // Only an explicitly marked owner navigation may add the owner's same-origin session.
    const navigation = outbound.method === "GET" && url.origin === authorizationEndpoint.origin && url.pathname === authorizationEndpoint.pathname;
    // A browser navigation asks for a page: a product that answers API callers and browsers differently (a JSON 401 for
    // one, a redirect to its sign-in page for the other) gives the suite the answer a browser gets.
    const headers = new Headers(outbound.headers);
    if (navigation && !headers.has("accept")) headers.set("accept", BROWSER_NAVIGATION_ACCEPT);
    if (navigation) {
      headers.delete("cookie");
      if (intent === "owner") {
        const session = await journey.signedInOwner();
        if (session !== undefined && session.origin === url.origin) headers.set("cookie", session.cookie);
      }
    }
    return fetch(new Request(outbound, { headers, redirect: "manual", signal }));
  };
  const kit0: KitRun | undefined = parts.run;
  const refusedReviews = new Map<string, { readonly sessionId: string | undefined; readonly sourceAlias: string | undefined }>();
  const reviewedRevisionPath = parts.run?.parameters.routes?.reviewRead?.returns?.declarationVersion;
  // The callback a review entry ended in, by the answer that reports it.
  const returnedArrivals = new WeakMap<object, URLSearchParams>();
  const statusChannels = parts.run && statusChannelsFromKit(parts.run);
  const reviewChain: { current: Promise<unknown> } = { current: Promise.resolve() };
  // The product's own review page of each entry it opened, by the entry's address. A request URI may be used once
  // (RFC 9126 section 4), so an owner who reads the same pending request again reloads that page, not the entry.
  const reviewPages = new Map<string, string>();
  const review = (entered: string, choice?: AuthorizationOwnerChoice, expected?: OwnerCallbackExpectation, documentRefusal = false): Promise<AuthorizationReview | null> =>
    serialized(reviewChain, () => reviewOnce(entered, choice, expected, documentRefusal).finally(() => statusChannels?.readWhilePending(entered)));
  const reviewOnce = async (entered: string, asked?: AuthorizationOwnerChoice, expected?: OwnerCallbackExpectation, documentRefusal = false): Promise<AuthorizationReview | null> => {
    // A choice that names nothing is an owner who changes nothing.
    const choice = asked !== undefined && Object.values(asked).some((value) => value !== undefined) ? asked : undefined;
    const location = pageToReturnTo(entered);
    const kit: KitRun | undefined = parts.run;
    if (reviewsByRoutes(parts.run)) {
      const sessionId = sessionOfLocation(parts.run, location);
      if (sessionId === undefined) {
        throw stop.control("owner-review", "A review location at the kit's reviewEntry address, from which the suite reads the pending session");
      }
      return reviewBySession({ run: parts.run, sessionId, session: await journey.signedInOwner(), ...(choice && { choice }) });
    }
    const plan = choice === undefined ? undefined : planOwnerPageChoice(choice, pageTasks, declaredFieldsOf(parts.selection));
    const decideRoute = kit?.parameters.routes?.reviewDecision;
    // A narrowing alone, on a decision route that carries it, is the owner's call on that route; no page task need play it.
    const narrowsOnRoute = choice?.streams !== undefined && Object.keys(choice.streams).length > 0 && choice.expiresAt === undefined && choice.language === undefined && (choice.representativeSessions?.length ?? 0) === 0 && routeCarries(decideRoute, "ownerNarrowing");
    if (plan !== undefined && isUnplayable(plan) && !narrowsOnRoute) {
      throw stop.control(plan.control, plan.needs);
    }
    // Accounts the owner picks are picked on the page's own account step, which comes before the review is shown.
    const picked = plan !== undefined && !isUnplayable(plan) ? (plan.choice.lists["decision.pickInstances"] ?? []).map(({ stream, instance }) => ({ stream: stream ?? "", instance: instance ?? "" })) : [];
    const picks = picked.length > 0 ? picked : undefined;
    const open = () => documentRefusal ? journey.openReview(location, picks, expected, true) : journey.openReview(location, picks, expected);
    let initial = kit === undefined ? await open() : await openRecovering(kit, open);
    if (documentRefusal && initial.outcome.kind !== "returned" && initial.outcome.finalOrigin !== new URL(location).origin) {
      throw stop.control("owner-review", "The owner entry did not end on its own origin.");
    }
    if (documentRefusal && initial.outcome.kind === "stuck" && initial.outcome.documentStatus !== undefined) {
      const notice = await journey.shownRefusal();
      throw new OwnerPageRefusal("authorization.review", { ...notice, status: initial.outcome.documentStatus }, { documentStatusObserved: true });
    }
    const known = reviewPages.get(location);
    if (initial.outcome.kind === "stuck" && known !== undefined) initial = await journey.openReview(known, picks, expected);
    else if (kit?.parameters.addresses?.reviewEntry !== undefined && initial.outcome.kind === "awaiting-decision") {
      const sessionId = await sessionOfPage(kit, journey, initial.outcome.url).catch(() => undefined);
      if (sessionId !== undefined) reviewPages.set(location, reviewEntryOf(kit, sessionId));
    }
    let opened = initial;
    let finalChoice: FinalChoice | undefined;
    if (kit && choice && plan && !isUnplayable(plan)) {
      const staged = await stageOwnerChoice(kit, journey, initial, plan, choice);
      if (staged) ({ opened, finalChoice } = staged);
    }
    // An owner who changes nothing still decides on the product's last page, when the kit marks one.
    const plain = kit !== undefined && choice === undefined && readsOpenReview(kit) ? await stagePlainReview(kit, journey, initial) : undefined;
    if (plain) ({ opened, finalChoice } = plain);
    if (opened.outcome.kind === "returned") {
      const arrival = opened.arrival;
      if (arrival === undefined) throw stop.control("owner-review", "A listener receipt for the current registered callback.");
      // The product sent this request back to its registered client before any owner decision.
      const answer = new ProductAnswer("authorization.review", {
        status: 302,
        // A callback that also carries a code is not a refusal, whatever else it says.
        body: Object.fromEntries([...arrival].filter(([name]) => name !== "error" || !arrival.has("code"))),
        request: { method: "GET", url: location },
      });
      returnedArrivals.set(answer, arrival);
      throw answer;
    }
    // A narrowing the page has no control for (none drawn, or one it keeps fixed) is made on the product's own review
    // route, when that route takes it: the product's answer to the owner's choice is observed either way.
    if (kit && choice?.streams && choice.expiresAt === undefined && choice.language === undefined && initial.outcome.kind === "awaiting-decision"
      && pageCannotCarryChoice(opened.outcome) && routeCarries(kit.parameters.routes?.reviewRead, "ownerNarrowing")) {
      const sessionId = await sessionOfPage(kit, journey, initial.outcome.url);
      if (sessionId !== undefined) {
        return reviewBySession({ run: kit, sessionId, session: await journey.signedInOwner(), choice }).catch((error: unknown) => {
          // A review the route refused is declined on the same session, so the client's callback is seen.
          if (error instanceof ProductAnswer) refusedReviews.set(location, { sessionId, sourceAlias: undefined });
          throw error;
        });
      }
    }
    if (opened.outcome.kind === "stuck") {
      if (picks !== undefined && picks.length > 1 && opened.outcome.reason.includes(PAGE_TAKES_ONE_CHOICE)) throw new OneAccountPerRequest();
      const refusal = await journey.shownRefusal();
      if (refusal !== undefined) {
        throw new OwnerPageRefusal("authorization.review", refusal);
      }
      throw stop.control(
        finalChoice && plan && !isUnplayable(plan) ? `owner-review.${plan.decision}` : "owner-review",
        `The product's own pages did not open the owner's review: ${opened.outcome.reason}`
      );
    }
    const shown = opened.outcome.captures.at(-1)?.html;
    // The statements the kit's `show` task captured from the final review, when the kit named where they are.
    const disclosure = disclosureDeclaration;
    const statements =
      disclosure === undefined
        ? undefined
        : disclosureStatementsOf(disclosure, opened.outcome.ran.find(({ task }) => task === "show")?.captured, disclosureTemplate);
    // What the page showed (its named regions) and what the product's review route says of the same session. Each is
    // read apart: the page's terms are `shown`, the route's are the `artifact`, and a term the page did not show stays unread.
    const read = readsOpenReview(kit) ? await readOpenReview(
      kit, journey, opened.outcome,
      sourceOfPushedRequest(location, { source: requestedSource, order: requestedOrder }) ?? requestedSource,
      choice?.streams !== undefined && Object.keys(choice.streams).length > 0 ? ownerReviewQuery(choice.streams) : undefined,
      finalChoice,
    ) : undefined;
    const digest = read?.revision;
    if (read?.refusal !== undefined) {
      // The review the owner was refused: the owner's only offered action is to decline it, on the session this page opened.
      refusedReviews.set(location, { sessionId: read.sessionId, sourceAlias: read.sourceAlias });
      throw new ProductAnswer("authorization.review", { status: read.refusal.status, body: read.refusal.body, request: { method: "GET", url: location } });
    }
    // The review route refused the owner's choice with a client error: that answer is the product's refusal of the choice.
    if (finalChoice && !plain && !digest && registeredCode(read?.refusedChoice?.json) !== undefined) {
      refusedReviews.set(location, { sessionId: read!.sessionId, sourceAlias: read!.sourceAlias });
      throw new ProductAnswer("authorization.review", { status: read!.refusedChoice!.status, body: read!.refusedChoice!.json, request: { method: "GET", url: location } });
    }
    // A request for no data (lifecycle recovery) has a last page of its own and no review the route could read; an owner
    // who changes nothing decides on that page, and the case sees that no revision was read.
    if (finalChoice && !plain && !digest) {
      throw stop.control("owner-review", "The final-review command needs reviewRead to return the final review's revision.");
    }
    if (digest !== undefined && digest !== "" && read?.declarationVersion !== undefined) reviewedVersions.set(digest, read.declarationVersion);
    lastReviewedSource = read?.sourceAlias ?? lastReviewedSource;
    if (read?.sourceKind !== undefined) lastReviewedDeclaration = { kind: read.sourceKind, ...(read.declarationVersion !== undefined && { version: read.declarationVersion }) };
    const decideByRoute = kit?.parameters.routes?.reviewDecision;
    let approvedCode: string | undefined;
    const displayFixture = parts.revisions?.displayFixtureSnapshot();
    const lastCapture = opened.outcome.captures.at(-1);
    const previousCapture = opened.outcome.captures.at(-2);
    // Only the final settled show task and revision of this disposable fixture may establish its visible vocabulary.
    const currentPage = shown !== undefined && lastCapture?.task === "show" && lastCapture.phase === "after" &&
      lastCapture.url === opened.outcome.url && previousCapture?.task === "show" && previousCapture.phase === "before" &&
      previousCapture.url === opened.outcome.url && opened.outcome.ran.at(-1)?.task === "show";
    const visibleDisplay = currentPage && displayFixture && displayFixture.declaration_version === read?.declarationVersion
      ? observeDisplayFixture(displayFixture, lastCapture?.visible)
      : undefined;
    // The read's revision and its values are observed together; for these plain requests approval must acknowledge that exact digest.
    const declarationDisplayBinding = async () => {
      if (!visibleDisplay || !approvedCode || !digest || !read?.displayValues) return null;
      const grantId = grantByApprovalCode.get(approvedCode);
      // A redeemed code provides the exact grant; never substitute another grant with a similar page or digest.
      const kept = grantId ? await readRetained(grantId, read.sourceAlias).catch(() => null) : null;
      const record = kept?.record;
      const retainedRevision = record ? text(plainObject(record.evidence).review_digest) : undefined;
      const retained = record && grantId && retainedRevision && (!Object.hasOwn(record, "grant_id") || record.grant_id === grantId)
        ? { revision: retainedRevision, values: retainedDisplayOf(record, kept?.earlier) ?? null }
        : null;
      return pairedDisplayObservation({ approved: true, revision: digest, html: shown, visible: visibleDisplay,
        approvedValues: displayValuesOf(read.displayValues), retained });
    };
    const retainedBinding = async () => {
      const grantId = await grantOfReview(approvedCode, digest, read?.sourceAlias);
      if (!grantId || read?.sourceAlias === undefined || !digest) return null;
      const scoped = bindRetainedOwnerFloor(await retainedRecord(grantId, read.sourceAlias), grantId, digest);
      return scoped === null ? null : {
        provenance: "independent-owner-readback" as const,
        grantId,
        subjectAlias: "owner",
        revision: digest,
        floor: scoped.floor,
        terms: null,
      };
    };
    return {
      artifact: read?.artifact ?? null,
      revision: digest ?? "",
      shown: read?.shown ?? null,
      ...(read?.displayedAccessMode && { displayedAccessMode: read.displayedAccessMode }),
      ...(read?.requesterLinks && { requesterLinks: read.requesterLinks }),
      ...(read?.assetTrace && { assetTrace: read.assetTrace }),
      ...(statements !== undefined && { disclosureStatements: statements }),
      // Declaration wording the owner's steps before this review showed, from their own captures.
      ...(read !== undefined && read.earlierSteps.length > 0 && { earlierSteps: read.earlierSteps }),
      ...(shown !== undefined && { renderedHtml: shown }),
      ...(visibleDisplay && { semanticReview: { declarationText: visibleDisplay.some(({ kind }) => kind !== "source-name") ? "more-shown" as const : "name-only" as const }, declarationDisplayBinding }),
      ...(read?.categoryTexts && { categoryTexts: read.categoryTexts }),
      // The terms the owner's retained consent record keeps for this approval, found through the owner's own routes.
      retained: async () => {
        // The exact approved artifact can bind a persisted read even if the page did not expose the same rendered terms.
        const approved = read?.shown ?? read?.artifact;
        if (kit?.parameters.routes?.grantConsent === undefined || !digest || !approved) return null;
        const grantId = await grantOfReview(approvedCode, digest, read?.sourceAlias);
        if (!grantId) return null;
        const kept = await readRetained(grantId, read?.sourceAlias);
        return retainedTermsOf(plainObject(kept?.record.evidence), digest, approved, kept?.earlier);
      },
      ...(kit?.parameters.routes?.grantConsent !== undefined && {
        retainedBinding,
        // The same readback after the authorization server stopped and started again on its own stored state: the launcher's
        // `restart-server` fault. A launcher that offers no such fault, or a run with no case channel, leaves the case Not run.
        retainedBindingAfterRestart: async () => {
          const channel = caseChannelFromEnv();
          if (channel === undefined) {
            return null;
          }
          // Registered before the stop: the case must hand back a server that answers its owner, so a later case never judges
          // one this case left down. Without a way to prove that, the server is not stopped at all.
          try {
            requireProductRepair();
            await channel.stopProduct();
            await channel.startAgain();
          } catch {
            return null;
          }
          const again = await retainedBinding();
          return again;
        },
        retainedDisplay: async () => {
          const grantId = await grantOfReview(approvedCode, digest, read?.sourceAlias);
          if (!grantId || !digest) return null;
          const kept = await readRetained(grantId, read?.sourceAlias);
          const record = kept?.record ?? null;
          if (bindRetainedOwnerFloor(record, grantId, digest) === null) return null;
          return retainedDisplayOf(record, kept?.earlier) ?? null;
        },
      }),
      // The owner has one tab: a decision waits for a review being opened on it, and no review opens during it.
      finish: (decision, revision) => serialized(reviewChain, async () => {
        const decided =
          // The page sends only the revision it showed. Another revision (a stale one) goes to the product's decision route, as the owner's call.
          read && kit && decideByRoute && read.sessionId !== undefined && digest !== undefined && revision !== "" && revision !== digest
            ? await callRoute(
                decideByRoute,
                { ...baseValues(kit), ...finalChoice?.values, sessionId: read.sessionId, decision: decision === "approve" ? "approve" : "deny", reviewDigest: revision, ...(read.sourceAlias !== undefined && { sourceAlias: read.sourceAlias }) },
                routeContext(kit, await journey.signedInOwner())
              )
            : undefined;
        if (decided !== undefined) {
          const redirect = clientReturnOf(decided);
          return redirect !== undefined
            ? new Response(null, { status: 302, headers: { location: withClientState(redirect, expected?.state ?? CLIENT_REQUEST_STATE) } })
            : new Response(decided.reply.text === "" ? null : decided.reply.text, { status: decided.reply.status, headers: decided.reply.headers });
        }
        if (finalChoice && revision !== undefined && revision !== (digest ?? "")) {
          throw stop.control("owner-review", "The final-review decision needs reviewDecision to carry a different revision.");
        }
        // A narrowing the decision route declares it carries is the owner's call on that route, with the digest the review showed
        // (the product's own page need not have a control for every stream, field or window).
        const narrows = narrowsOnRoute;
        if (!finalChoice && decision === "approve" && narrows && choice?.streams && kit && read && decideByRoute && routeCarries(decideByRoute, "ownerNarrowing") && read.sessionId !== undefined && digest !== undefined) {
          const routed = await callRoute(
            decideByRoute,
            { ...baseValues(kit), sessionId: read.sessionId, decision: "approve", reviewDigest: digest, ownerNarrowing: narrowingByKind(choice.streams), ...(read.sourceAlias !== undefined && { sourceAlias: read.sourceAlias }) },
            routeContext(kit, await journey.signedInOwner())
          );
          const redirect = clientReturnOf(routed);
          // An approval the route took binds its code to this review's digest, like one taken on the page.
          const routedCode = redirect === undefined ? null : URL.parse(redirect)?.searchParams.get("code") ?? null;
          if (routedCode && !URL.parse(redirect as string)?.searchParams.has("error") && routed.reply.status >= 200 && routed.reply.status < 300) approvedCode = routedCode;
          return redirect !== undefined
            ? new Response(null, { status: 302, headers: { location: withClientState(redirect, expected?.state ?? CLIENT_REQUEST_STATE) } })
            : new Response(routed.reply.text === "" ? null : routed.reply.text, { status: routed.reply.status, headers: routed.reply.headers });
        }
        // The owner's choice goes with an approval only: a decline needs no narrowing.
        const taking = !finalChoice && decision === "approve" && plan !== undefined && !isUnplayable(plan) ? plan : undefined;
        // The owner has one tab. When another review was opened on it since, an unchanged request is decided from its first page.
        const deciding = plain && (await journey.reviewStillOpen(opened)) === false ? initial : opened;
        const played = await journey.decideOpenReview(taking?.decision ?? (decision === "approve" ? "approve" : "deny"), deciding, taking?.choice);
        if ((!finalChoice || plain) && played.arrival === undefined && taking === undefined && kit &&
            (pageTookNoDecision(played.outcome) || (played.outcome.kind === "stuck" && (await journey.shownRefusal()) !== undefined))) {
          // The page offered no way to take this decision, or shows a refusal in its place: the owner's call goes to the
          // product's decision route, which answers it. An approval that route still takes is the product's own.
          // The session is the one the review read named, or the one the page's own addresses name now.
          const sessionId = read?.sessionId ?? (opened.outcome.kind === "awaiting-decision" ? await sessionOfPage(kit, journey, opened.outcome.url).catch(() => undefined) : undefined);
          const routed = sessionId === undefined ? undefined : await decideOnRoute(kit, journey, { sessionId, revision: digest, sourceAlias: read?.sourceAlias }, decision === "approve" ? "approve" : "deny");
          if (routed !== undefined) {
            const routedCode = routed.arrival?.get("code");
            if (decision === "approve" && routedCode && !routed.arrival?.has("error") && digest !== undefined && digest !== "" && revision === digest) approvedCode = routedCode;
            if (routed.arrival === undefined && routed.reply.reply.status >= 400 && routed.reply.reply.status < 500) {
              // Page and route both refused the approval. What is left to the owner is the page's own way back to the client,
              // and the client's answer is what that way brings it. A page without one leaves the route's refusal as the answer.
              const left = await journey.decideOpenReview("deny", initial);
              if (left.arrival?.has("error") && left.arrivalUrl !== undefined) return afterOwnerRefusal(new Response(null, { status: 302, headers: { location: left.arrivalUrl } }), routed.reply.reply);
            }
            return routed.arrival
              ? new Response(null, { status: 302, headers: { location: new URL(`${expected?.redirectUri ?? target.redirectUri}?${arrivalFromRoute(routed.arrival, expected?.state ?? CLIENT_REQUEST_STATE)}`).href } })
              : new Response(routed.reply.reply.text === "" ? null : routed.reply.reply.text, { status: routed.reply.reply.status, headers: routed.reply.reply.headers });
          }
        }
        if (played.arrival === undefined) {
          const reason = played.outcome.kind === "stuck" ? played.outcome.reason : "The owner was never sent back to the client";
          // Several accounts picked, and the product's page then refuses the request: that refusal is the product's answer to the pick.
          if (picks !== undefined && picks.length > 1 && played.outcome.kind === "stuck") {
            const refusal = await journey.shownRefusal();
            if (refusal !== undefined) throw new OwnerPageRefusal("authorization.review", refusal);
          }
          if (taking !== undefined) {
            throw stop.control(`owner-review.${taking.decision === "narrow" ? "narrow" : taking.decision}`, `The product's own pages did not take this owner choice: ${reason}`);
          }
          throw stop.control("owner-review", `The product's own pages did not take the owner's decision: ${reason}`);
        }
        const callback = played.arrivalUrl;
        if (callback === undefined) throw stop.control("owner-review", "A listener receipt for the current registered callback.");
        // Only the ordinary owner interaction with a callback actually received by the client binds this approval.
        const code = played.arrival.get("code");
        if (decision === "approve" && digest !== undefined && digest !== "" && revision === digest &&
            !played.arrival.has("error") && code !== null && code !== "") approvedCode = code;
        return new Response(null, { status: 302, headers: { location: callback } });
      }),
    };
  };
  // The product's own admission, over the kit's `declarationDocumentSubmit` route: the exact document a case wrote, and the
  // product's answer to it. The suite's own copy of the seeded declaration is a test input only (it names the presets and
  // views); it is not something the product served back and never stands in for `declarations.read`.
  const submitDocument = parts.run && declarationDocumentMember({ run: parts.run, session: () => journey.signedInOwner() });
  const seeded = parts.selection && "seeded" in parts.selection ? parts.selection.seeded : undefined;
  const pointerProbe = parts.run && declarationPointerProbeFromKit(parts.run, () => journey.client());
  const fetchDeclaration = parts.run && declarationFetchFromKit(parts.run);
  const declarations: AuthorizationFamily["declarations"] | undefined =
    seeded === undefined && submitDocument === undefined && pointerProbe === undefined && fetchDeclaration === undefined
      ? undefined
      : {
          admit: async (document: unknown, protectedResource?: string) => {
            if (submitDocument === undefined || protectedResource !== undefined) {
              throw stop.control("declarations.admit", "A route that submits a declaration document to the product's own admission");
            }
            return admissionClass(await submitDocument(document as Readonly<Record<string, unknown>>));
          },
          ...(submitDocument && { submit: submitDocument }),
          ...(pointerProbe && { pointerProbe }),
          ...(fetchDeclaration && { fetch: fetchDeclaration }),
          ...(submitDocument && parts.run && ((bases: KitRun["bases"]) => ({ servedResource: () => servedResourceOf(bases) }))(parts.run.bases)),
          ...(seeded?.readRetainedDeclaration && { readSelection: seeded.readRetainedDeclaration }),
          // What the product serves back for the fixture source's declaration: the review the owner would be shown names the
          // source's kind and the declaration revision it rests on. The suite reads that review and decides nothing on it.
          // Where the owner is shown a review on the product's page, the declaration it rests on is what that review named: the
          // last review the suite opened. The suite decides nothing on it; a case that reads before any review gets none.
          ...(seeded && !readsByReview(parts.run) && readsOpenReview(parts.run) && {
            read: (sourceId: string, revision: string) =>
              Promise.resolve(
                lastReviewedDeclaration === undefined || (lastReviewedDeclaration.version !== undefined && lastReviewedDeclaration.version !== revision)
                  ? null
                  : { source: { id: sourceId, kind: lastReviewedDeclaration.kind }, ...(lastReviewedDeclaration.version !== undefined && { declaration_version: lastReviewedDeclaration.version }) },
              ),
          }),
          ...(seeded && readsByReview(parts.run) && ((readRun: KitRun) => ({
            read: async (sourceId: string, revision: string) => {
              const client = journey.client();
              const staged = await stageByApi(
                [{ name: SELECTION_FIXTURE.stream, fields: [SELECTION_FIXTURE.floor, SELECTION_FIXTURE.minimum], instanceIds: [] }],
                { clientId: client.id, redirectUri: client.redirectUri, run: readRun, session: await journey.signedInOwner(), sourceId, handlesOf: () => undefined }
              );
              const data = plainObjectOf(plainObjectOf(staged.read.returned.artifact).data);
              const source = plainObjectOf(data.source);
              const version = text(data.source_declaration_version) ?? text(source.declaration_version);
              if (version !== undefined && version !== revision) return null;
              return { source: { id: sourceId, ...(text(source.kind) !== undefined && { kind: text(source.kind) }) }, ...(version !== undefined && { declaration_version: version }) };
            },
          }))(parts.run)),
          ...(seeded && {
            input: (sourceId: string, revision: string) =>
              Promise.resolve(sourceId === seeded.sourceId && revision === seeded.declaration.declaration_version ? seeded.declaration : null),
          }),
        };
  const narrowing = parts.run ? narrowingFromKit(parts.run) : undefined;
  // AS-13c: the companion resource server is the co-located query base; the view is the first current view the
  // owner's own stream metadata names, and the owner credential is minted for the seeded source (the signed
  // adapter's openClientView, ported generically: no product names, view read from the product, not declared).
  const clientViewRun = parts.run;
  const openClientView =
    seeded && clientViewRun && parts.clientViewQueryBase
      ? async () => {
          const meta = await seeded.streamMetadata(SELECTION_FIXTURE.stream);
          const views = Array.isArray(meta?.views) ? meta.views : [];
          const view = clientViewIdOf(views, clientViewRun.parameters.clientView);
          const context = routeContext(clientViewRun);
          const sourceAlias = clientViewRun.parameters.sourceAliases?.[seeded.sourceId];
          const ownerToken = context.mintOwnerToken
            ? await context.mintOwnerToken(sourceAlias ? { sourceAlias } : {})
            : context.credentials.owner;
          if (typeof view !== "string" || !ownerToken) {
            const missing = typeof view === "string" ? "no owner token for the seeded source" : `no published current view with fields (${views.length} views in the stream metadata)`;
            throw stop.control("openClientView", `A companion Resource Server that trusts the assessed issuer and serves a published current view: ${missing}`);
          }
          const ownerQuery = ownerReadScopeOf(clientViewRun, seeded.sourceId, sourceAlias ?? seeded.sourceId);
          return { queryBase: parts.clientViewQueryBase as string, ownerToken, ownerQuery, view, close: async () => {} };
        }
      : undefined;
  return {
    kind: "authorization",
    ...(narrowing && { narrowing }),
    ...(openClientView && { openClientView }),
    limits: [
      "The suite sent each request itself and played the owner in its own browser on the product's pages. The redirect to the client is the one the suite's listener received.",
    ],
    client: target,
    ...(parts.companionAuthorization && { companionAuthorization: parts.companionAuthorization }),
    ...(parts.otherClient && { otherClient: parts.otherClient }),
    ...(parts.hostedClients && { hostedClients: parts.hostedClients }),
    ...((parts.eligibility || parts.revisions) && {
      beforeCase: async () => {
        await parts.revisions?.restore();
        await parts.eligibility?.restore();
      },
    }),
    // The family reads the product's introspection answer itself, not the exchange wrapper around it.
    ...(parts.introspect && { introspect: async (token: string) => (await (parts.introspect as NonNullable<typeof parts.introspect>)(token)).body }),
    controls: {
      ...(seeded && declarationControls(seeded.streamMetadata)),
      ...(parts.run?.parameters.identityClients !== undefined && { identityClient: identityClientMember(parts.run.parameters.identityClients, target) }),
      ...parts.eligibility?.controls,
      ...parts.revisions?.controls,
      ...(parts.persistedState && { loadAuthorizationState: parts.persistedState }),
      ...(parts.missingBinding && { loadStateMissingBindingFact: parts.missingBinding }),
      ...(parts.storedGrantFault && { storeGrantOutsideContract: parts.storedGrantFault }),
    },
    // A product that says its clients start at the authorization endpoint is asked there; PAR is then judged by the cases about it.
    ...(parts.entryFlow === "authorization-code" && { authorizationEntry: "direct" as const }),
    ...(typeof reviewedRevisionPath === "string" && { reviewedRevisionPath }),
    ...(reviewsByRoutes(parts.run) ? { ownerFollowsPushedRequest: true as const } : { bindsBrowserCallback: true as const }),
    ...(parts.ownerLanguageUnsupported && { ownerLanguagePreference: "unsupported" as const }),
    metadataUrl: parts.metadataUrl,
    ...(typeof journey.metadataObservation === "function" && { metadataObservation: () => journey.metadataObservation() }),
    ...(parts.run && ((run: KitRun) => ({
      resolveMetadataEndpoint: (address: string, member: string) => declaredEndpoint(address, routeContext(run).origins, member),
    }))(parts.run)),
    declarationSnapshot: parts.revisions?.declarationSnapshot ?? parts.declarationSnapshot ?? (() => initialDeclarationSnapshot),
    ...(parts.run?.bases.as !== undefined && { metadataIssuer: parts.run.bases.as }),
    ...(declarations !== undefined && { declarations }),
    // Whose state the acceptance of the fixture source's declaration is, as the product states it (parameters.declarationAcceptance).
    ...(parts.run?.parameters.declarationAcceptance && { declarationAcceptance: parts.run.parameters.declarationAcceptance }),
    ...(parts.run?.parameters.privacyStatusChannels && { privacyStatusChannels: parts.run.parameters.privacyStatusChannels }),
    ...(statusChannels && { observePrivacyStatus: statusChannels.observe }),
    request,
    review,
    // The owner's follow-up to a review the product refused: declining it, on the same session, so the client's callback is seen.
    ...(kit0 !== undefined && {
      observeReviewEntry: async (entered: string, expected?: OwnerCallbackExpectation) => {
        const location = pageToReturnTo(entered);
        const refused = refusedReviews.get(location);
        if (refused === undefined) {
          try {
            return await review(location, undefined, expected);
          } catch (error) {
            // Core 1222 keeps invalid_authorization_details for details that are invalid in public, and Core 1218 lets the
            // server say so after sign-in: the callback is the final answer to the request, judged like one sent before sign-in.
            const arrival = error instanceof ProductAnswer ? returnedArrivals.get(error) : undefined;
            if (arrival !== undefined && !arrival.has("code") && arrival.getAll("error").join() === "invalid_authorization_details") {
              return new Response(null, { status: 302, headers: { location: new URL(`${expected?.redirectUri ?? target.redirectUri}?${arrival}`).href } });
            }
            if (arrival !== undefined && !arrival.has("code") && arrival.getAll("error").includes("access_denied")) {
              const callback = new URL(expected?.redirectUri ?? target.redirectUri);
              callback.search = arrival.toString();
              // Preserve the listener's parameters for the suite's exact state and cardinality checks.
              return new Response(null, { status: 302, headers: { location: callback.href } });
            }
            if (refusedReviews.has(location) && kit0.parameters.routes?.reviewDecision === undefined) {
              throw stop.control(
                "owner-review",
                "A kit declaration for parameters.routes.reviewDecision that lets the suite decline the refused review on the same owner session."
              );
            }
            throw error;
          }
        }
        refusedReviews.delete(location);
        if (kit0.parameters.routes?.reviewDecision === undefined) {
          throw stop.control(
            "owner-review",
            "A kit declaration for parameters.routes.reviewDecision that lets the suite decline the refused review on the same owner session."
          );
        }
        const routed = await decideOnRoute(kit0, journey, { sessionId: refused.sessionId, revision: undefined, sourceAlias: refused.sourceAlias }, "deny");
        // The route's address may leave the client's state off; it is the one the client's request carried (arrivalFromRoute).
        const arrival = arrivalFromRoute(routed?.arrival, expected?.state ?? CLIENT_REQUEST_STATE);
        if (arrival === undefined) return null;
        return new Response(null, { status: 302, headers: { location: new URL(`${expected?.redirectUri ?? target.redirectUri}?${arrival}`).href } });
      },
    }),
    // A client's token and the owner's source-wide credential each read the fixture stream's records on the product's resource
    // address, so the review's connection and the grant's client handle for it can be compared by what they read.
    // A product with one owner bearer for every source reads with that bearer and the kit's `ownerReadScope`.
    ...(clientViewRun !== undefined && parts.clientViewQueryBase !== undefined && clientViewRun.parameters.routes?.ownerTokenMint === undefined && clientViewRun.parameters.identities?.owner?.presentation?.kind === "bearer" && {
      instanceRecords: {
        client: (token: string, stream: string) =>
          fetch(`${parts.clientViewQueryBase}/streams/${encodeURIComponent(stream)}/records`, { headers: { authorization: `Bearer ${token}` } }),
        owner: (stream: string) => {
          const scope = new URLSearchParams(ownerReadScopeOf(clientViewRun, SELECTION_FIXTURE.source, sourceAliasOf(clientViewRun, SELECTION_FIXTURE.source)));
          return fetch(`${parts.clientViewQueryBase}/streams/${encodeURIComponent(stream)}/records?${scope}`, {
            headers: { authorization: `Bearer ${routeContext(clientViewRun).credentials.owner ?? ""}` },
          });
        },
      },
    }),
    ...(parts.run?.parameters.addresses?.streamRecords !== undefined && parts.run.parameters.routes?.ownerTokenMint !== undefined && {
      instanceRecords: {
        client: (token: string, stream: string) =>
          fetch(streamRecordsUrl(parts.run as KitRun, stream), { headers: { authorization: `Bearer ${token}` } }),
        owner: async (stream: string) => {
          const run = parts.run as KitRun;
          const alias = sourceAliasOf(run, SELECTION_FIXTURE.source);
          const token = await mintedOwner(run, routeContext(run, await journey.signedInOwner()), { ...baseValues(run), source: SELECTION_FIXTURE.source, sourceAlias: alias })?.reader();
          return fetch(streamRecordsUrl(run, stream), { headers: { authorization: `Bearer ${token ?? ""}` } });
        },
      },
    }),
    ...(parts.run?.parameters.routes?.grantConsent !== undefined && {
      declarationSnapshots: async (grantId: string, reviewDigest: string) => {
        const evidence = plainObject(plainObject(await retainedRecord(grantId, lastReviewedSource)).evidence);
        const declaration = plainObject(evidence.declaration);
        const [sourceId, version, digest, retainedReview] = [text(declaration.source_id), text(declaration.version), text(declaration.digest), text(evidence.review_digest)];
        if (sourceId === undefined || version === undefined || digest === undefined || retainedReview === undefined) return null;
        return { grant: { sourceId, version, digest, reviewDigest: retainedReview }, resolution: { reviewDigest, version: reviewedVersions.get(reviewDigest) ?? null } };
      },
    }),
    // The representative sessions are kit actors the suite may send the decision as: the grantor has authority over the
    // owner's request, the second owner has none. Both need an identity in the kit.
    ...(reviewsByRoutes(parts.run) &&
      parts.run.parameters.identities?.grantor &&
      parts.run.parameters.identities.secondOwner && {
        representativeSessions: { authorized: ["grantor"], unauthorized: "secondOwner" },
      }),
    ...(reviewsByRoutes(parts.run) && {
      playedEntry: {
        exchangeOf: (response: Response) => played.get(response)?.played,
        sentParameters: (response: Response) => played.get(response)?.sent,
        missing: "A client-reachable authorization entry: the product's advertised authorization_endpoint serves no client request, so the suite played the step on the kit's authorizeRequest route",
      },
    }),
  };
}

/** The authorization family comes from the suite, not the kit, when the run says so (the per-family switch). */
export function suiteBuildsAuthorizationFamily(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PDPP_CONFORMANCE_SUITE_AUTHORIZATION === "suite";
}

/**
 * A sign-in redirect names the page it returns to (`/login?next=<path>`). The owner's browser is already signed in, so the
 * review is the page it names, not the sign-in page: the same address on the same origin, or the address given unchanged.
 */
export function pageToReturnTo(location: string): string {
  const url = URL.parse(location);
  const back = url === null ? null : (["next", "returnTo", "return_to", "redirect_to"] as const).map((name) => url.searchParams.get(name)).find((value) => value !== null && value !== "");
  const target = url === null || back === null || back === undefined ? null : URL.parse(back, url);
  return url !== null && target !== null && target.origin === url.origin ? target.href : location;
}

/** The view AS-13c reads: the first current view with fields in the stream metadata, else the id the kit declares. */
export function clientViewIdOf(views: readonly unknown[], declared?: string): string | undefined {
  const named = views
    .map((entry) => plainObjectOf(entry))
    .find((entry) => typeof entry.id === "string" && Array.isArray(entry.fields) && entry.fields.length > 0)?.id;
  return typeof named === "string" ? named : declared;
}

/** The kit's `addresses.streamRecords` for one stream, its bases filled in. Offered only when the kit declares it. */
export function streamRecordsUrl(run: KitRun, stream: string): string {
  const template = run.parameters.addresses?.streamRecords ?? "";
  return template.replace("{stream}", encodeURIComponent(stream)).replace(/\{(\w+)\}/gu, (whole, name: string) => run.bases[name] ?? whole);
}
