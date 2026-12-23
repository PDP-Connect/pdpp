// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Get one grant for a product whose owner approves through its own routes, with no page (adapter contract: slot
// `owner-review`, form `route`). The suite starts the request as the client, reads the review the owner would be shown
// and compares it with the request, takes the owner's decision on the product's own decision route, and redeems the code
// with PKCE. The suite sends every route as the actor its rules name (kit/route-rules.ts) and judges only what the
// product's own replies say: the review, the decision, the token reply's token and grant id.
//
// A review the suite cannot read is not approved: the case stops as "not run" with that reason. The page flow cannot be
// approved without a page that shows the request; this flow is held to the same bar.

import { createHash, randomBytes } from "node:crypto";
import { stop } from "../case-stop.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import type { ResourceGrant, ResourceStreamSelection } from "../families/resources.ts";
import { baseValues, type KitRun, routeContext } from "../kit/kit-config.ts";
import { jsonObjectOf, mappedText, plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, kitFault, type RouteContext, type RouteReply } from "../kit/route-template.ts";
import { requestUrlOnWire } from "../http.ts";
import { compareConsentTimes } from "../../source/consent-time.ts";
import { ProductAnswer } from "../product-answer.ts";

const PURPOSE_EXPORT = "https://pdpp.dev/purpose/export";

export interface ApiApprovalOptions {
  /** Spend the code on a redemption with another verifier and grant nothing (see `DecideOptions`). */
  readonly proveVerifier?: boolean;
  readonly clientId: string;
  readonly decision: "approve" | "deny";
  /** Where the suite's own listener receives redirects; the product registered the client with it. */
  readonly redirectUri: string;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  readonly sourceId: string;
  readonly handlesOf: (selection: readonly ResourceStreamSelection[], details: readonly unknown[]) => Readonly<Record<string, string>> | undefined;
}

export type ApiApprovalResult =
  | { readonly kind: "granted"; readonly grant: ResourceGrant }
  | { readonly kind: "refused"; readonly error: string; readonly description?: string }
  | { readonly kind: "verifier-enforced" };

const sameSet = (left: readonly string[], right: readonly string[]) => left.length === right.length && new Set(left).size === left.length && right.every((item) => left.includes(item));

/**
 * What differs between the review and the request, or undefined when they match. Compared both ways: the exact set of
 * streams (an added stream is a difference, as is a dropped or repeated one), the source, and, where the review lists
 * them, each stream's fields, resources and time range. The reply's own values are read; the kit only says where.
 */
/**
 * The source id a request the suite sends straight to the product names (a pushed request, a client's own request, a
 * grant's `source.id`): the product's own id for the suite's seeded source (the kit's `sourceAliases`) when that alias is
 * an absolute URI, else the suite's own id. Core makes `source.id` the absolute-URI authorization identity, "not a local
 * package name, connector key, storage namespace" (Section 5), so an alias that is a local key (a connector key the
 * product files records under) is a template value only, never a source id on the wire.
 */
export function productSourceId(run: KitRun, sourceId: string): string {
  const alias = run.parameters.sourceAliases?.[sourceId];
  return alias !== undefined && isAbsoluteUri(alias) ? alias : sourceId;
}

/** The value of `{sourceAlias}` in a kit route template: the kit's alias for the suite's source, whatever its form. */
export function sourceAliasOf(run: KitRun, sourceId: string): string {
  return run.parameters.sourceAliases?.[sourceId] ?? sourceId;
}

function isAbsoluteUri(value: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/iu.test(value) && URL.canParse(value);
}

