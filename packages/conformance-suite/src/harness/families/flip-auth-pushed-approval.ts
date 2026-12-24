// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Grants for a product that takes the client's request by push (RFC 9126, flow `pushed-authorization-request`) and whose
// owner decides on the product's own consent page. The suite, as the client, pushes the request on the kit's
// `pushedRequest` route and sends the owner's browser to the `consentEntry` address with the reference the product gave.
// The owner opens the review on the product's page (page tasks `sign-in`, `show`). The suite then reads the same review on
// the kit's `reviewRead` route and compares it with the request, exactly as in the api-approval flow; the owner decides on
// the page (page task `approve` or `deny`); the suite redeems the code its listener received with PKCE.
//
// The session the page opened is found by the kit's `reviewEntry` address (with {sessionId}): either the page's own
// location, or an address the page itself fetched. Nothing here plays the owner's decision on a route unless a case asks
// for a decision the page cannot send (a review revision the page never showed); that one goes to `reviewDecision`, and
// only when the kit declares it.
//
// The grant members are the api-approval members over this staging (journey/api-approval-members.ts,
// `approvalMembersOver`), so every member a case reads is built the same way for both entries.

import { createHash, randomBytes } from "node:crypto";
import type { CapturedRegion, OwnerDecision, PageDecision } from "../browser/owner-pages.ts";
import { CaseStop, stop } from "../case-stop.ts";
import { historyNotCurrent, reestablishHistory } from "../kit/history-recovery.ts";
import { publishedBody, publishedFailure, textClass } from "../published-failure.ts";
import type { ResourceStreamSelection } from "./resources.ts";
import type { ClientProof } from "../kit/client-proof.ts";
import { baseValues, heldConfidentialClient, type KitRun, routeContext } from "../kit/kit-config.ts";
import { jsonObjectOf, mappedText, plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, kitFault, type RouteReply } from "../kit/route-template.ts";
import { ProductAnswer } from "../product-answer.ts";
import { OwnerPageRefusal, type OwnerPageNotice } from "../owner-page-notice.ts";
import { type ApiApprovalMemberParts, type ApiApprovalMembers, approvalMembersOver } from "../journey/api-approval-members.ts";
import { type ApiDecision, type DecideOptions, type ApiRequestTerms, type ApiStage, productSourceId, redeemCode, sourceAliasOf, requestDetails, reviewDifference, unredeemed } from "../journey/api-approval.ts";
import { sessionOfLocation } from "../journey/api-approval-entry.ts";
import { grantedHandles, type InstancePick, type OpenedReview, type OwnerCallbackExpectation, type OwnerPageChoice } from "../journey/authorization-journey.ts";
import { pushedStartUrl } from "../journey/pushed-request.ts";
import type { Evidence } from "../../report/result.ts";

/**
 * The owner's browser, as the authorization journey keeps it (journey/authorization-journey.ts satisfies this). One owner
 * at a time: the journey queues every call.
 */