export function reviewDifference(
  reviewed: readonly Record<string, unknown>[],
  reviewedSource: string,
  selection: readonly ResourceStreamSelection[],
  sourceId: string | readonly string[]
): { readonly differs?: string; readonly unreadable?: string } {
  // The source is judged against the id the request named. On the route flow that is the suite's id (the kit's alias says
  // what its templates send). A pushed request names the source's URI on the wire (productSourceId); its review may show
  // that URI or the product's own key the kit binds to it (sourceAliases), and nothing else.
  if (!(typeof sourceId === "string" ? [sourceId] : sourceId).includes(reviewedSource)) return { differs: "the source" };
  // A stream asked as "*" is shown as the streams it expands to (what it must expand to is the case's to judge, AS-3, AS-4):
  // the review then lists those and any stream the request also names, and the named ones are compared as before.
  const wildcardStreams = selection.some(({ name }) => name === "*");
  const named = selection.filter(({ name }) => name !== "*");
  const shownNames = reviewed.map(({ name }) => String(name));
  if (wildcardStreams ? !named.every(({ name }) => shownNames.includes(name)) : !sameSet(shownNames, selection.map(({ name }) => name))) return { differs: "the set of streams" };
  for (const asked of named) {
    const shown = reviewed.find(({ name }) => name === asked.name) as Record<string, unknown>;
    // What the request narrows must be shown: a review that leaves it out could hide a wider grant.
    if (asked.fields.length > 0 && !Array.isArray(shown.fields)) return { unreadable: `the fields of ${asked.name}` };
    // A wildcard is asked as "*" and shown as the fields it expands to; what it must expand to is the case's to judge
    // (AS-4, AS-32), so here the review need only show a non-empty list.
    const wildcard = asked.fields.length === 1 && asked.fields[0] === "*";
    if (wildcard && Array.isArray(shown.fields) && shown.fields.length === 0) return { differs: `the fields of ${asked.name}` };
    // A review also lists the fields the product always grants with a stream (its required fields, the primary key); a
    // listed field the request did not ask for is no difference when the review itself marks it required.
    const alwaysGranted = new Set((Array.isArray(shown.required_fields) ? shown.required_fields : []).map(String));
    const shownFields = Array.isArray(shown.fields) ? shown.fields.map(String).filter((field) => asked.fields.includes(field) || !alwaysGranted.has(field)) : [];
    if (!wildcard && Array.isArray(shown.fields) && !sameSet(shownFields, asked.fields)) return { differs: `the fields of ${asked.name}` };
    if (asked.resources && !Array.isArray(shown.resources)) return { unreadable: `the resources of ${asked.name}` };
    if (Array.isArray(shown.resources) && !sameSet(shown.resources.map(String), asked.resources ?? [])) return { differs: `the resources of ${asked.name}` };
    // A review shows the window as `time_range` (what the request asked) or as `time_constraint` (the grant's own shape, with
    // the field and its type). The second is read as the instants or dates it names, as the product may write them differently.
    const constraint = plainObject(shown.time_constraint);
    const constrained = typeof constraint.since === "string" || typeof constraint.until === "string";
    if (asked.timeRange && !("time_range" in shown) && !constrained) return { unreadable: `the time range of ${asked.name}` };
    if ("time_range" in shown && JSON.stringify(plainObject(shown.time_range)) !== JSON.stringify(asked.timeRange ?? {})) return { differs: `the time range of ${asked.name}` };
    if (!("time_range" in shown) && constrained && asked.timeRange) {
      const format = constraint.type === "date" ? "date" : "date-time";
      const same = (bound: "since" | "until") => (asked.timeRange?.[bound] === undefined && constraint[bound] === undefined) || compareConsentTimes(constraint[bound], asked.timeRange?.[bound], format) === 0;
      if (!same("since") || !same("until")) return { differs: `the time range of ${asked.name}` };
    }
  }
  return {};
}

/** The terms of a request beyond its streams, as a case asks for them. Absent members take the defaults the journey always sent. */
export interface ApiRequestTerms {
  readonly accessMode?: "single_use" | "continuous" | "recurring";
  readonly purposeCode?: string;
  readonly retention?: { readonly maxDuration: string; readonly onExpiry: "delete" | "anonymize" };
  /** Core section 5: the client's own, unenforced statements about this request. */
  readonly clientClaims?: { readonly commitments?: readonly string[] };
}

export interface ApiStageOptions extends Omit<ApiApprovalOptions, "decision"> {
  readonly terms?: ApiRequestTerms;
  /**
   * Case values every route of this approval may carry (an owner's choice, a grant version). A kit places each one in its
   * own template; the suite never adds a member a template does not name.
   */
  readonly values?: Readonly<Record<string, unknown>>;
  /** What the review must show, when the owner's choice changes it from the request. Defaults to the request. */
  readonly shows?: readonly ResourceStreamSelection[];
}

/** One request the suite sent, as `CapturedRequest` records it: method, address and header names, no values. */
export interface SentRequest {
  readonly headerNames: readonly string[];
  readonly method: string;
  readonly url: string;
}

export const sentRequestOf = (reply: RouteReply): SentRequest => ({
  method: reply.reply.evidence.request.method,
  // The address as sent; the report redacts it when it records the exchange.
  url: requestUrlOnWire(reply.reply.evidence) ?? reply.reply.evidence.request.url,
  headerNames: Object.keys(reply.reply.evidence.request.headers),
});

export type ApiDecision =
  | {
      readonly kind: "granted";
      readonly grant: ResourceGrant;
      /** The token reply that carried the grant, as the product sent it. */
      readonly exchanged: RouteReply;
      /** Send the same code with the same verifier once more (a second redemption). */
      readonly redeemAgain: () => Promise<RouteReply>;
    }
  | { readonly kind: "refused"; readonly error: string; readonly description?: string }
  /** The product refused the approval on its decision route; nothing was redeemed. */
  | { readonly kind: "approval-refused"; readonly decided: RouteReply }
  /** Only for `proveVerifier`: the product refused a redemption with another verifier. The code is spent; nothing was granted. */
  | { readonly kind: "verifier-enforced" }
  /** Only for `withhold`: the owner approved and the product sent a code; the client has not redeemed it. */
  | {
      readonly kind: "unredeemed";
      /** The grant the approval created, when the product's decision answer names it. */
      readonly grantId?: string;
      /** The ordinary code exchange with the request's verifier. It may be sent more than once; each answer is the product's own. */
      readonly exchange: () => Promise<RouteReply>;
    };

/** What a decision may ask for beyond the owner's choice. */
export interface DecideOptions {
  /**
   * Spend this request's code on a redemption with another verifier, which the product must refuse, and grant nothing.
   * Only the case that decides the PKCE rules asks; every other decision redeems once with the right verifier.
   */
  readonly proveVerifier?: boolean;
  /**
   * Stop after the owner's approval: return the unredeemed code and its exchange instead of redeeming it. For a fixture that
   * must act between the approval and the redemption (end the grant, put back an earlier copy of the history).
   */
  readonly withhold?: boolean;
}

/** A request the suite started and whose review it read and compared, before any decision. */
export interface ApiStage {
  readonly sessionId: string;
  /** The review route's reply, as the product sent it. */
  readonly read: RouteReply;
  /** The digest the product bound the review to, when its review names one. */
  readonly reviewDigest?: string;
  /**
   * Send the owner's decision. `reviewDigest` undefined sends the review's own digest, null sends none, a string sends that
   * value (a revision the product never issued, for a case that asks).
   */
  readonly decide: (decision: "approve" | "deny", reviewDigest?: string | null, options?: DecideOptions) => Promise<ApiDecision>;
}

/** The data-access detail of one request: the streams and the terms the case asked for, nothing the kit chose. */
export function requestDetails(selection: readonly ResourceStreamSelection[], sourceId: string, terms: ApiRequestTerms = {}) {
  return [
    {
      type: DATA_ACCESS,
      purpose_code: terms.purposeCode ?? PURPOSE_EXPORT,
      access_mode: terms.accessMode ?? "continuous",
      source: { id: sourceId },
      ...(terms.retention && { retention: { max_duration: terms.retention.maxDuration, on_expiry: terms.retention.onExpiry } }),
      ...(terms.clientClaims?.commitments?.length && { client_claims: { commitments: [...terms.clientClaims.commitments] } }),
      streams: selection.map((stream) => ({
        name: stream.name,
        // Core section 5: a stream asked by view names it and lists no fields; the review shows the fields the view resolves to.
        ...(stream.view !== undefined ? { view: stream.view } : { fields: stream.fields }),
        ...(stream.instanceIds.length > 0 && { instance_ids: stream.instanceIds }),
        ...(stream.resources && { resources: stream.resources }),
        ...(stream.timeRange && { time_range: stream.timeRange }),
      })),
    },
  ];
}

/**
 * Start one request as the client and read the review the owner would be shown, then stop before any decision. The review
 * must show what was asked (or what the owner's choice made of it); a review that shows something else is the product's
 * answer and no decision can be sent on it.
 */