export interface PushedOwner {
  client(): { readonly id: string; readonly redirectUri: string };
  /** The kit's second client (`client2`), when the run registered one that the owner's browser can be sent back to. */
  otherClient?(): { readonly id: string; readonly redirectUri: string } | undefined;
  /** A client of one case's own (PRIVATE_CLIENT_PREFIX + a key no other case uses), when the run registers clients by document. */
  privateClient?(key: string): { readonly id: string; readonly redirectUri: string } | undefined;
  /** The endpoint the product's metadata names; read only when the kit declares no `consentEntry`. */
  authorizationEndpoint(): string;
  ownerSession(): Promise<{ readonly cookie: string; readonly origin: string } | undefined>;
  openReview(location: string, instancePicks?: readonly InstancePick[], callback?: OwnerCallbackExpectation): Promise<OpenedReview>;
  /** Make the choice on the open review and stop at the final review, when the kit's page task marks one. */
  stageFinalReview(opened: OpenedReview, task: PageDecision, choice: OwnerPageChoice): Promise<OpenedReview>;
  /** Whether the owner's one tab still shows this review. Optional: without it the tab is taken to be there. */
  reviewStillOpen?(opened: OpenedReview): Promise<boolean>;
  decideOpenReview(
    decision: OwnerDecision | PageDecision,
    opened: OpenedReview,
    choice?: OwnerPageChoice,
    options?: { readonly observeProductReturn?: boolean }
  ): Promise<Pick<OpenedReview, "outcome" | "arrival" | "arrivalUrl"> & { readonly beforeDecision?: true }>;
  lastArrival(): URLSearchParams | undefined;
  shownRefusal(): Promise<OwnerPageNotice | Readonly<Record<string, unknown>> | undefined>;
  /**
   * The addresses the owner's page fetched since it last loaded, oldest first (the browser's resource timing). Optional:
   * a journey without it finds the session only by the page's own location.
   */
  pageAddresses?(): Promise<readonly string[]>;
  /** Every address that page requested since it loaded, and whether the record is whole. Optional: without it no asset trace is made. */
  pageAssets?(): Promise<{ readonly complete: boolean; readonly requestedUrls: readonly string[] }>;
  /** What the page the owner is on says, shortened, for a stop that names the page. */
  pageWords?(): Promise<string>;
  /** Which of these values the page the owner is on shows in its text. Optional: only the count and choice are used, never published. */
  valuesShown?(values: readonly string[]): Promise<readonly string[]>;
  /** Read one region of the page the owner is on (the open review). Optional: without it a stream's row is not read. */
  readRegion?(selector: string): Promise<CapturedRegion>;
}

export interface PushStageOptions {
  readonly run: KitRun;
  readonly owner: PushedOwner;
  readonly sourceId: string;
  readonly terms?: ApiRequestTerms;
  readonly values?: Readonly<Record<string, unknown>>;
  /** What the review must show, when the owner's choice changes it from the request. Defaults to the request. */
  readonly shows?: readonly ResourceStreamSelection[];
  /** The instance a stream that names none asks for (PushedApprovalParts.ownerInstance). */
  readonly instanceId?: string;
  /** The client that asks, when it is not the journey's own. */
  readonly client?: RequestingClient;
  /** The kit identity that approves (`GrantRequest.owner`); a second owner's own session reads and decides. */
  readonly ownerIdentity?: "owner" | "secondOwner";
}

/** A client name that asks for a client no other case holds grants on. */
export const PRIVATE_CLIENT_PREFIX = "private:";

/** The client that asks. A confidential client also proves itself, afresh on each request it sends for itself. */
export interface RequestingClient {
  readonly authenticate?: () => ClientProof;
  readonly id: string;
  readonly redirectUri: string;
}

/**
 * The client a request names: the journey's own, or the kit's second client. A name no run can ask as, or a second client
 * the run did not register for the owner's browser to return to, stops the case naming the client.
 */
export function clientByName(
  owner: Pick<PushedOwner, "client" | "otherClient" | "privateClient">,
  name: string | undefined,
  run?: KitRun
): RequestingClient {
  if (name === undefined || name === "client") return owner.client();
  if (name.startsWith(PRIVATE_CLIENT_PREFIX)) {
    const own = owner.privateClient?.(name);
    if (own === undefined) throw stop.control("clients.client2", "A document host to register a client of the case's own by metadata document");
    return own;
  }
  if (name === "confidential") {
    // The kit's confidential client is registered by the product that started with its secret: until then the run holds none.
    const held = run && heldConfidentialClient(run);
    if (held === undefined) {
      throw stop.control("clients.confidential", "The kit's confidential client (parameters.clients[confidential] and its secret), which the product registers when it starts with the confidentialClient configuration");
    }
    // The owner's browser returns to the suite's one listener, whose address every client of the kit registers.
    return { id: held.clientId, redirectUri: owner.client().redirectUri, authenticate: held.authenticate };
  }
  const other = name === "client2" ? owner.otherClient?.() : undefined;
  // Any other client the kit registered before the run (parameters.clients, `preregistered`) returns to the suite's one listener, like the confidential one.
  const registered = other === undefined && name !== "client2" ? run?.parameters.clients?.find((client) => client.name === name && client.registration === "preregistered") : undefined;
  if (registered?.clientId !== undefined) {
    return { id: registered.clientId, redirectUri: owner.client().redirectUri };
  }
  if (other === undefined) {
    throw stop.control("clients.client2", `The suite's second client app (parameters.clients[${name}]), registered so that the owner's browser can be sent back to the suite's listener`);
  }
  return other;
}