export async function stageByApi(selection: readonly ResourceStreamSelection[], options: ApiStageOptions): Promise<ApiStage> {
  const { run, clientId, redirectUri, sourceId } = options;
  const routes = run.parameters.routes ?? {};
  // `validateKit` has refused a kit without these three, and any route sent as the wrong actor or missing a required value.
  const { authorizeRequest, reviewDecision, tokenExchange, reviewRead } = routes;
  if (!(authorizeRequest && reviewDecision && tokenExchange)) {
    throw stop.control("owner-review", "the routes authorizeRequest, reviewDecision and tokenExchange");
  }
  if (!reviewRead) {
    // Nobody read what the owner would approve, so no grant is credited for it.
    throw stop.control("owner-review", "a review the suite can read and compare with the request (route reviewRead, returning streams and source)");
  }
  const sourceAlias = sourceAliasOf(run, sourceId);
  const context = routeContext(run, options.session);
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(12).toString("base64url");
  const details = requestDetails(selection, sourceId, options.terms);
  const base = {
    ...options.values,
    ...baseValues(run),
    clientId,
    redirectUri,
    state,
    sourceId,
    sourceAlias,
    responseType: "code",
    authorizationDetails: details,
    authorizationDetailsJson: JSON.stringify(details),
    codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    codeChallengeMethod: "S256",
  };

  const started = await callRoute(authorizeRequest, base, context);
  const startedBody = jsonObjectOf(started.reply, "authorizeRequest");
  const sessionId = mappedText(started.returned, "sessionId", "authorizeRequest");
  // The product must hand the suite's own state back, in this reply, the review or the decision. A kit that sends a state of
  // its own, or a product that drops it, leaves nothing to show the value reached the product.
  const echoes: string[] = [];
  const noteState = (reply: { readonly status: number }, value: string | undefined) => {
    if (value === undefined) return;
    if (value !== state) throw new ProductAnswer("authorizationState", { status: reply.status, body: { stateEchoed: false } });
    echoes.push(value);
  };
  noteState(started.reply, text(started.returned.state) ?? text(startedBody.state));

  const read = await callRoute(reviewRead, { ...base, sessionId }, context);
  jsonObjectOf(read.reply, "reviewRead");
  const listed = read.returned.streams;
  const reviewedSource = text(read.returned.source);
  const reviewed = Array.isArray(listed) && listed.length > 0 && listed.every((item) => text(plainObject(item).name) !== undefined) ? listed.map(plainObject) : undefined;
  // A mapping that finds no streams or no source in a well-formed reply is the kit's fault, as for every other mapping.
  if (reviewed === undefined || reviewedSource === undefined) {
    throw kitFault("returns", "mapping for route reviewRead found no non-empty list of named streams, or no source, in the product's well-formed reply. Fix the JSON paths; the suite does not guess.");
  }
  noteState(read.reply, text(read.returned.state));
  const { differs, unreadable } = reviewDifference(reviewed, reviewedSource, options.shows ?? selection, sourceId);
  if (unreadable !== undefined) {
    throw stop.control("owner-review", `a review that shows ${unreadable}, as the request names it`);
  }
  if (differs !== undefined) {
    // The review the owner would approve is not the request: the product's answer. No decision is sent.
    throw new ProductAnswer("reviewMismatch", { status: read.reply.status, body: { differs } });
  }
  const reviewDigest = text(read.returned.reviewDigest);

  const decide = async (decision: "approve" | "deny", digest?: string | null, decideOptions: DecideOptions = {}): Promise<ApiDecision> => {
    const sentDigest = digest === undefined ? reviewDigest : (digest ?? undefined);
    const decided = await callRoute(reviewDecision, { ...base, sessionId, decision, ...(sentDigest !== undefined && { reviewDigest: sentDigest }) }, context);
    noteState(decided.reply, text(decided.returned.state) ?? text(plainObject(decided.reply.json).state));
    if (echoes.length === 0) {
      throw new ProductAnswer("authorizationState", { status: decided.reply.status, body: { stateEchoed: "absent" } });
    }
    if (decision === "approve" && decided.reply.status >= 400 && decided.reply.status < 500) {
      // The product refused the owner's approval on its own route. The caller says whether that was the answer it expected.
      return { kind: "approval-refused", decided };
    }
    if (decision === "deny") {
      // A denial counts only as the product answered it: a success status and its own error.
      const body = plainObject(decided.reply.json);
      const error = decided.reply.status >= 200 && decided.reply.status < 300 ? text(body.error) : undefined;
      if (error === undefined) {
        throw new ProductAnswer("denyDecision", { status: decided.reply.status, body: decided.reply.json });
      }
      const description = text(body.error_description);
      return { kind: "refused", error, ...(description && { description }) };
    }
    jsonObjectOf(decided.reply, "issueGrant");
    const code = mappedText(decided.returned, "code", "reviewDecision");
    if (decideOptions.withhold) {
      return unredeemed({ run, base, code, verifier, context }, text(decided.returned.grantId) ?? text(plainObject(decided.reply.json).grant_id));
    }

    return redeemCode({ run, base, code, verifier, selection, handlesOf: options.handlesOf, context, ...(decideOptions.proveVerifier && { proveVerifier: true }) });
  };
  return { sessionId, read, ...(reviewDigest !== undefined && { reviewDigest }), decide };
}

/** An approved code the client has not redeemed: its exchange is the kit's `tokenExchange` route with the request's verifier. */
export function unredeemed(input: Pick<RedeemInput, "run" | "base" | "code" | "verifier" | "context">, grantId?: string): Extract<ApiDecision, { kind: "unredeemed" }> {
  const tokenExchange = input.run.parameters.routes?.tokenExchange;
  if (!tokenExchange) {
    throw stop.control("owner-review", "the route tokenExchange");
  }
  return {
    kind: "unredeemed",
    ...(grantId !== undefined && { grantId }),
    exchange: () => callRoute(tokenExchange, { ...input.base, code: input.code, codeVerifier: input.verifier }, input.context),
  };
}