/** The session the owner's page opened, by the kit's `reviewEntry` address: the newest address the page fetched, then its location. */
export async function sessionOfPage(run: KitRun, owner: Pick<PushedOwner, "pageAddresses">, location: string, patientMs = 0): Promise<string | undefined> {
  // A page shows its first screen before it reads its review, so a caller that has just seen the screen may ask again for a while.
  const until = Date.now() + patientMs;
  for (;;) {
    const fetched = [...((await owner.pageAddresses?.()) ?? [])].reverse();
    for (const address of [...fetched, location]) {
      const found = sessionOfLocation(run, address, location);
      if (found !== undefined) return found;
    }
    if (Date.now() >= until) return undefined;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** What the product showed instead of a review: its refusal of the request, or the kit's page tasks not reaching the review. */
async function notReviewed(owner: PushedOwner, { outcome, arrival }: Pick<OpenedReview, "outcome" | "arrival">): Promise<never> {
  if (outcome.kind === "returned" && arrival !== undefined) {
    // Only this request's own captured return can answer for the push.
    throw new ProductAnswer("issueGrant", { status: 302, body: { error: arrival?.get("error") ?? "no_code", ...(arrival?.get("error_description") && { error_description: arrival.get("error_description") }) } });
  }
  const refusal = await owner.shownRefusal();
  if (refusal !== undefined) {
    throw new OwnerPageRefusal("issueGrant", refusal);
  }
  const reason = outcome.kind === "stuck" ? outcome.reason : "the page asked for a decision before it showed a review";
  throw kitFault("pages", `page tasks did not open the owner's review of the pushed request on the product's own page: ${reason} (browser ended on ${outcome.finalOrigin}).`);
}

/**
 * Push one request as the client, open the owner's review on the product's page, read the same review on the kit's route
 * and compare it with the request, then stop before any decision. The review must show what was asked; a review that shows
 * something else is the product's answer and no decision is taken on it.
 */
export async function stageByPush(asked: readonly ResourceStreamSelection[], options: PushStageOptions): Promise<ApiStage> {
  try {
    return await stageByPushOnce(asked, options);
  } catch (error) {
    // A product restored from a backup refuses the owner's pages until the owner re-establishes its history: the owner's
    // declared recovery, then the same request once more. A product whose history is current has nothing to recover.
    if (error instanceof CaseStop && !(error instanceof OwnerPageRefusal) && (await historyNotCurrent(options.run)) && (await reestablishHistory(options.run))) {
      return await stageByPushOnce(asked, options);
    }
    throw error;
  }
}

/** Keep an already observed redacted push on a page stop, not on a product refusal or another error. */
export function withObservedPush(error: unknown, evidence?: Evidence): unknown {
  return evidence && error instanceof CaseStop && error.outcome.reason.code === "control:kit.pages" && !error.exchange
    ? new CaseStop(error.outcome, { exchange: evidence })
    : error;
}

async function stageByPushOnce(asked: readonly ResourceStreamSelection[], options: PushStageOptions): Promise<ApiStage> {
  const { run, owner, sourceId } = options;
  const selection = namingInstance(asked, options.instanceId);
  const { reviewRead, reviewDecision, tokenExchange } = run.parameters.routes ?? {};
  if (!tokenExchange) {
    throw stop.control("owner-review", "the route tokenExchange, on which the client redeems the code the owner's approval sent it");
  }
  if (!reviewRead) {
    // Nobody read what the owner would approve, so no grant is credited for it (the same bar as the api-approval flow).
    throw stop.control("owner-review", "a review the suite can read and compare with the request (route reviewRead, returning streams and source)");
  }
  const client: RequestingClient = options.client ?? owner.client();
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(12).toString("base64url");
  const sourceAlias = sourceAliasOf(run, sourceId);
  const wireSource = productSourceId(run, sourceId);
  const details = requestDetails(selection, wireSource, options.terms);
  const codeChallenge = createHash("sha256").update(verifier).digest("base64url");
  const base = {
    ...options.values,
    ...baseValues(run),
    clientId: client.id,
    ...(client.authenticate !== undefined && { clientAuthentication: client.authenticate }),
    redirectUri: client.redirectUri,
    state,
    sourceId,
    sourceAlias,
    responseType: "code",
    authorizationDetails: details,
    authorizationDetailsJson: JSON.stringify(details),
    codeChallenge,
    codeChallengeMethod: "S256",
  };

  let pushedEvidence: Evidence | undefined;
  const startUrl = await pushedStartUrl({
    onPushed: ({ evidence }) => { pushedEvidence = evidence; },
    authorizeUrl: run.parameters.addresses?.consentEntry === undefined ? owner.authorizationEndpoint() : "",
    authorizationDetails: details,
    clientId: client.id,
    codeChallenge,
    redirectUri: client.redirectUri,
    run,
    state,
  });
  // When the product holds several instances (instanceId given), its page may ask the owner to pick the
  // accounts to share before showing the review, as the plain grant flow already handles via
  // unnamedInstancePicks. Offer the instance each stream names (namingInstance filled the unnamed ones).
  const instancePicks: readonly InstancePick[] | undefined =
    options.instanceId === undefined ? undefined : selection.flatMap((stream) => stream.instanceIds.map((instance) => ({ stream: stream.name, instance })));
  const opened = await owner.openReview(startUrl, instancePicks, { state, redirectUri: client.redirectUri }).catch((error: unknown) => {
    throw withObservedPush(error, pushedEvidence);
  });
  if (opened.outcome.kind !== "awaiting-decision") {
    return notReviewed(owner, opened).catch((error: unknown) => {
      throw withObservedPush(error, pushedEvidence);
    });
  }
  const sessionId = await sessionOfPage(run, owner, opened.outcome.url);
  if (sessionId === undefined) {
    throw stop.control(
      "owner-review",
      'the session the product\'s page opened for the pushed request, named by the kit\'s "reviewEntry" address (the page\'s location or an address the page fetched)'
    );
  }
  const session = await owner.ownerSession();
  // A second owner's grant is read and decided with that owner's own session: the routes are sent as that actor
  // (routeContext presents its declared cookie), never with the run owner's session or browser decision.
  const secondOwner = options.ownerIdentity === "secondOwner";
  if (secondOwner && run.parameters.identities?.secondOwner === undefined) {
    throw stop.control("identities.secondOwner", "A second separately provisioned owner (parameters.identities.secondOwner)");
  }
  const read = await callRoute(secondOwner ? { ...reviewRead, as: "secondOwner" as const } : reviewRead, { ...base, sessionId }, routeContext(run, secondOwner ? undefined : session));
  jsonObjectOf(read.reply, "reviewRead");
  const listed = read.returned.streams;
  const reviewedSource = text(read.returned.source);
  const reviewed = Array.isArray(listed) && listed.length > 0 && listed.every((item) => text(plainObject(item).name) !== undefined) ? listed.map(plainObject) : undefined;
  if (reviewed === undefined || reviewedSource === undefined) {
    throw kitFault("returns", "mapping for route reviewRead found no non-empty list of named streams, or no source, in the product's well-formed reply. Fix the JSON paths; the suite does not guess.");
  }
  const { differs, unreadable } = reviewDifference(reviewed, reviewedSource, options.shows ?? selection, [wireSource, sourceAlias]);
  if (unreadable !== undefined) {
    throw stop.control("owner-review", `a review that shows ${unreadable}, as the request names it`);
  }
  if (differs !== undefined) {
    throw new ProductAnswer("reviewMismatch", { status: read.reply.status, body: { differs } });
  }
  const reviewDigest = text(read.returned.reviewDigest);

  /** The client's arrival after the owner's decision: the product's own redirect, read for its state, code or error. */
  const arrived = async (arrival: URLSearchParams, decision: "approve" | "deny", decideOptions: DecideOptions = {}, grantId?: string): Promise<ApiDecision> => {
    const echoed = arrival.get("state");
    if (echoed !== state) {
      throw new ProductAnswer("authorizationState", { status: 302, body: { stateEchoed: echoed === null ? "absent" : false } });
    }
    const code = arrival.get("code");
    const error = arrival.get("error");
    if (code === null || error !== null) {
      const description = arrival.get("error_description");
      if (decision === "deny" && error === null) {
        throw new ProductAnswer("denyDecision", { status: 302, body: { error: null } });
      }
      return { kind: "refused", error: error ?? "no_code", ...(description && { description }) };
    }
    if (decision === "deny") {
      // A denial that sent a code is the product issuing what the owner refused.
      throw new ProductAnswer("denyDecision", { status: 302, body: { codeIssued: true } });
    }
    if (decideOptions.withhold) {
      return unredeemed({ run, base, code, verifier, context: routeContext(run) }, grantId);
    }
    return redeemCode({ run, base, code, verifier, selection, handlesOf: grantedHandles, context: routeContext(run), ...(decideOptions.proveVerifier && { proveVerifier: true }) });
  };

  const decide = async (decision: "approve" | "deny", digest?: string | null, decideOptions: DecideOptions = {}): Promise<ApiDecision> => {
    // A withheld approval goes by the decision route when the kit has one: its answer can name the grant the approval created,
    // which the owner's page does not tell the client.
    const unshown = secondOwner || digest === null || (digest !== undefined && digest !== reviewDigest) || (decideOptions.withhold === true && reviewDecision !== undefined);
    if (unshown) {
      // The page sends only the revision it showed. A case that asks for another goes to the product's decision route.
      if (!reviewDecision) {
        throw stop.control("owner-review", "a decision route (reviewDecision) to send a review revision the owner's page did not show");
      }
      // No digest asked for means the review's own: a withheld approval still carries what the owner read. Only null sends none.
      const sentDigest = digest === undefined ? reviewDigest : digest;
      const decided: RouteReply = await callRoute(secondOwner ? { ...reviewDecision, as: "secondOwner" as const } : reviewDecision, { ...base, sessionId, decision, ...(sentDigest !== null && sentDigest !== undefined && { reviewDigest: sentDigest }) }, routeContext(run, secondOwner ? undefined : session));
      if (decided.reply.status >= 400 && decided.reply.status < 500) return { kind: "approval-refused", decided };
      const location = text(decided.returned.redirectUri) ?? text(plainObject(decided.reply.json).redirect_uri);
      const named = text(decided.returned.grantId) ?? text(plainObject(decided.reply.json).grant_id);
      if (location === undefined) {
        jsonObjectOf(decided.reply, "issueGrant");
        return arrived(new URLSearchParams({ state, code: mappedText(decided.returned, "code", "reviewDecision") }), decision, decideOptions, named);
      }
      // The decision route's own redirect names the code and not the client's state, which only the owner's page carries
      // back: the suite's state stands for it, as when the route names no redirect at all.
      const arrival = new URL(location).searchParams;
      if (!arrival.has("state")) arrival.set("state", state);
      return arrived(arrival, decision, decideOptions, named);
    }
    const played = await owner.decideOpenReview(decision, opened);
    if (played.arrival === undefined) {
      return notReviewed(owner, played);
    }
    return arrived(played.arrival, decision, decideOptions);
  };

  return { sessionId, read, ...(reviewDigest !== undefined && { reviewDigest }), decide };
}

/** A stream that names no instance asks for `instanceId`, when there is one; other streams are sent as asked. */
export function namingInstance(selection: readonly ResourceStreamSelection[], instanceId: string | undefined): readonly ResourceStreamSelection[] {
  if (instanceId === undefined) return selection;
  return selection.map((stream) => (stream.instanceIds.length === 0 ? { ...stream, instanceIds: [instanceId] } : stream));
}

/** What the members need: the run, the owner's browser (the run's one authorization journey) and the seeded source. */
export interface PushedApprovalParts {
  readonly run: KitRun;
  readonly owner: () => Promise<PushedOwner>;
  readonly sourceId: () => Promise<string>;
  /**
   * The instance a grant asks for when the case names none, given when the product holds more than one: a request that
   * names none leaves the owner to pick among the connected instances, a page the cases have no task for.
   */
  readonly ownerInstance?: () => Promise<string>;
  /** The run's launcher stored-grant fault, for the grant at a chosen schema version (see approvalMembersOver). */
  readonly storedFault?: ApiApprovalMemberParts["storedFault"];
  /** The owner's own listing row for one grant (the kit's `ownerGrants` route): a read, which is the stored grant a case reads. */
  readonly ownerGrantRow?: ApiApprovalMemberParts["ownerGrantRow"];
}

/** The grant members for a pushed-request entry, or undefined when the kit's entry is not that flow or lacks its routes. */
export function pushedApprovalMembers(parts: PushedApprovalParts): ApiApprovalMembers | undefined {
  const { run } = parts;
  const routes = run.parameters.routes ?? {};
  if (run.parameters.authorizationEntry?.flow !== "pushed-authorization-request" || !(routes.pushedRequest && routes.reviewRead && routes.tokenExchange)) {
    return undefined;
  }
  return approvalMembersOver({
    run,
    client: async (name) => clientByName(await parts.owner(), name, run),
    requestRoute: routes.pushedRequest,
    tokenExchange: routes.tokenExchange,
    ...(parts.storedFault && { storedFault: parts.storedFault }),
    ...(parts.ownerGrantRow && { ownerGrantRow: parts.ownerGrantRow }),
    sourceId: parts.sourceId,
    stage: async ({ selection, terms, values, client, owner: ownerIdentity }) =>
      stageByPush(selection, {
        run,
        client,
        owner: await parts.owner(),
        ...(ownerIdentity !== undefined && { ownerIdentity }),
        sourceId: await parts.sourceId(),
        terms,
        ...(values && { values }),
        // The instance to name is the run owner's own; another owner's request names none, so their review offers theirs.
        ...(ownerIdentity !== "secondOwner" && parts.ownerInstance && { instanceId: await parts.ownerInstance() }),
      }),
  });
}

/** The kit's review route read for the session a refused page names: its status and body, short, for a stop's text. */
export async function refusedReviewNote(run: KitRun, owner: PushedOwner, location: string): Promise<string> {
  const route = run.parameters.routes?.reviewRead;
  if (route === undefined) return "no reviewRead route";
  const sessionId = await sessionOfPage(run, owner, location, 3000).catch(() => undefined);
  if (sessionId === undefined) return "the review page named no session";
  const read = await callRoute(route, { ...baseValues(run), sessionId }, routeContext(run, await owner.ownerSession())).catch((error: unknown) => error);
  if (read instanceof Error) return `unreadable (${publishedFailure(read)})`;
  const answered = read as { readonly reply: { readonly status: number; readonly json?: unknown } };
  return `HTTP ${answered.reply.status} ${publishedBody("the review response body", answered.reply.json)}`;
}