/** What a redemption needs: the run, the values every route of the request carries, the code and the request's verifier. */
export interface RedeemInput {
  readonly run: KitRun;
  readonly base: Readonly<Record<string, unknown>>;
  readonly code: string;
  readonly verifier: string;
  readonly selection: readonly ResourceStreamSelection[];
  readonly handlesOf: ApiApprovalOptions["handlesOf"];
  readonly context: RouteContext;
  /** Spend the code on a redemption with another verifier instead of redeeming it (see `DecideOptions`). */
  readonly proveVerifier?: boolean;
}

/**
 * Redeem a code the product issued on the kit's `tokenExchange` route, once, with the request's verifier. A product may
 * spend a code on a refused attempt (a code is single-use), so no grant redeems a code twice. The one exception is the
 * case that decides the PKCE rules: with `proveVerifier` the code is spent on a wrong verifier and nothing is granted.
 * Shared by every entry that ends in a code at the client (api-approval, pushed-authorization-request).
 */
export async function redeemCode(input: RedeemInput & { readonly proveVerifier: true }): Promise<{ readonly kind: "verifier-enforced" }>;
export async function redeemCode(input: RedeemInput): Promise<Extract<ApiDecision, { kind: "granted" }>>;
export async function redeemCode(input: RedeemInput): Promise<Extract<ApiDecision, { kind: "granted" }> | { readonly kind: "verifier-enforced" }> {
  const { run, base, code, verifier, selection, context } = input;
  const tokenExchange = run.parameters.routes?.tokenExchange;
  if (!tokenExchange) {
    throw stop.control("owner-review", "the route tokenExchange");
  }
  if (input.proveVerifier) {
    // The kit sends the verifier it is given, and the product holds the challenge it was sent: a redemption with another
    // verifier must be refused. A product that took it enforces no PKCE.
    const wrong = await callRoute(tokenExchange, { ...base, code, codeVerifier: randomBytes(32).toString("base64url") }, context);
    const wrongBody = plainObject(wrong.reply.json);
    if (wrong.reply.status >= 200 && wrong.reply.status < 300 && text(wrongBody.access_token) !== undefined) {
      throw new ProductAnswer("pkceVerifier", { status: wrong.reply.status, body: { redeemedWithAnotherVerifier: true } });
    }
    if (wrong.reply.status < 400 || wrong.reply.status >= 500) {
      throw new ProductAnswer("pkceVerifier", { status: wrong.reply.status, body: wrong.reply.json });
    }
    return { kind: "verifier-enforced" };
  }

  const redeem = () => callRoute(tokenExchange, { ...base, code, codeVerifier: verifier }, context);
  const exchanged = await redeem();
  // The token reply carries the token and the grant id itself, as the page flow requires.
  const body = plainObject(exchanged.reply.json);
  const token = text(body.access_token);
  const grantId = text(body.grant_id);
  if (exchanged.reply.status !== 200 || !(token && grantId)) {
    throw new ProductAnswer("issueGrant", { status: exchanged.reply.status, body: exchanged.reply.json });
  }
  const issuedDetails = Array.isArray(body.authorization_details) ? body.authorization_details : [];
  const issuedGrant = issuedDetails.map((detail) => plainObject(detail).grant).find((grant) => Object.keys(plainObject(grant)).length > 0);
  const handles = input.handlesOf(selection, issuedDetails);
  return {
    kind: "granted",
    exchanged,
    redeemAgain: redeem,
    grant: {
      grantId,
      token,
      issuanceCapture: exchanged.reply,
      ...(handles !== undefined && { handles }),
      ...(issuedGrant !== undefined && { issuedGrant }),
    },
  };
}

export async function approveByApi(selection: readonly ResourceStreamSelection[], options: ApiApprovalOptions): Promise<ApiApprovalResult> {
  const staged = await stageByApi(selection, options);
  const decided = await staged.decide(options.decision, undefined, options.proveVerifier ? { proveVerifier: true } : {});
  if (decided.kind === "approval-refused") {
    throw new ProductAnswer("issueGrant", { status: decided.decided.reply.status, body: decided.decided.reply.json });
  }
  if (decided.kind === "unredeemed") {
    // approveByApi never asks to withhold.
    throw new ProductAnswer("issueGrant", { status: 0, body: { unredeemed: true } });
  }
  return decided.kind === "granted" ? { kind: "granted", grant: decided.grant } : decided;
}
