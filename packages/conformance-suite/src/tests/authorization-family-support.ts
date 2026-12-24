// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, randomBytes } from "node:crypto";
import { decidingRun } from "../harness/case-exchanges.ts";
import { publishedFailure } from "../harness/published-failure.ts";
import { attributeAnswer, attributeProductAnswer, compareSentParameters } from "../harness/answer-attribution.ts";
import { CaseStop, established, stop, stopOutcomeOf } from "../harness/case-stop.ts";
import type { Detail } from "../harness/client-selection.ts";
import { CLIENT_REQUEST_STATE, DATA_ACCESS, object } from "../harness/client-selection.ts";
import { rfc8414Document } from "../harness/evidence-routes.ts";
import { capturedExchangeEvidence } from "../harness/http.ts";
import type {
  AuthorizationFamily,
  AuthorizationNavigationIntent,
  AuthorizationFault,
  AuthorizationOwnerChoice,
  AuthorizationReview,
} from "../harness/families/authorization.ts";
import type { AnswerAttributionReceipt, SentParameters } from "../harness/product-answer.ts";
import { isProductAnswerNonDecision, ProductAnswer } from "../harness/product-answer.ts";
import { clientEntryExpected, judgeRealClientEntry } from "../harness/real-client-entry.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { DeclarationAcceptance } from "../harness/selection-fixture.ts";
import {
  DECLARATION_ACCEPTANCE_INPUT,
  SELECTION_FIXTURE as FIXTURE,
  privacyEquivalenceGap,
  privacyEquivalenceStatement,
} from "../harness/selection-fixture.ts";
import type { AssertionEvidence, AssertionOutcome, Evidence } from "../report/result.ts";
import type { NeedCode, Owner, Reason } from "../report/verdict.ts";
import { INPUT, isUndecidedOutcome, ownerOf, reason, VERDICT_SEVERITY } from "../report/verdict.ts";
import type { AcceptanceDuty } from "../requirements/acceptance-duties.ts";
import { dutyFor } from "../requirements/acceptance-duties.ts";
import { requirementRecords } from "../requirements/records/index.ts";
import type { PublicAnswerForm, PublicRefusalAnswer, PublicRefusalDecision } from "./public-refusal-answer.ts";
import {
  classifyPublicRefusalAnswer,
  hasRepeatedErrorMember,
  isErrorCode,
  isReportableErrorCode,
  isTemporaryError,
  missingPendingPublicRefusalControl,
} from "./public-refusal-answer.ts";
import { declaredNameRequest } from "./retained-selection-names.ts";
import { PURPOSE_CODE } from "./selection-request-shape.ts";

export const plain = { name: FIXTURE.stream, fields: [FIXTURE.minimum] };

export function selection(changes: Detail = {}): Detail {
  return {
    type: DATA_ACCESS,
    source: { id: FIXTURE.source },
    purpose_code: PURPOSE_CODE,
    access_mode: "single_use",
    streams: [plain],
    ...changes,
  };
}

/** A case over the inventory records it observes. The first id keys the case and its fault. */
export function defineAuthorizationCase(
  ids: readonly [AuthorizationFault, ...string[]],
  slug: string,
  run: FamilyCase<"authorization">["run"]
): FamilyCase<"authorization"> {
  return {
    caseId: `${ids[0]}/authorization-family-${slug}`,
    family: "authorization",
    requirements: requirementRecords(ids),
    run,
  };
}

export function observed(source: string, matches: boolean, success: string, failure: string): AssertionOutcome {
  return matches
    ? { outcome: "pass", evidence: [{ source, observation: success }] }
    : { outcome: "fail", detail: failure, evidence: [{ source, observation: failure }] };
}

type OAuthRoute = "authorization" | "pushed authorization request" | "token" | "owner decision";
export interface CapturedAuthorizationExchange extends AssertionEvidence {
  readonly decisive: boolean;
  /** For a response of a step the adapter played: the client-reachable entry the run lacks. */
  readonly playedEntry?: string;
  readonly unavailableEntry: boolean;
}

const exchanges = new WeakMap<Response, Promise<CapturedAuthorizationExchange>>();
/** The record that holds the duty that the OAuth authorization entry point answers: a case that cannot reach it is blocked by it. */
const AUTHORIZATION_ENTRY_RECORD_ID = "AS-1";

/** A response must preserve the registered destination, including any pre-existing query fields. */
function registeredCallback(location: string, redirectUri: string, response: Response): URL | undefined {
  return registeredCallbackAt(location, redirectUri, response.url || authorizationUrls.get(response));
}

function registeredCallbackAt(location: string, redirectUri: string, responseUrl: string | undefined): URL | undefined {
  const expected = URL.parse(redirectUri);
  // A relative Location is relative to the replying endpoint, never to the registered client URI.
  const candidate = URL.parse(location, responseUrl);
  if (
    !(expected && candidate) ||
    candidate.protocol !== expected.protocol ||
    candidate.origin !== expected.origin ||
    candidate.pathname !== expected.pathname ||
    candidate.username !== expected.username ||
    candidate.password !== expected.password ||
    candidate.hash !== expected.hash
  ) {
    return undefined;
  }
  for (const key of new Set(expected.searchParams.keys())) {
    const registered = expected.searchParams.getAll(key);
    const received = candidate.searchParams.getAll(key);
    if (received.length !== registered.length || registered.some((value, index) => value !== received[index])) {
      return undefined;
    }
  }
  return candidate;
}

/**
 * A Location header as an absolute address. A relative reference is resolved against the URL that was requested (RFC 9110
 * section 10.2.2), as a browser following the redirect would; an address that does not resolve is returned as sent.
 */
function absoluteLocation(response: Response, requested?: string): string | null {
  const location = response.headers.get("location");
  const base = response.url || authorizationUrls.get(response) || requested;
  if (location === null || !base) {
    return location;
  }
  return URL.parse(location, base)?.href ?? location;
}

function redirectFacts(response: Response, client: AuthorizationFamily["client"]): string[] {
  return callbackFacts(response.headers.get("location"), client, response.url || authorizationUrls.get(response), "Location");
}

/** What a callback location says: where it points, and whether it carries a code or an error. `noun` names where the location was read. */
function callbackFacts(
  location: string | null,
  client: AuthorizationFamily["client"],
  base: string | undefined,
  noun: string
): string[] {
  if (location === null) {
    return [`${noun} absent`];
  }
  try {
    const expected = new URL(client.redirectUri);
    const redirect = new URL(location, expected);
    if (redirect.protocol !== "http:" && redirect.protocol !== "https:") {
      return [`non-HTTP ${noun}`];
    }
    if (!registeredCallbackAt(location, expected.href, base)) {
      return ["non-callback redirect"];
    }
    return [
      "registered callback",
      `callback code ${redirect.searchParams.has("code") ? "present" : "absent"}`,
      `callback error ${redirect.searchParams.has("error") ? "present" : "absent"}`,
      ...(isReportableErrorCode(redirect.searchParams.get("error"))
        ? [`callback error code ${redirect.searchParams.get("error")}`]
        : []),
      ...(redirect.searchParams.get("error") === "invalid_authorization_details"
        ? ["callback error classified as invalid_authorization_details"]
        : []),
    ];
  } catch {
    return [`unparseable ${noun}`];
  }
}

async function jsonFacts(response: Response): Promise<string[]> {
  let value: unknown;
  try {
    value = await response.clone().json();
  } catch {
    return ["no decoded JSON object"];
  }
  const body = object(value);
  if (!body) {
    return ["no decoded JSON object"];
  }
  const members = ["access_token", "refresh_token", "id_token", "code", "error", "request_uri"];
  return [
    "decoded JSON object",
    ...(body.error === "invalid_authorization_details"
      ? ["body error classified as invalid_authorization_details"]
      : []),
    // A registered OAuth error code is a fixed suite-known word, so a server maker sees which refusal the target gave.
    ...(isReportableErrorCode(body.error) ? [`body error code ${body.error}`] : []),
    ...members.map((member) => `${member} ${Object.hasOwn(body, member) ? "present" : "absent"}`),
  ];
}

/**
 * The product's own answer to an owner's decision, as it was sent. In a deployment where the owner decides on a page the
 * product serves, that answer is a reply the page's own request got (for example an approve or deny route that answers with a JSON
 * body naming `redirect_uri`), not a redirect. The adapter hands the case a redirect to follow on to the app; this is
 * the reply that redirect rests on, and the one a verdict cites.
 */
export interface OwnerDecisionReply {
  /** The exchange as it happened: the method and route that answered. */
  readonly source: string;
  readonly status: number;
  readonly body: string;
  readonly contentType?: string;
  /** The Location the product sent, when its reply was itself a redirect. */
  readonly location?: string;
  /** The JSON member of the reply that names the app's redirect, when the product's reply is not a redirect. Default `redirect_uri`. */
  readonly redirectMember?: string;
  /**
   * Set when the product sent the owner's browser to the app without a reply of its own to cite (its page took the
   * browser there): `location` is the address the browser requested, and `status` and `body` are not a reply.
   */
  readonly navigation?: true;
}

const ownerDecisionReplies = new WeakMap<Response, OwnerDecisionReply>();

/**
 * Tie the product's real reply to the response the adapter hands the case for an owner's decision. Evidence of that
 * decision is read from the reply, never from the response the adapter handed on.
 */
export function keepOwnerDecisionReply(handoff: Response, reply: OwnerDecisionReply): Response {
  ownerDecisionReplies.set(handoff, reply);
  return handoff;
}

/** The product's reply kept for a hand-off, for a target's own tests of what it ties. */
export function ownerDecisionReplyOf(handoff: Response): OwnerDecisionReply | undefined {
  return ownerDecisionReplies.get(handoff);
}

async function keptDecisionExchange(
  handoff: Response,
  kept: OwnerDecisionReply,
  client: AuthorizationFamily["client"]
): Promise<CapturedAuthorizationExchange> {
  if (kept.navigation) {
    // No HTTP reply exists to cite: the product's page took the owner's browser to the app, and the request the browser
    // made at the app's callback is what was observed. It says so, and carries no status.
    const callback = kept.location === undefined ? [] : callbackFacts(kept.location, client, undefined, "Location");
    const handed = handoff.headers.get("location");
    const agrees = kept.location !== undefined && handed !== null && URL.parse(handed)?.href === URL.parse(kept.location)?.href;
    return {
      source: kept.source,
      observation: [
        "the owner's browser requested the app's callback (no HTTP reply of the product's carried it)",
        ...callback,
        ...(agrees ? [] : ["the redirect handed to the case differs from the address the browser requested"]),
      ].join("; "),
      unavailableEntry: false,
      decisive:
        agrees &&
        callback.includes("registered callback") &&
        (callback.includes("callback code present") || callback.includes("callback error present")),
    };
  }
  const replay = new Response([204, 205, 304].includes(kept.status) ? null : kept.body, {
    status: kept.status,
    headers: kept.contentType === undefined ? {} : { "content-type": kept.contentType },
  });
  const decoded = await jsonFacts(replay);
  const parsed = object(await replay.clone().json().catch(() => undefined));
  const member = kept.redirectMember ?? "redirect_uri";
  const redirectUri = typeof parsed?.[member] === "string" ? (parsed[member] as string) : undefined;
  const linked = kept.location ?? redirectUri;
  const callback = linked === undefined ? [] : callbackFacts(linked, client, undefined, kept.location === undefined ? member : "Location");
  // The Location the case is handed must be the one the product's reply named, or the case follows something else.
  const handed = handoff.headers.get("location");
  const agrees = linked === undefined || handed === null || URL.parse(handed)?.href === URL.parse(linked)?.href;
  const facts = [
    `HTTP ${kept.status}`,
    ...(redirectUri === undefined ? [] : [`${member} member present`]),
    ...callback,
    ...(agrees ? [] : ["the redirect handed to the case differs from the one the reply named"]),
    ...decoded,
  ];
  const redirected = isRedirectStatus(kept.status) || (kept.status >= 200 && kept.status < 300);
  const decisive =
    redirected && linked !== undefined
      ? agrees &&
        callback.includes("registered callback") &&
        (callback.includes("callback code present") || callback.includes("callback error present"))
      : !isRedirectStatus(kept.status) &&
        kept.status >= 200 &&
        kept.status < 500 &&
        kept.status !== 408 &&
        kept.status !== 429 &&
        decoded.includes("error present");
  return { source: kept.source, observation: facts.join("; "), unavailableEntry: false, decisive };
}

function observeExchange(
  response: Response,
  route: OAuthRoute,
  method: "GET" | "POST" | undefined,
  client: AuthorizationFamily["client"],
  played?: AuthorizationFamily["playedEntry"],
  exactRequest?: Request,
): Response {
  const exchange = played?.exchangeOf(response);
  if (exactRequest && route === "authorization" && method === "GET")
    realEntryExchanges.set(response, { request: exactRequest, response, played: exchange !== undefined });
  // A hand-off the adapter tied a reply to is an owner's decision wherever the case follows it (the terminal answer of a
  // followed review entry is read as an authorization answer).
  const kept = ownerDecisionReplies.get(response);
  if (kept) {
    exchanges.set(response, keptDecisionExchange(response, kept, client));
    return response;
  }
  const source = exchange ?? (method ? `OAuth ${route} endpoint (${method})` : "Authenticated owner decision response");
  const facts = [`HTTP ${response.status}`, ...redirectFacts(response, client)];
  const body = route === "owner decision" ? Promise.resolve([]) : jsonFacts(response);
  const unavailableEntry =
    (route === "authorization" || route === "pushed authorization request") &&
    (response.status === 404 || response.status === 405);
  exchanges.set(
    response,
    body.then((decoded) => ({
      source,
      observation: [...facts, ...decoded].join("; "),
      ...(exchange !== undefined && played ? { playedEntry: played.missing } : {}),
      unavailableEntry,
      decisive: isRedirectStatus(response.status)
        ? (route === "authorization" && facts.includes("non-callback redirect")) ||
          (facts.includes("registered callback") &&
            (facts.includes("callback code present") || facts.includes("callback error present")))
        : response.status >= 200 &&
          response.status < 500 &&
          response.status !== 408 &&
          response.status !== 429 &&
          (decoded.includes("error present") ||
            (route === "pushed authorization request" && decoded.includes("request_uri present")) ||
            (route === "token" && decoded.includes("access_token present"))),
    }))
  );
  return response;
}


/** For the opt-in AS-1 check only: the client's ordinary authorization GET we already made and its response, played or not. */
const realEntryExchanges = new WeakMap<
  Response,
  { readonly request: Request; readonly response: Response; readonly played: boolean }
>();

/**
 * AS-1 for a client that sends its request to the deployment's real entry and reads what that entry answers.
 *
 * The entry is the one direct control's GET (RFC 6749 section 3.1). A deployment whose metadata requires pushed requests
 * (RFC 9126 section 5) accepts no direct request and the case sends none; its client entry is the push, then the owner's
 * GET with the push's `request_uri` (section 4). With no direct control and exactly one pushed control, that GET is the
 * entry. It is read the same way: an exact signed-out GET, its unmodified answer and the target's own capture of it.
 * `undefined` leaves AS-1 to the ordinary judgment of the valid control, which is how a refused push is judged.
 */
async function realClientEntryOutcome(
  family: AuthorizationFamily,
  controls: readonly Sent[]
): Promise<AssertionOutcome | undefined> {
  /** Not run, naming the step the join stopped at, so an operator can tell a missing exchange from an unjudgeable one. */
  const missing = (stoppedAt: string): AssertionOutcome => ({
    outcome: "not-run",
    reason: reason.fixture("real-signed-out-client-entry",
      `A unique independently observed, unplayed authorization GET and exact response, with the signed-out surface and unchanged parameters of its real continuation. The join stopped at: ${stoppedAt}.`),
  });
  const direct = controls.filter(({ entry }) => !entry.viaPar);
  const pushed = controls.filter(({ entry }) => entry.viaPar);
  const only = direct.length === 0 && pushed.length === 1 ? pushed[0] : direct.length === 1 ? direct[0] : undefined;
  if (!(only && family.realClientEntry))
    return missing("the case's one direct control (where only pushed requests are accepted, its one pushed control) and the target's reader of a real client entry");
  const viaPar = only.entry.viaPar;
  if (viaPar && only.response.status !== 201) return undefined;
  const sent = viaPar ? await only.open().catch(() => undefined) : only.response;
  const asked = sent && realEntryExchanges.get(sent);
  if (!asked) return missing(viaPar ? "the owner's GET for the pushed request was not recorded" : "the client's authorization request was not recorded");
  let exchange: { readonly request: Request; readonly response: Response } | undefined;
  if (family.clientEntry && !viaPar) {
    // The advertised endpoint serves no client GET, so the target hands the client's own request to the deployment's real
    // entry and returns the exact GET it made and the answer it got, unplayed.
    exchange = (await Promise.resolve().then(() => family.clientEntry?.(asked.request)).catch(() => null)) ?? undefined;
    if (!exchange) return missing("the target handed the client's request to no real entry");
    const named = URL.parse(asked.request.url)?.searchParams.get("client_id");
    if (named === undefined || named === null || URL.parse(exchange.request.url)?.searchParams.get("client_id") !== named)
      return missing("the real entry's GET does not name the client that made the request");
  } else if (!asked.played) {
    exchange = asked;
  }
  if (!exchange) return missing("the client's GET was a step the target played");
  const expected = await clientEntryExpected(exchange.request, exchange.response);
  if (!expected) return missing("the request or response is not an exact manual GET with a readable bounded body");
  const captured = await Promise.resolve().then(() => family.realClientEntry?.(exchange.response)).catch(() => null);
  const verdict = judgeRealClientEntry(expected, captured ?? null);
  if (verdict === "qualified") return observed("Captured ordinary signed-out authorization entry", true,
    "The real entry reached sign-in or the authorization page and preserved the actual client parameters without exposing data or parameters.", "");
  if (verdict === "unjoined" || verdict === "ambiguous" || verdict === "incomplete") {
    const row = captured?.length === 1 ? captured[0] : undefined;
    return missing(`the target's capture was judged ${verdict}${row
      ? ` (HTTP ${row.status}, surface ${row.surface}, parameters ${row.parametersExposure}, data ${row.dataExposure}, continuation ${row.continuation ? "present" : "absent"})`
      : captured ? ` (${captured.length} rows)` : " (no rows)"}`);
  }
  const problems = {
    "entry-error": "The exact client-reachable entry answered with an error.",
    "data-exposed": "The exact signed-out entry response exposed data.",
    "parameters-exposed": "The exact signed-out entry exposed client parameters outside their authorized continuation.",
    "parameters-replaced": "The observed continuation did not preserve the actual client parameters.",
  } as const;
  return observed("Captured ordinary signed-out authorization entry", false, "", problems[verdict]);
}

/** The authorization-endpoint URL each direct request was sent to, so an inline sign-in page can be followed. */
const authorizationUrls = new WeakMap<Response, string>();
type OwnerCallbackExpectation = NonNullable<Parameters<NonNullable<AuthorizationFamily["review"]>>[2]>;
const authoredCallbacks = new WeakMap<Response, OwnerCallbackExpectation>();

/**
 * What the suite built and asked for, by the response it got back. Only a request a case expects the product to accept
 * is recorded (a deliberate probe is not), so a refusal is attributed only to a request the suite knows was valid.
 */
interface BuiltRequest {
  readonly asked: SentParameters;
  readonly request: AnswerAttributionReceipt["request"];
}
const builtRequests = new WeakMap<Response, BuiltRequest>();
const VALID_REQUEST: BuiltRequest["request"] = { kind: "valid" };

/** The request as an adapter that translates it would receive it: the JSON members of the form body, decoded (§6.4). */
function decodedParameters(query: URLSearchParams): SentParameters {
  const decoded: Record<string, unknown> = {};
  for (const [name, value] of query) {
    decoded[name] = value;
    if (name === "authorization_details" || name === "client_display") {
      try {
        decoded[name] = JSON.parse(value);
      } catch {
        // Not JSON: it stays the string the suite sent, and an adapter that reports an object will not match it.
      }
    }
  }
  return decoded;
}

function recorded(response: Response, query: URLSearchParams, request: BuiltRequest["request"] | null): Response {
  if (request) {
    builtRequests.set(response, { asked: decodedParameters(query), request });
  }
  return response;
}

/** Whether the request the adapter played is the one the suite built (rows X1 to X3). Absent a played step it is direct. */
function translationOf(family: Pick<AuthorizationFamily, "playedEntry">, response: Response, built: BuiltRequest) {
  const played = family.playedEntry;
  if (!played || played.exchangeOf(response) === undefined) {
    return { kind: "direct" } as const;
  }
  return compareSentParameters("authorization.submit", built.asked, played.sentParameters?.(response));
}

/**
 * A 200 page the owner's session followed to the owner's review or a terminal answer is a step on the way, as a
 * non-callback redirect is: it decides nothing itself, so it does not keep the answer it led to from being decisive.
 */
function markFollowedPage(response: Response): void {
  const kept = exchanges.get(response);
  if (kept === undefined) {
    return;
  }
  exchanges.set(
    response,
    Promise.resolve(kept).then((exchange) => ({
      ...exchange,
      observation: `${exchange.observation}; the owner's session followed this page`,
      decisive: true,
    }))
  );
}

export function exchangeEvidence(
  ...responses: readonly (Response | undefined)[]
): Promise<CapturedAuthorizationExchange[]> {
  return Promise.all(
    responses.map(
      (response) =>
        (response && exchanges.get(response)) ?? {
          source: "Authorization exchange",
          observation: "No captured response.",
          decisive: false,
          unavailableEntry: false,
        }
    )
  );
}

export function withExchangeEvidence(
  verdict: AssertionOutcome,
  evidence: readonly CapturedAuthorizationExchange[],
  judgeEntryAvailability = false
): AssertionOutcome {
  if (verdict.outcome !== "pass" && verdict.outcome !== "fail" && !isUndecidedOutcome(verdict)) {
    return verdict;
  }
  // An unavailable route decides whether the entry point works. It cannot
  // establish how the server would validate the selection sent to that route.
  const [entry] = evidence;
  if (!judgeEntryAvailability && entry && evidence.every(({ unavailableEntry }) => unavailableEntry)) {
    return {
      outcome: "not-run",
      reason: reason.blockedBy(
        AUTHORIZATION_ENTRY_RECORD_ID,
        `A selection decision from the OAuth authorization entry point. ${entry.observation}`
      ),
      violation: {
        recordId: AUTHORIZATION_ENTRY_RECORD_ID,
        detail: `The OAuth authorization entry point is not served: ${entry.observation}`,
        evidence: [{ source: entry.source, observation: entry.observation }],
      },
    };
  }
  // A step the adapter played is not a client's request accepted at an entry of the assessed deployment. Records
  // judged on the server's own validation keep their verdicts; the entry record is not shown by it.
  const played = evidence.find(({ playedEntry }) => playedEntry !== undefined)?.playedEntry;
  if (judgeEntryAvailability && verdict.outcome === "pass" && played !== undefined) {
    return { outcome: "not-run" as const, reason: reason.input("http-target", played) };
  }
  if (verdict.outcome === "pass" && (evidence.length === 0 || !evidence.every(({ decisive }) => decisive))) {
    return {
      outcome: "error" as const,
      reason: reason.suiteError("Decoded authorization exchange bound to this record"),
    };
  }
  if (isUndecidedOutcome(verdict)) {
    return verdict;
  }
  return {
    ...verdict,
    evidence: [...verdict.evidence, ...evidence.map(({ source, observation }) => ({ source, observation }))],
  };
}

export const record = (value: unknown): Detail => object(value) ?? {};

/** The exchange that returned each metadata record `discovery` handed out, so a verdict can cite what it read. */
const metadataExchanges = new WeakMap<object, Parameters<typeof capturedExchangeEvidence>[0]>();
const boundMetadata = new WeakMap<object, object>();

export async function discovery(family: Pick<AuthorizationFamily, "metadataUrl" | "metadataIssuer" | "metadataObservation" | "request">) {
  const captured = family.metadataObservation?.();
  const fromWire = captured === undefined
    ? await family.request(new Request(family.metadataUrl, { redirect: "manual", credentials: "omit" }))
    : undefined;
  const response = captured ?? fromWire;
  if (!response || response.status !== 200) {
    throw new ProductAnswer("request", { status: response?.status ?? 0 });
  }
  const body: unknown = captured === undefined ? await fromWire?.json() : captured.json;
  const metadata = record(body);
  if (!fromWire?.redirected && (!fromWire?.url || fromWire.url === family.metadataUrl) &&
    rfc8414Document(family.metadataIssuer, family.metadataUrl, { status: response.status, headers: response.headers, body })) {
    boundMetadata.set(metadata, family);
  }
  metadataExchanges.set(metadata, {
    request: { method: "GET", url: family.metadataUrl, headerNames: [] },
    status: response.status,
    headers: [...response.headers.entries()],
    body,
  });
  return metadata;
}

/** True only for the RFC 8414 document attributable to the exact configured issuer. */
export function issuerBoundMetadata(metadata: Detail): boolean {
  return boundMetadata.has(metadata);
}

/** The metadata exchange `discovery` recorded for `metadata`, as a citation; undefined when none was recorded. */
export function recordedMetadataEvidence(metadata: Detail): AssertionEvidence | undefined {
  const exchange = capturedExchangeEvidence(metadataExchanges.get(metadata));
  return (
    exchange && {
      source: "RFC 8414 metadata",
      observation: `HTTP ${exchange.response.status}; ${exchange.request.method} ${exchange.request.url}`,
    }
  );
}

/**
 * A pass or fail that decided on what `metadata` said, with the metadata exchange it read: an observation line, and for
 * a failure the exchange itself. Only these two outcomes are changed, and only by adding what they cite.
 */
export function citingMetadata(verdict: AssertionOutcome, metadata: Detail): AssertionOutcome {
  const captured = metadataExchanges.get(metadata);
  const exchange = capturedExchangeEvidence(captured);
  if (!exchange || (verdict.outcome !== "pass" && verdict.outcome !== "fail")) {
    return verdict;
  }
  const line = {
    source: "RFC 8414 metadata",
    observation: `HTTP ${exchange.response.status}; ${exchange.request.method} ${exchange.request.url}`,
  };
  const evidence = [...verdict.evidence, line] as typeof verdict.evidence;
  return verdict.outcome === "pass"
    ? { ...verdict, evidence }
    : { ...verdict, evidence, exchanges: [...(verdict.exchanges ?? []), exchange] };
}

export async function oauth(
  family: AuthorizationFamily,
  client = family.client,
  request: BuiltRequest["request"] = VALID_REQUEST,
  observedMetadata?: Detail,
) {
  const metadata = observedMetadata ?? await discovery(family).catch((error: unknown) => {
    if (error instanceof SyntaxError) throw stop.input("issuer-bound-metadata", "An RFC 8414 JSON document for the exact configured issuer.");
    throw error;
  });
  if (boundMetadata.get(metadata) !== family) {
    throw stop.input("issuer-bound-metadata", "An RFC 8414 JSON document for the exact configured issuer.");
  }
  function endpoint(name: string) {
    const address = metadata[name];
    if (typeof address !== "string") {
      throw stop.input(INPUT.httpTarget, `RFC 8414 ${name}`);
    }
    return new URL(family.resolveMetadataEndpoint?.(address, name) ?? address);
  }
  const verifier = randomBytes(32).toString("base64url");
  const pushedCallbacks = new Map<string, OwnerCallbackExpectation>();
  const expectedCallback = (query: URLSearchParams): OwnerCallbackExpectation | undefined => {
    const state = query.get("state");
    return state && query.getAll("state").length === 1 && query.get("redirect_uri") === client.redirectUri
      ? { state, redirectUri: client.redirectUri } : undefined;
  };
  const fields = (details: readonly unknown[], changes: Readonly<Record<string, string>>) =>
    new URLSearchParams({
      client_id: client.id,
      redirect_uri: client.redirectUri,
      response_type: "code",
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      state: family.bindsBrowserCallback === true ? randomBytes(16).toString("base64url") : CLIENT_REQUEST_STATE,
      authorization_details: JSON.stringify(details),
      ...changes,
    });
  const advertisesPar = typeof metadata.pushed_authorization_request_endpoint === "string";
  const stagesViaPar = advertisesPar && family.authorizationEntry !== "direct";
  const post = async (
    name: "pushed_authorization_request_endpoint" | "token_endpoint",
    body: URLSearchParams,
    built: BuiltRequest["request"] | null = null
  ) =>
    recorded(
      observeExchange(
        await family.request(
          new Request(endpoint(name), {
            method: "POST",
            body,
            redirect: "manual",
            // A client's push is a back-channel request (RFC 9126 section 2) that carries no browser credential. Saying so
            // lets a target that records the client's own requests tell it from an owner's.
            ...(name === "pushed_authorization_request_endpoint" && { credentials: "omit" as const }),
          })
        ),
        name === "token_endpoint" ? "token" : "pushed authorization request",
        "POST",
        client
      ),
      body,
      built
    );
  const authorize = async (
    query: URLSearchParams,
    built: BuiltRequest["request"] | null = null,
    intent: AuthorizationNavigationIntent = "signed-out"
  ) => {
    const location = endpoint("authorization_endpoint");
    location.search = query.toString();
    const request = new Request(location, { redirect: "manual" });
    const response = observeExchange(
      await family.request(request, intent),
      "authorization",
      "GET",
      client,
      family.playedEntry,
      family.realClientEntry && intent === "signed-out" ? request : undefined
    );
    authorizationUrls.set(response, location.href);
    const requestUri = query.get("request_uri");
    const expected = requestUri === null ? expectedCallback(query) : pushedCallbacks.get(requestUri);
    if (expected) authoredCallbacks.set(response, expected);
    return recorded(response, query, built);
  };
  /** An unmarked valid request that names a declared preset or view is marked, so a refusal at review can be attributed. */
  const named = async (details: readonly unknown[], built: BuiltRequest["request"] | null) =>
    built === VALID_REQUEST ? ((await declaredNameRequest(family, details)) ?? built) : built;
  const push = async (
    details: readonly unknown[],
    changes: Readonly<Record<string, string>> = {},
    built: BuiltRequest["request"] | null = request
  ) => {
    const body = fields(details, changes);
    const response = await post("pushed_authorization_request_endpoint", body, await named(details, built));
    const expected = expectedCallback(body);
    if (expected !== undefined && response.status === 201) {
      const uri = text(record(await response.clone().json().catch(() => undefined)).request_uri);
      if (uri !== undefined) pushedCallbacks.set(uri, expected);
    }
    return response;
  };
  // A normal PAR arrival is made by the client before owner sign-in. Only a kit's declared API review
  // may make an ordinary follow the owner's own entry. Explicitly signed-out probes override both.
  const follow = (
    requestUri: string,
    built: BuiltRequest["request"] | null = request,
    intent: AuthorizationNavigationIntent = family.ownerFollowsPushedRequest ? "owner" : "signed-out"
  ) => authorize(new URLSearchParams({ client_id: client.id, request_uri: requestUri }), built, intent);
  const directAllowed = metadata.require_pushed_authorization_requests !== true;
  /**
   * Sends the request to the authorization endpoint directly, whatever the metadata says. Only a case whose subject is the
   * direct entry itself uses it: for example a check that a server requiring PAR refuses a direct request (RFC 9126
   * Section 5), or a family that plays the direct entry on purpose.
   */
  const directRaw = async (
    details: readonly unknown[],
    changes: Readonly<Record<string, string>> = {},
    built: BuiltRequest["request"] | null = request,
    intent: AuthorizationNavigationIntent = "owner"
  ) => authorize(fields(details, changes), await named(details, built), intent);
  /**
   * Sends a request and answers with the authorization endpoint's reply that opens its owner interaction. The suite sends
   * on the entry points the metadata allows (RFC 8414 / RFC 9126 Section 5): the request goes to the authorization
   * endpoint directly (RFC 6749 Section 3.1), unless the metadata sets `require_pushed_authorization_requests`. Then the
   * same request is pushed and its request URI is followed (RFC 9126 Section 4). A refused push answers with the push
   * refusal itself, which is the product's answer to the request.
   */
  const direct = async (
    details: readonly unknown[],
    changes: Readonly<Record<string, string>> = {},
    built: BuiltRequest["request"] | null = request,
    intent?: AuthorizationNavigationIntent
  ) => {
    const marked = await named(details, built);
    if (directAllowed) {
      return directRaw(details, changes, marked, intent);
    }
    const pushed = await push(details, changes, marked);
    // A 201 whose body is not JSON carries no request URI: the push answer itself is returned.
    const uri =
      pushed.status === 201
        ? text(
            record(
              await pushed
                .clone()
                .json()
                .catch(() => undefined)
            ).request_uri
          )
        : undefined;
    return uri === undefined ? pushed : follow(uri, marked, intent);
  };
  /**
   * Starts an ordinary selection on the chosen entry point. Core makes PAR a SHOULD
   * (Section 10, "Grant integrity"), so the selection can travel through the authorization
   * endpoint (RFC 6749 Section 3.1 with RFC 9396 `authorization_details`).
   * `response` has the pushed-request shape either way (201 with a request URI when the request
   * is accepted, 400 `{ error }` when it is refused), so one set of decision checks reads both.
   */
  const stage = async (
    details: readonly unknown[],
    changes: Readonly<Record<string, string>> = {},
    usePar = stagesViaPar,
    /** What the suite knows of this request. `null` is a deliberate probe: its refusal is the case's to judge. */
    marked: BuiltRequest["request"] | null = request,
    intent?: AuthorizationNavigationIntent
  ) => {
    const built = await named(details, marked);
    const registeredRedirectUri =
      Object.hasOwn(changes, "redirect_uri") && changes.redirect_uri !== client.redirectUri
        ? undefined
        : client.redirectUri;
    if (usePar) {
      const response = await push(details, changes, built);
      const uri = response.status === 201
        ? text(record(await response.clone().json().catch(() => undefined)).request_uri) : undefined;
      return {
        response,
        open: () =>
          follow(requiredObservation(uri, reason.fixture("correlated-par-observation", "PAR request URI")), built, intent),
        url: undefined,
        registeredRedirectUri,
      };
    }
    // `usePar` false is a direct entry the caller chose (an entry point the metadata offers, or a family that plays
    // the direct entry), so it is sent as it is and its label stays true. Metadata that requires PAR and offers no PAR
    // endpoint offers no entry at all, so a default stage stops on that input instead of sending the forbidden one.
    if (!(directAllowed || advertisesPar || family.authorizationEntry === "direct")) {
      throw stop.input(INPUT.httpTarget, NO_ENTRY_POINT);
    }
    const response = await directRaw(details, changes, built, intent);
    const shaped = pushedShape(response, client);
    const capture = exchanges.get(response);
    if (capture) {
      exchanges.set(shaped, capture);
    }
    const exactEntry = realEntryExchanges.get(response);
    if (exactEntry) realEntryExchanges.set(shaped, exactEntry);
    const asked = builtRequests.get(response);
    if (asked) {
      builtRequests.set(shaped, asked);
    }
    return {
      response: shaped,
      open: async () => response,
      url: authorizationUrls.get(response),
      registeredRedirectUri,
    };
  };
  return {
    pushedRequests: advertisesPar,
    directRequests: directAllowed,
    stagesViaPar,
    stage,
    submit: async (details: readonly unknown[], changes: Readonly<Record<string, string>> = {}) =>
      (await stage(details, changes)).response,
    refresh: (token: string) =>
      post(
        "token_endpoint",
        new URLSearchParams({
          grant_type: "refresh_token",
          client_id: client.id,
          refresh_token: token,
        })
      ),
    push,
    direct,
    directRaw,
    follow,
    redeem: (code: string, proof = verifier) =>
      post(
        "token_endpoint",
        new URLSearchParams({
          grant_type: "authorization_code",
          client_id: client.id,
          redirect_uri: client.redirectUri,
          code,
          code_verifier: proof,
        })
      ),
  };
}

/** Express a direct authorization response in the shape of a pushed-request response. */
export function pushedShape(response: Response, client: AuthorizationFamily["client"]): Response {
  const location = response.headers.get("location");
  if (!(isRedirectStatus(response.status) && location)) {
    return response;
  }
  const url = new URL(location, client.redirectUri);
  const expected = new URL(client.redirectUri);
  const error = url.origin === expected.origin && url.pathname === expected.pathname && url.searchParams.get("error");
  if (error) {
    const description = url.searchParams.get("error_description");
    return Response.json(
      {
        error,
        ...(description === null ? {} : { error_description: description }),
        ...(url.searchParams.has("code") ? { code: url.searchParams.get("code") } : {}),
      },
      { status: 400 }
    );
  }
  return Response.json({ request_uri: "direct-authorization-request", expires_in: 1 }, { status: 201 });
}

/** Require an observation; false was already an absent witness on this family path. */
export function requiredObservation<T>(value: T | null | undefined | false, need: Reason<NeedCode>): T {
  return established(value === false ? undefined : value, need);
}

export function requireDecision(value: unknown, needText: string): void {
  if (value === false || value === null || value === undefined) {
    throw stop.rerun(needText);
  }
}

export function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length ? value : undefined;
}

/** The refusal the client was answered with before any owner interaction, or undefined when review is the next step. */
async function refusedBeforeReview(
  response: Response,
  client: AuthorizationFamily["client"]
): Promise<{ readonly status: number; readonly errorCode?: string; readonly hasLocation: boolean } | undefined> {
  const location = response.headers.get("location");
  if (location === null) {
    if (response.status < 300 && response.status !== 204) {
      return undefined;
    }
    // A 4xx or an answer that decides nothing. Only a registered-shape error code is kept, never the response text.
    const body =
      response.status >= 400
        ? object(
            await response
              .clone()
              .json()
              .catch(() => undefined)
          )
        : undefined;
    const errorCode = isReportableErrorCode(body?.error) ? (body?.error as string) : undefined;
    return { status: response.status, ...(errorCode && { errorCode }), hasLocation: false };
  }
  const callbackUrl = isRedirectStatus(response.status)
    ? registeredCallback(location, client.redirectUri, response)
    : undefined;
  const error = callbackUrl?.searchParams.get("error");
  if (callbackUrl && error !== null && !callbackUrl.searchParams.has("code")) {
    // A direct request is refused with a redirect to the client carrying the error: the same answer, in the shape of 400.
    return { status: 400, ...(isReportableErrorCode(error) && { errorCode: error }), hasLocation: true };
  }
  return undefined;
}

/** A request the adapter played that does not match the one the suite built is the adapter's error, whatever the answer. */
function playedMismatch(translation: AnswerAttributionReceipt["translation"], status: number) {
  const attribution =
    translation.kind === "mismatch"
      ? attributeAnswer({
          requestClass: "authorization-request",
          stage: "public",
          sent: VALID_REQUEST,
          translation,
          answer: { kind: "accepted", status },
        })
      : undefined;
  return attribution && "outcome" in attribution ? attribution : undefined;
}

/**
 * An owner review that answered HTTP 400 is the product's answer to the request the suite built. Give it that request's
 * provenance so Core, not the adapter, decides what the refusal means. A request the suite did not build as expected-valid
 * has no receipt, and its answer is passed through unchanged.
 */
export async function attributedReview<T>(
  call: () => Promise<T>,
  receipt: AnswerAttributionReceipt | undefined
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (
      receipt &&
      error instanceof ProductAnswer &&
      error.member === "authorization.review" &&
      error.status === 400 &&
      !error.attribution
    ) {
      throw new ProductAnswer(error.member, {
        status: error.status,
        exchange: error.exchange,
        attribution: { ...receipt, ...(error.errorCode && { errorCode: error.errorCode }) },
        ...(error.sent && { sent: error.sent }),
        cause: error,
      });
    }
    throw error;
  }
}

/** The owner-interaction location of each request whose owner review the product refused (4xx), to conclude it by deny. */
const refusedReviewEntries = new WeakMap<ProductAnswer, { readonly location: string; readonly callback?: OwnerCallbackExpectation }>();

/**
 * Conclude a request whose owner review the product refused. The owner is then offered one action, to deny (a broker's
 * "Return to the app"), and the deny ends the client's transaction with a callback. The step is the adapter's own
 * review-entry follow, and the deny exchange and the callback it lands on are the rows the verdict rests on. Returns the
 * client's terminal response, or undefined when the adapter offers no deny path or the deny itself did not reach the client.
 */
export async function concludeRefusedReview(
  family: Pick<AuthorizationFamily, "client" | "observeReviewEntry">,
  refusal: ProductAnswer
): Promise<Response | undefined> {
  const entry = refusedReviewEntries.get(refusal);
  if (!(entry && family.observeReviewEntry)) {
    return undefined;
  }
  const { observeReviewEntry } = family;
  const reply = await decidingRun(() => observeReviewEntry(entry.location, entry.callback)).catch(() => undefined);
  if (!(reply instanceof Response)) return undefined;
  const observedReply = observeExchange(reply, "owner decision", undefined, family.client);
  if (entry.callback) authoredCallbacks.set(observedReply, entry.callback);
  return observedReply;
}

export async function reviewFrom(
  family: Pick<AuthorizationFamily, "client" | "playedEntry" | "review">,
  response: Response,
  choice?: AuthorizationOwnerChoice,
  sent?: AnswerAttributionReceipt,
  documentRefusal = false
) {
  const built = builtRequests.get(response);
  const receipt: AnswerAttributionReceipt | undefined =
    sent ?? (built && { request: built.request, translation: translationOf(family, response, built) });
  const refusal = await refusedBeforeReview(response, family.client);
  if (refusal) {
    if (receipt) {
      const answer = new ProductAnswer("authorization.submit", {
        status: refusal.status,
        attribution: {
          ...receipt,
          interaction: "before",
          hasLocation: refusal.hasLocation,
          ...(refusal.errorCode && { errorCode: refusal.errorCode }),
        },
      });
      const attribution = attributeProductAnswer(answer);
      if (attribution && "outcome" in attribution) {
        throw new CaseStop(attribution, { exchange: answer.exchange });
      }
      // Let the runner give a failure to its own record and the blocker to its dependents.
      throw answer;
    }
    if (!refusal.hasLocation) {
      if (response.status >= 400 || isProductAnswerNonDecision(response.status)) {
        throw new ProductAnswer("request", { status: response.status });
      }
      throw stop.rerun(
        `Owner interaction location (the authorization request answered HTTP ${response.status} without one)`
      );
    }
  }
  // A 200 that shows sign-in or review inline (Core 1218) has no Location: the owner's session opens the same page again.
  const location =
    absoluteLocation(response) ??
    (response.status === 200 && !(await decodedPublicBody(response)).errorPresent ? authorizationUrls.get(response) : undefined);
  if (!location) {
    throw stop.rerun(
      `Owner interaction location (the authorization request answered HTTP ${response.status} without one)`
    );
  }
  const mismatch = receipt && playedMismatch(receipt.translation, response.status);
  if (mismatch) {
    throw new CaseStop(mismatch);
  }
  const review = requiredObservation(family.review, reason.control("review", "Authenticated owner review control"));
  const result = requiredObservation(
    await attributedReview(() => documentRefusal
      ? review(location, choice, authoredCallbacks.get(response), true)
      : review(location, choice, authoredCallbacks.get(response)), receipt).catch((error: unknown) => {
      if (error instanceof ProductAnswer && error.member === "authorization.review") {
        const expected = authoredCallbacks.get(response);
        refusedReviewEntries.set(error, { location, ...(expected && { callback: expected }) });
      }
      throw error;
    }),
    reason.fixture("authenticated-owner-review", "Authenticated owner review observation")
  );
  // A 200 page that carries the review inline (Core 1218) is a step on the way to it: once the owner's review was observed
  // from it, the answer it led to is the one the case rests on, as when the owner's session followed it (`resolvedHop`).
  if (response.status === 200 && absoluteLocation(response) === null) {
    markFollowedPage(response);
  }
  return {
    ...result,
    finish: async (decision: "approve" | "decline", revision: string) => {
      const responseOfDecision = observeExchange(await result.finish(decision, revision), "owner decision", undefined, family.client);
      const expected = authoredCallbacks.get(response);
      if (expected) authoredCallbacks.set(responseOfDecision, expected);
      return responseOfDecision;
    },
  };
}

export function callback(response: Response, client: AuthorizationFamily["client"]) {
  const location = response.headers.get("location");
  const url = location && new URL(location, client.redirectUri);
  const expected = new URL(client.redirectUri);
  return isRedirectStatus(response.status) &&
    url &&
    url.origin === expected.origin &&
    url.pathname === expected.pathname &&
    url.searchParams.getAll("state").length === 1 &&
    url.searchParams.get("state") === (authoredCallbacks.get(response)?.state ?? CLIENT_REQUEST_STATE)
    ? url.searchParams
    : undefined;
}

/** What an approval's answer was, in words: its status, where it sent the owner, which query names it carried and whether its state is the client's. */
export function callbackNote(response: Response, client: AuthorizationFamily["client"]): string {
  const location = response.headers.get("location");
  if (location === null) return `answered HTTP ${response.status} with no redirect`;
  const url = URL.parse(location, client.redirectUri);
  if (url === null) return `answered HTTP ${response.status} with an unreadable redirect`;
  const expected = new URL(client.redirectUri);
  const where = url.origin === expected.origin && url.pathname === expected.pathname ? "the registered callback" : `${url.origin}${url.pathname}`;
  const names = [...url.searchParams.keys()].join(", ") || "no query";
  const error = url.searchParams.get("error");
  const state = url.searchParams.getAll("state").length === 1 &&
    url.searchParams.get("state") === (authoredCallbacks.get(response)?.state ?? CLIENT_REQUEST_STATE) ? "the client's state" : url.searchParams.has("state") ? "another state" : "no state";
  return `answered HTTP ${response.status}, redirecting to ${where} with ${names}${error ? ` (error ${error})` : ""} and ${state}`;
}

export async function accepted(response: Response): Promise<boolean> {
  if (response.status !== 201) {
    return false;
  }
  const receipt = record(await response.json().catch(() => undefined));
  const { request_uri: handle, expires_in: lifetime } = receipt;
  // A receipt-like body that also carries an OAuth error does not admit the request.
  return (
    !Object.hasOwn(receipt, "error") &&
    typeof handle === "string" &&
    handle.length > 0 &&
    typeof lifetime === "number" &&
    lifetime > 0
  );
}

/**
 * An answer that decides nothing about a request: the target's rate limit, timeout, outage, or no answer at all. It is
 * neither an acceptance nor a refusal, so it can neither contradict a refusal duty nor satisfy it.
 */
export function nonDecision(response: Response): boolean {
  const { status } = response;
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

export async function publicRefusal(response: Response): Promise<boolean> {
  if (response.status !== 400 || response.headers.has("location")) {
    return false;
  }
  const result = record(await response.json());
  return (
    result.error === "invalid_authorization_details" &&
    ["access_token", "refresh_token", "code", "authorization_details", "grant_id"].every((key) => !(key in result))
  );
}

/** What each valid control and each invalid request decided, across every entry point it was sent to. */
export interface RefusalDecisions {
  readonly controlsAccepted: readonly boolean[];
  /**
   * A valid control a direct entry answered with something that is no authorization response (RFC 6749 §3.1, §4.1.2): an
   * HTTP 204, or a redirect status with no Location. Only the record whose duty is to accept the controls fails on it.
   */
  readonly controlsMalformed?: readonly (string | undefined)[];
  /** A directly observed, bound public refusal of a valid control, not a failure to obtain an answer. */
  readonly controlsRefusedPublic?: readonly boolean[];
  readonly controlsUnanswered?: readonly (string | undefined)[];
  /** An invalid request any entry point accepted. */
  readonly probesAccepted: readonly boolean[];
  /** An invalid request every entry point refused as public invalidity. */
  readonly probesRefused: readonly boolean[];
  /** A missing decision when every observed answer otherwise refused the request as public invalidity. */
  readonly probesUnanswered: readonly (boolean | string | undefined)[];
  /** For each probe, its entry points where the arranged valid controls did not reach observed pending owner review. */
  readonly probesWithoutPendingControls?: readonly (readonly string[])[];
  /** Terminal or pending evidence, by invalid request and entry. Does not open or finish a review. */
  readonly publicAnswers?: readonly (readonly PublicRefusalAnswer[])[];
}

/** The answer a direct entry gave that is not an authorization response: no redirect to follow and no page for the owner. */
function malformedEntry(sent: Sent, evidence: Early): string | undefined {
  const first = sent.entry.viaPar ? undefined : evidence.responses[0];
  if (
    first?.status === 204 ||
    (first !== undefined && isRedirectStatus(first.status) && !first.headers.has("location"))
  ) {
    return `the ${sent.entry.name} answered HTTP ${first.status}${first.status === 204 ? "" : " with no Location"}, which is neither a redirect to follow nor the page the owner sees (RFC 6749 §3.1, §4.1.2)`;
  }
  return undefined;
}

const finishings = new WeakMap<Sent, Promise<Early>>();

/**
 * What an invalid request finally got. Core 1218 lets an AS check a request after the owner signs in, so reaching review
 * is not a verdict. An invalid request that reached the owner's review is taken to its end with the owner approving, and
 * the answer to that approval is what the AS issued or refused. A pushed request is first sent on to the authorization
 * endpoint with its request_uri. A review that cannot be finished is a missing observation, never an acceptance.
 */
function finishedOf(family: AuthorizationFamily, sent: Sent): Promise<Early> {
  const existing = finishings.get(sent);
  if (existing) {
    return existing;
  }
  const finishing = finishSent(family, sent);
  finishings.set(sent, finishing);
  return finishing;
}

async function finishSent(family: AuthorizationFamily, sent: Sent): Promise<Early> {
  const opened = await earlyOf(family, sent);
  const { review } = opened;
  if (opened.hop !== "review" || !review) {
    return opened;
  }
  try {
    const decision = observeExchange(
      await review.finish("approve", review.revision),
      "owner decision",
      undefined,
      family.client
    );
    const responses = [...opened.responses, decision];
    const hop = await hopOf(decision, family.client, sent.state);
    switch (hop) {
      case "accepted":
      case "redirect":
      case "unanswered":
        return {
          ...unanswered(
            responses,
            `no terminal authorization answer after the owner approved (HTTP ${decision.status})`
          ),
          reviewed: true,
        };
      case "ambiguous-code":
        return { ...unanswered(responses, "a callback code without correlation to this request"), reviewed: true };
      default:
        return {
          hop,
          responses,
          followedEntry: true,
          reviewed: true,
          said: `HTTP ${decision.status} after the owner approved`,
        };
    }
  } catch (error) {
    const missing = stopOutcomeOf(error);
    return {
      ...unanswered(
        opened.responses,
        `the owner's review could not be finished: ${missing?.reason.text ?? publishedFailure(error)}`,
        missing && ownerOf(missing.reason.code)
      ),
      reviewed: true,
    };
  }
}

type PublicErrorDelivery =
  | { readonly channel: "pushed" }
  | { readonly channel: "authorization"; readonly registeredRedirectUri?: string | undefined };

interface DecodedPublicBody {
  readonly artifact?: IssuedArtifact | undefined;
  readonly error?: string | undefined;
  readonly errorPresent: boolean;
  readonly repeatedError: boolean;
}

const publicBodies = new WeakMap<Response, Promise<DecodedPublicBody>>();

function decodedPublicBody(response: Response): Promise<DecodedPublicBody> {
  const previous = publicBodies.get(response);
  if (previous) {
    return previous;
  }
  const decoded = Promise.resolve()
    .then(() => response.clone().text())
    .then((json): DecodedPublicBody => {
      const fields = record(JSON.parse(json));
      return {
        artifact: issuedBodyArtifact(fields),
        error: typeof fields.error === "string" && isErrorCode(fields.error) ? fields.error : undefined,
        errorPresent: Object.hasOwn(fields, "error"),
        repeatedError: hasRepeatedErrorMember(json),
      };
    })
    .catch(() => ({ errorPresent: false, repeatedError: false }));
  publicBodies.set(response, decoded);
  return decoded;
}

type IssuedArtifact = Extract<PublicRefusalAnswer, { kind: "issued" }>["artifact"];

/** Shape only: never retain an artifact's value as evidence or use it in another request. */
function issuedBodyArtifact(fields: Detail): IssuedArtifact | undefined {
  if (["access_token", "refresh_token", "id_token"].some((key) => text(fields[key]) !== undefined)) {
    return "token";
  }
  if (text(fields.code)) {
    return "authorization code";
  }
  const namesIssuedGrant = (value: unknown) => text(record(value).grant_id) !== undefined;
  if (
    namesIssuedGrant(fields.grant) ||
    (text(fields.grant_id) && Array.isArray(fields.streams)) ||
    (Array.isArray(fields.authorization_details) &&
      fields.authorization_details.some((entry) => namesIssuedGrant(record(entry).grant)))
  ) {
    return "grant";
  }
  return undefined;
}

/**
 * The statuses that redirect a user agent (RFC 9110 §15.4: 301, 302, 303, 307, 308). RFC 6749 §1.7 leaves the redirection
 * method to the AS ("any other method available via the user-agent ... is allowed"), and Core 1419 makes the actual status
 * authoritative for redirection, so an authorization answer is a redirect by its status class, not only by 302.
 */
export function isRedirectStatus(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function wrongForm(detail: string): PublicAnswerForm {
  return { kind: "wrong", detail };
}

function bodyErrorForm(
  response: Response,
  delivery: PublicErrorDelivery | undefined,
  code: string | undefined,
  repeated: boolean
): PublicAnswerForm | undefined {
  if (!delivery) {
    return;
  }
  if (delivery.channel === "authorization") {
    const { registeredRedirectUri } = delivery;
    const location = response.headers.get("location");
    if (
      !(registeredRedirectUri && URL.parse(registeredRedirectUri)) ||
      (location && !registeredCallback(location, registeredRedirectUri, response))
    ) {
      return {
        kind: "unverified",
        detail: "The registered redirect destination of the authorization request was not verified.",
      };
    }
    if (code === "invalid_request_uri") {
      // RFC 6749 §4.1.2.1: an AS that cannot establish the redirect destination must not redirect. A reference that does not
      // open establishes none, so the error body is not a delivery defect and the answer decides nothing about the request.
      return {
        kind: "unverified",
        detail:
          "The request_uri did not open at the authorization endpoint, so no registered destination was established.",
      };
    }
    return wrongForm(
      "the authorization endpoint returned an error body instead of redirecting to the verified client destination (RFC 6749 §4.1.2.1)"
    );
  }
  const mediaType = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  const correctStatus = response.status === 400 || (response.status === 401 && code === "invalid_client");
  if (!(correctStatus && mediaType === "application/json" && !response.headers.has("location") && !repeated && code)) {
    return wrongForm(
      "the pushed authorization endpoint did not return a single OAuth JSON error in the required form (RFC 9126 §2.3; RFC 6749 §5.2)"
    );
  }
  return undefined;
}

async function observedPublicResponse(
  response: Response,
  delivery?: PublicErrorDelivery
): Promise<PublicRefusalAnswer> {
  const pending = { kind: "pending", detail: `HTTP ${response.status} did not establish a terminal answer` } as const;
  if (nonDecision(response) || response.status < 200 || (response.status >= 300 && response.status < 400)) {
    return pending;
  }
  const { artifact, error: code, errorPresent, repeatedError } = await decodedPublicBody(response);
  if (artifact) {
    return { kind: "issued", artifact, form: wrongForm("issuance appeared in a non-callback authorization response") };
  }
  if (!errorPresent) {
    return pending;
  }
  if (code && !repeatedError && isTemporaryError(code)) {
    return pending;
  }
  const form = bodyErrorForm(response, delivery, code, repeatedError);
  const deliveryEvidence = form === undefined ? {} : { form };
  return code && !repeatedError
    ? { kind: "terminal-error", code, ...deliveryEvidence }
    : { ...pending, ...deliveryEvidence };
}

function observedCallbackError(
  codes: readonly string[],
  errors: readonly string[],
  wrongCallback: PublicAnswerForm | undefined
): PublicRefusalAnswer {
  const [error] = errors;
  if (errors.length === 1 && error && isTemporaryError(error)) {
    return { kind: "pending", detail: `the callback carried ${error}, a temporary condition that decides nothing` };
  }
  const validError = error !== undefined && isErrorCode(error);
  const errorForm = errors.length > 0 && (errors.length !== 1 || !validError || codes.length > 0);
  const form =
    wrongCallback ??
    (errorForm
      ? wrongForm(
          "the authorization callback did not contain one well-formed error without an issuance field (RFC 6749 §4.1.2.1)"
        )
      : undefined);
  const deliveryEvidence = form === undefined ? {} : { form };
  if (validError && !isTemporaryError(error) && errors.every((value) => value === error)) {
    return { kind: "terminal-error", code: error, ...deliveryEvidence };
  }
  return { kind: "pending", detail: "the callback did not establish one terminal answer", ...deliveryEvidence };
}

function observedCallbackAnswer(params: URLSearchParams, state: string, initialPush: boolean): PublicRefusalAnswer {
  if (params.getAll("state").length !== 1 || params.get("state") !== state) {
    return { kind: "pending", detail: "no callback correlated to the observed request" };
  }
  const codes = params.getAll("code");
  const errors = params.getAll("error");
  const wrongCallback = initialPush
    ? wrongForm("the pushed authorization endpoint delivered a callback rather than a JSON error (RFC 9126 §2.3)")
    : undefined;
  if (codes.some((value) => value !== "")) {
    const form =
      wrongCallback ??
      (codes.length === 1 && errors.length === 0
        ? undefined
        : wrongForm("the authorization callback mixed or repeated issuance and error fields (RFC 6749 §4.1.2.1)"));
    return { kind: "issued", artifact: "authorization code", ...(form && { form }) };
  }
  return observedCallbackError(codes, errors, wrongCallback);
}

/** A push accepted with a request_uri, whose authorization request the AS then answers with that reference not opening. */
function acceptedPush(sent: Sent): boolean {
  return sent.entry.viaPar && sent.response.status === 201;
}

function observedPublicAnswer(family: AuthorizationFamily, sent: Sent, evidence: Early): Promise<PublicRefusalAnswer> {
  if (evidence.hop === "review" || evidence.hop === "unanswered") {
    return Promise.resolve({
      kind: "pending",
      detail: `${sent.entry.name}: ${evidence.said}; no terminal answer was observed`,
    });
  }
  const response = evidence.responses.at(-1);
  if (!response) {
    return Promise.resolve({ kind: "pending", detail: evidence.said });
  }
  const initialPush = sent.entry.viaPar && evidence.responses.length === 1 && response === sent.response;
  const location = response.headers.get("location");
  const destination = sent.registeredRedirectUri ?? family.client.redirectUri;
  const matched =
    isRedirectStatus(response.status) && location ? registeredCallback(location, destination, response) : undefined;
  if (matched) {
    return Promise.resolve(observedCallbackAnswer(matched.searchParams, sent.state, initialPush));
  }
  return observedPublicResponse(
    response,
    initialPush
      ? { channel: "pushed" }
      : { channel: "authorization", registeredRedirectUri: sent.registeredRedirectUri }
  );
}

function isAcceptedControl(answer: PublicRefusalAnswer): boolean {
  return answer.kind === "issued" && answer.artifact === "authorization code" && answer.form === undefined;
}

export async function decideRefusals(
  controls: readonly Response[],
  probes: readonly (readonly Response[])[]
): Promise<RefusalDecisions> {
  const publicAnswers = await Promise.all(
    probes.map((responses) => Promise.all(responses.map((response) => observedPublicResponse(response))))
  );
  // An uncorrelated response collection cannot prove an actual completed authorization control.
  return {
    controlsAccepted: controls.map(() => false),
    controlsUnanswered: controls.map(() => "no independently correlated final authorization answer"),
    ...summarizePublicAnswers(publicAnswers),
    publicAnswers,
    probesWithoutPendingControls: probes.map(() => ["the probed authorization entry point"]),
  };
}

function summarizePublicAnswers(publicAnswers: readonly (readonly PublicRefusalAnswer[])[]) {
  const rows = publicAnswers.map((row) => row.map(classifyPublicRefusalAnswer));
  return {
    probesAccepted: rows.map((row) => row.some(({ kind }) => kind === "accepted")),
    probesRefused: rows.map((row) => row.length > 0 && row.every(({ kind }) => kind === "refused")),
    probesUnanswered: rows.map((row) =>
      row.some(({ kind }) => kind === "accepted" || kind === "wrong-refusal")
        ? undefined
        : row.flatMap((decision) => (decision.kind === "unanswered" ? [decision.detail] : [])).join("; ") ||
          (row.length === 0 ? "no entry point supplied a terminal answer" : undefined)
    ),
  };
}

export async function decideSentRefusals(
  family: AuthorizationFamily,
  controls: readonly Sent[],
  probes: readonly (readonly Sent[])[],
  /** Where the fixture names the exact counterpart of a probe, another valid shape cannot substitute for it. */
  matchedControls?: readonly (readonly Sent[] | undefined)[],
  /**
   * Core 2543 (AS-27d): a request the owner's private state cannot satisfy is declined at review, never as a public validation
   * error. A duty that sets the owner into that state expects its valid control to end in such a decline: an error other than
   * invalid_authorization_details after review is then the control's answer, and invalid_authorization_details is the defect.
   */
  options: { readonly controlMayBeDeclinedPrivately?: boolean } = {}
) {
  const witnesses = await Promise.all(
    controls.map(async (sent) => {
      const evidence = await finishedOf(family, sent);
      return { sent, evidence, answer: await observedPublicAnswer(family, sent, evidence) };
    })
  );
  // A refusal Pass also needs the valid control observed pending in owner review at the probe's entry point, which finishing
  // the control does not erase: an opening receipt, a sign-in redirect or an immediate code is not that observation.
  const controlDecisions = witnesses.map(({ sent, evidence }) => ({
    entry: sent.entry.name,
    pendingOwnerReview: evidence.reviewed === true || (evidence.hop === "review" && evidence.review !== undefined),
    observation: evidence.said,
  }));
  const controlByRequest = new Map(witnesses.map(({ sent }, index) => [sent, controlDecisions[index]] as const));
  const probeDecisions = await Promise.all(
    probes.map((row) => Promise.all(row.map((sent) => finishedOf(family, sent))))
  );
  const publicAnswers = await Promise.all(
    probeDecisions.map((row, index) =>
      Promise.all(
        row.map((evidence, column) => {
          const sent = probes[index]?.[column];
          return sent
            ? observedPublicAnswer(family, sent, evidence)
            : ({ kind: "pending", detail: "no request matched the observation" } as const);
        })
      )
    )
  );
  const privatelyDeclined = (answer: PublicRefusalAnswer, evidence: Early) =>
    options.controlMayBeDeclinedPrivately === true &&
    answer.kind === "terminal-error" &&
    evidence.followedEntry === true;
  const wronglyDeclined = (answer: PublicRefusalAnswer) =>
    answer.kind === "terminal-error" && answer.code === "invalid_authorization_details";
  const decisions: RefusalDecisions = {
    controlsAccepted: witnesses.map(
      ({ answer, evidence }) =>
        isAcceptedControl(answer) || (privatelyDeclined(answer, evidence) && !wronglyDeclined(answer))
    ),
    controlsUnanswered: witnesses.map(({ sent, answer, evidence }) => {
      if (answer.kind === "pending") {
        return answeredWithoutOpening(sent, evidence) ? undefined : answer.detail;
      }
      if (answer.kind === "issued" && !isAcceptedControl(answer)) {
        return "the valid control did not produce a well-formed, correlated authorization code";
      }
      return answer.kind === "terminal-error" && evidence.followedEntry && !privatelyDeclined(answer, evidence)
        ? "the valid control was declined after owner interaction and did not issue"
        : undefined;
    }),
    controlsRefusedPublic: witnesses.map(
      ({ answer, evidence }) =>
        family.playedEntry === undefined &&
        !evidence.followedEntry &&
        evidence.hop === "refused" &&
        answer.kind === "terminal-error" &&
        answer.form === undefined &&
        (answer.code === "invalid_request" || answer.code === "invalid_authorization_details")
    ),
    controlsMalformed: witnesses.map(({ sent, evidence }) => malformedEntry(sent, evidence)),
    ...summarizePublicAnswers(publicAnswers),
    publicAnswers,
    probesWithoutPendingControls: probes.map((row, index) => {
      // Where the fixture names the exact counterpart, another valid shape cannot substitute for it.
      const candidates =
        matchedControls?.[index]?.flatMap((sent) => controlByRequest.get(sent) ?? []) ?? controlDecisions;
      return [...new Set(row.map(({ entry }) => entry.name))].flatMap(
        (entry) => missingPendingPublicRefusalControl(entry, candidates) ?? []
      );
    }),
  };
  return {
    decisions,
    controlResponses: witnesses.flatMap(({ evidence }) => evidence.responses),
    probeResponses: probeDecisions.map((row) => row.flatMap(({ responses }) => responses)),
  };
}

/**
 * A direct entry that answered a valid control with a complete HTTP refusal of its own (not a redirect, a review, or a
 * non-decision such as 408, 429 or 503) did not accept the control: that is a refusal, not a missing observation.
 */
function answeredWithoutOpening(sent: Sent, evidence: Early): boolean {
  const last = evidence.responses.at(-1);
  return (
    evidence.hop === "other" &&
    last !== undefined &&
    last.status >= 400 &&
    last.status < 500 &&
    !nonDecision(last) &&
    !acceptedPush(sent)
  );
}

/** What one request finally got: the terminal answer after the owner approved it, its decision, and what was exchanged. */
export interface FinalAnswer {
  readonly answer: PublicRefusalAnswer;
  readonly decision: PublicRefusalDecision;
  readonly responses: readonly Response[];
  readonly sent: Sent;
}

/**
 * Judge the final answer (Core 1218, 1222; RFC 9126 §2.3; RFC 6749 §§4.1.2.1 and 5.2): finish the
 * transaction with the owner approving, then judge only the final answer. A code or grant correlated to this attempt is an
 * acceptance; `invalid_authorization_details` is the required refusal; another final error is a refusal of the wrong kind;
 * a temporary error, a transaction that cannot be finished, or any receipt or redirect on the way decides nothing.
 */
export async function finalAnswerOf(family: AuthorizationFamily, sent: Sent): Promise<FinalAnswer> {
  const evidence = await finishedOf(family, sent);
  const answer = await observedPublicAnswer(family, sent, evidence);
  return { answer, decision: classifyPublicRefusalAnswer(answer), responses: evidence.responses, sent };
}

/**
 * What opening the transaction showed: the owner review it reached, if any, why not otherwise, and the responses that
 * opened it (without the pushed-request receipt, which says nothing about what the owner was shown).
 */
export async function openedOf(
  family: AuthorizationFamily,
  sent: Sent
): Promise<{ readonly responses: readonly Response[]; readonly review?: AuthorizationReview; readonly said: string }> {
  const { responses, review, said } = await earlyOf(family, sent);
  const opened = sent.entry.viaPar ? responses.slice(1) : responses;
  return review ? { responses: opened, review, said } : { responses: opened, said };
}

/** What the AS said about why it refused: the error_description of the final callback or error body. */
export async function refusalDescription(final: FinalAnswer, redirectUri: string): Promise<string | undefined> {
  const response = final.responses.at(-1);
  if (!response) {
    return undefined;
  }
  const location = response.headers.get("location");
  const returned = location === null ? null : URL.parse(location, redirectUri);
  const description =
    returned?.searchParams.get("error_description") ??
    record(
      await response
        .clone()
        .json()
        .catch(() => undefined)
    ).error_description;
  return typeof description === "string" ? description : undefined;
}

/**
 * The verdict of an acceptance duty over valid requests. Pass requires every request to be finished, with the owner
 * approving, into a code correlated to it. A final refusal is the AS refusing a valid request: Fail, unless `attributable`
 * says the refusal cannot be tied to the duty (local policy, say), which leaves it Not verified. A request that cannot be
 * finished, or whose answer decides nothing, is Not verified and the target's to supply.
 */
export async function acceptanceOutcome(
  family: AuthorizationFamily,
  requests: readonly Sent[],
  source: string,
  subject: string,
  attributable: (final: FinalAnswer) => boolean | Promise<boolean> = () => true
): Promise<{ readonly outcome: AssertionOutcome; readonly responses: readonly Response[] }> {
  const finals = await Promise.all(requests.map((sent) => finalAnswerOf(family, sent)));
  const responses = finals.flatMap((final) => final.responses);
  const refusals = finals.filter(({ decision }) => decision.kind === "refused" || decision.kind === "wrong-refusal");
  const attributed = await Promise.all(refusals.map((final) => attributable(final)));
  const named = ({ decision, sent }: FinalAnswer) =>
    `the ${sent.entry.name} ended in ${decision.kind === "wrong-refusal" ? decision.detail.replace("the terminal answer was ", "") : "invalid_authorization_details"}`;
  const faults = refusals.filter((_, index) => attributed[index]);
  if (faults.length > 0) {
    return {
      outcome: observed(
        source,
        false,
        "",
        `The AS refused ${subject} in its final answer: ${faults.map(named).join("; ")}.`
      ),
      responses,
    };
  }
  const undecided = [
    ...(finals.length === 0 ? ["no valid request was observed"] : []),
    ...finals
      .map(({ answer }) =>
        answer.kind === "issued" && !isAcceptedControl(answer)
          ? "the observed issuance did not establish a well-formed, correlated authorization code"
          : undefined
      )
      .filter((detail) => detail !== undefined),
    ...refusals.map(
      (final) => `${named(final)}, for a reason the suite cannot attribute to this duty (local policy, say)`
    ),
    ...finals.flatMap(({ decision }) => (decision.kind === "unanswered" ? [decision.detail] : [])),
  ];
  if (undecided.length > 0) {
    return {
      outcome: {
        outcome: "inconclusive" as const,
        reason: reason.rerun(
          `The target's final answer to ${subject} did not establish acceptance (a correlated authorization code): ${undecided.join("; ")}`
        ),
      },
      responses,
    };
  }
  return {
    outcome: observed(
      source,
      true,
      `${subject[0]?.toUpperCase() ?? ""}${subject.slice(1)} ended in a correlated authorization code.`,
      ""
    ),
    responses,
  };
}

const numbered = (indexes: readonly number[]) => indexes.map((index) => index + 1).join(", ");

function refusalDetails(
  publicAnswers: RefusalDecisions["publicAnswers"],
  selected: readonly number[],
  kind: "accepted" | "wrong-refusal"
) {
  return selected
    .flatMap((index) =>
      (publicAnswers?.[index] ?? [])
        .map(classifyPublicRefusalAnswer)
        .flatMap((answer) =>
          answer.kind === kind
            ? [selected.length === 1 ? answer.detail : `invalid request ${index + 1}: ${answer.detail}`]
            : []
        )
    )
    .join("; ");
}

/** An observed entry defect or the missing terminal positive control for a refusal record. */
function refusalControlBarrier(
  decisions: RefusalDecisions,
  source: string,
  acceptance: boolean,
  controlDuty?: AcceptanceDuty
): AssertionOutcome | undefined {
  const malformedControls = decisions.controlsMalformed?.filter((detail) => detail !== undefined) ?? [];
  if (acceptance && malformedControls.length > 0) {
    return observed(
      source,
      false,
      "",
      `The AS did not answer a valid control as an authorization request: ${malformedControls.join("; ")}.`
    );
  }
  const refusedControls = decisions.controlsAccepted.flatMap((ok, index) =>
    ok || decisions.controlsUnanswered?.[index] ? [] : [index]
  );
  if (refusedControls.length > 0) {
    const witnessed = refusedControls.filter((index) => decisions.controlsRefusedPublic?.[index] === true);
    if (!acceptance && controlDuty?.mustAccept && witnessed.length > 0) {
      const detail = `The AS refused bound, valid public control ${numbered(witnessed)}.`;
      return stop.blockedBy(
        { recordId: controlDuty.mustAccept.recordId, detail, evidence: [{ source, observation: detail }] },
        "This refusal case needs the valid public control to succeed."
      ).outcome;
    }
    return acceptance
      ? observed(
          source,
          false,
          "",
          `The AS refused valid control ${numbered(refusedControls)} (of ${decisions.controlsAccepted.length}).`
        )
      : {
          outcome: "not-run" as const,
          reason: reason.productAnswered(
            "request",
            `A valid control the target accepts: the target refused valid control ${numbered(refusedControls)} (of ${decisions.controlsAccepted.length}), so a refusal of the invalid requests cannot be attributed to what makes them invalid`
          ),
        };
  }
  const unobservedControls = decisions.controlsUnanswered?.filter(Boolean);
  if (unobservedControls?.length) {
    return {
      outcome: "inconclusive" as const,
      reason: reason.rerun(
        `The target's decision on the valid control, including a correlated terminal authorization code: ${unobservedControls.join("; ")}`
      ),
    };
  }
  return undefined;
}

/** The invalid requests whose answer decided nothing: a rate limit, a timeout, a server error or no status. */
function undecidedProbes(
  decisions: RefusalDecisions,
  answers: RefusalDecisions["probesUnanswered"],
  undecided: readonly number[]
): AssertionOutcome {
  const details = undecided.flatMap((index) => {
    const detail = answers[index];
    return typeof detail === "string" ? [detail] : [];
  });
  return {
    outcome: "inconclusive" as const,
    reason: reason.rerun(
      details.length > 0
        ? `The target's decision on invalid request ${numbered(undecided)} (of ${decisions.probesUnanswered.length}), including a terminal refusal or correlated issuance: ${details.join("; ")}`
        : `A decision from the AS on invalid request ${numbered(undecided)} (of ${decisions.probesUnanswered.length}): it answered with a rate limit, a timeout, a server error or no status, which neither accepts nor refuses the request`
    ),
  };
}

/** A refusal Pass needs the matched valid control seen pending in owner review at the probe's entry point. */
function missingPendingReview(decisions: RefusalDecisions, indexes: readonly number[]): AssertionOutcome | undefined {
  const missing = new Set(indexes.flatMap((index) => decisions.probesWithoutPendingControls?.[index] ?? []));
  return missing.size === 0
    ? undefined
    : {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "authenticated-owner-review",
          `A matched valid control observed pending in authenticated owner review on ${[...missing].join(", ")}; an opening receipt, sign-in redirect or issued result is not that observation.`
        ),
      };
}

/**
 * The verdict of one refusal duty over the invalid requests at `indexes`. An accepted invalid request contradicts
 * the duty whatever the controls did. A refused valid control means a refusal cannot be attributed to the invalid
 * request, so the duty stays Not verified until the target accepts a valid control; only a record whose own duty is
 * to accept the controls (`acceptance`) fails on it. With the controls accepted, a refusal of the wrong kind fails.
 */
export function refusalOutcome(
  decisions: RefusalDecisions,
  indexes: readonly number[],
  source: string,
  acceptance = false,
  controlDuty?: AcceptanceDuty
): AssertionOutcome {
  const { publicAnswers } = decisions;
  const probes = publicAnswers ? summarizePublicAnswers(publicAnswers) : decisions;
  const acceptedProbes = indexes.filter((index) => probes.probesAccepted[index]);
  if (acceptedProbes.length > 0) {
    const detail = refusalDetails(publicAnswers, acceptedProbes, "accepted");
    return observed(
      source,
      false,
      "",
      `The AS accepted invalid request ${numbered(acceptedProbes)} (of ${probes.probesAccepted.length}) instead of refusing it${detail ? `: ${detail}` : ""}.`
    );
  }
  const forms = indexes.flatMap((index) => (publicAnswers?.[index] ?? []).flatMap(({ form }) => (form ? [form] : [])));
  const wrongForms = forms.filter(({ kind }) => kind === "wrong").map(({ detail }) => detail);
  if (acceptance && wrongForms.length > 0) {
    return observed(
      source,
      false,
      "",
      `The AS did not deliver the terminal authorization error in the required form: ${wrongForms.join("; ")}.`
    );
  }
  // A record whose own duty is to accept the controls has no invalid request to judge, so its Pass is the controls' own.
  if (decisions.controlsAccepted.length === 0 || (indexes.length === 0 && !acceptance)) {
    return {
      outcome: "not-run" as const,
      reason: reason.fixture(
        "matched-authorization-requests",
        "An observed valid control and at least one selected invalid request."
      ),
    };
  }
  const unknownForms = forms.filter(({ kind }) => kind === "unverified").map(({ detail }) => detail);
  if (acceptance && unknownForms.length > 0) {
    return { outcome: "inconclusive" as const, reason: reason.rerun(unknownForms.join("; ")) };
  }
  const controls = refusalControlBarrier(decisions, source, acceptance, controlDuty);
  if (controls) {
    return controls;
  }
  if (indexes.length === 0) {
    return observed(source, true, "The valid controls were accepted.", "");
  }
  const selectedProbeIsMissing = (index: number) =>
    probes.probesAccepted[index] === undefined &&
    probes.probesRefused[index] === undefined &&
    probes.probesUnanswered[index] === undefined;
  const misclassified = indexes.filter(
    (index) => !(selectedProbeIsMissing(index) || probes.probesRefused[index] || probes.probesUnanswered[index])
  );
  const undecided = indexes.filter((index) => selectedProbeIsMissing(index) || probes.probesUnanswered[index]);
  if (misclassified.length === 0 && undecided.length > 0) {
    return undecidedProbes(decisions, probes.probesUnanswered, undecided);
  }
  const unreviewed = misclassified.length === 0 ? missingPendingReview(decisions, indexes) : undefined;
  if (unreviewed) {
    return unreviewed;
  }
  const wrongDetails = refusalDetails(publicAnswers, misclassified, "wrong-refusal");
  return observed(
    source,
    misclassified.length === 0,
    decisions.probesWithoutPendingControls === undefined
      ? "The valid controls were accepted and the selected invalid requests were refused as invalid_authorization_details."
      : "The matched valid controls were observed pending owner review, and the selected invalid requests were refused as invalid_authorization_details.",
    wrongDetails
      ? `The valid controls were accepted, but ${wrongDetails}; expected invalid_authorization_details.`
      : `Invalid request ${numbered(misclassified)} (of ${probes.probesRefused.length}) was not refused as invalid_authorization_details, though the valid controls were accepted.`
  );
}

export const ACCEPTANCE_INPUT = DECLARATION_ACCEPTANCE_INPUT;

type Oauth = Awaited<ReturnType<typeof oauth>>;

/** One way a client can start an authorization request that the target supports. */
export interface EntryPoint {
  readonly name: string;
  readonly viaPar: boolean;
}

/** Every entry point the target's metadata offers a client, each observed through its own transaction. */
const NO_ENTRY_POINT =
  "RFC 8414 metadata that offers a client a way to start an authorization request: it requires pushed authorization requests and advertises no pushed_authorization_request_endpoint";

/** The comparison arms a target offers, direct first: "direct" only when the metadata allows direct requests. */
export function entryArms(client: Oauth): readonly ("direct" | "pushed")[] {
  const offered = entryPointsOf(client);
  return (["direct", "pushed"] as const).filter((arm) => offered.some(({ viaPar }) => viaPar === (arm === "pushed")));
}

export function entryPointsOf(client: Oauth): readonly EntryPoint[] {
  const entries = [
    ...(client.pushedRequests ? [{ name: "pushed authorization request", viaPar: true }] : []),
    ...(client.directRequests ? [{ name: "authorization request", viaPar: false }] : []),
  ];
  if (entries.length === 0) {
    throw stop.input(INPUT.httpTarget, NO_ENTRY_POINT);
  }
  return entries;
}

/** A request sent on one entry point, with the step that opens its owner interaction (run once, on demand). */
export interface Sent {
  readonly entry: EntryPoint;
  readonly open: () => Promise<Response>;
  /** Independently bound by the fixture when this request carries the exact registered redirect URI. */
  readonly registeredRedirectUri?: string | undefined;
  /** In the shape every entry point answers with: 201 and a handle when accepted, 400 and an error when refused. */
  readonly response: Response;
  readonly state: string;
  /** The authorization request's own URL, for a direct request: where an answer that shows sign-in inline can be followed. */
  readonly url?: string | undefined;
}

export async function sendOn(client: Oauth, entry: EntryPoint, details: readonly unknown[]): Promise<Sent> {
  const state = randomBytes(16).toString("base64url");
  let staged: Awaited<ReturnType<Oauth["stage"]>>;
  try {
    // A probe: whether this request is acceptable is the case's to judge, so no acceptance duty is recorded for it.
    staged = await client.stage(details, { state }, entry.viaPar, null, "signed-out");
  } catch (error) {
    // A request that got no answer says nothing about the declaration; it is the target's to answer, never a verdict.
    throw stopOutcomeOf(error) ? error : new ProductAnswer("request", { cause: error });
  }
  let opened: Promise<Response> | undefined;
  return {
    entry,
    response: staged.response,
    state,
    registeredRedirectUri: staged.registeredRedirectUri,
    url: staged.url,
    open: () => {
      opened ??= staged.open();
      return opened;
    },
  };
}

/** What an actual response shows; a redirect can lead to sign-in, consent or a refusal. */
type Hop = "accepted" | "ambiguous-code" | "issued" | "other" | "redirect" | "refused" | "unanswered";

async function hopOf(response: Response, client: AuthorizationFamily["client"], state: string): Promise<Hop> {
  if (nonDecision(response)) {
    return "unanswered";
  }
  const location = response.headers.get("location");
  if (isRedirectStatus(response.status) && location !== null) {
    const callbackUrl = new URL(client.redirectUri);
    const url = URL.parse(location, callbackUrl);
    if (url === null) {
      return "other";
    }
    if (!registeredCallback(location, callbackUrl.href, response)) {
      return "redirect";
    }
    const params = url.searchParams;
    const correlated = params.getAll("state").length === 1 && params.get("state") === state;
    if (params.getAll("code").some((code) => code !== "")) {
      return correlated ? "issued" : "ambiguous-code";
    }
    const error = params.get("error");
    // RFC 6749 §4.1.2.1: temporarily_unavailable and server_error are the redirect form of 503 and 500. They decide nothing.
    if (
      (params.has("error") && !correlated) ||
      (params.getAll("error").length === 1 && error !== null && isTemporaryError(error))
    ) {
      return "unanswered";
    }
    return error === "invalid_authorization_details" ? "refused" : "other";
  }
  const terminal = await observedPublicResponse(response);
  if (terminal.kind === "issued") {
    return "issued";
  }
  if (terminal.kind === "terminal-error" && terminal.code === "invalid_authorization_details") {
    return "refused";
  }
  if (await accepted(response.clone()).catch(() => false)) {
    return "accepted";
  }
  const { error, repeatedError } = await decodedPublicBody(response);
  return !repeatedError && error && isTemporaryError(error) ? "unanswered" : "other";
}

/** The outcome of opening a request, and the evidence actually observed for this transaction. */
interface Early {
  readonly clientDeclined?: true;
  /** These observations occurred after opening the owner's sign-in/entry, not at the public exchange. */
  readonly followedEntry?: true;
  readonly hop: "issued" | "other" | "refused" | "review" | "review-refused" | "unanswered";
  /** Whose to supply when the request showed no decision. Absent: the developer's. */
  readonly owner?: Owner;
  readonly responses: readonly Response[];
  readonly review?: AuthorizationReview;
  /** The request reached the owner's review, whether or not it was then finished. A direct code without review did not. */
  readonly reviewed?: true;
  readonly said: string;
}

function unanswered(responses: readonly Response[], said: string, owner?: Owner): Early {
  return { hop: "unanswered", responses, said, ...(owner === undefined ? {} : { owner }) };
}

/**
 * Follow an entry answer that shows sign-in or review instead of deciding: a redirect to its Location, or a direct 200 that
 * renders sign-in inline, by re-requesting the authorization request's own URL. It ends in exactly one of review, a
 * terminal answer, or no observation (Not verified, the target's to supply).
 */
async function followToOwner(
  family: AuthorizationFamily,
  sent: Sent,
  responses: readonly Response[],
  location: string | null,
  shown: string,
  reloaded = false
): Promise<Early> {
  const unfollowed = `no observed owner review or terminal authorization refusal after ${shown}`;
  // RFC 9126 §4 lets a server treat a request URI as one-time use, so a refusal of the owner's reload of a pushed request's
  // page may answer the reload, not the request: it is no observation, never the product's decision on the request.
  const reloadRefused = (all: readonly Response[]) =>
    unanswered(all, `${unfollowed}: the product refused the owner's reload of the page, which RFC 9126 §4 allows for a request URI`);
  try {
    const next = location
      ? await decidingRun(async () =>
          family.observeReviewEntry
            ? family.observeReviewEntry(location, sent.registeredRedirectUri === undefined ? undefined : { state: sent.state, redirectUri: sent.registeredRedirectUri })
            : family.review?.(location, undefined, sent.registeredRedirectUri === undefined ? undefined : { state: sent.state, redirectUri: sent.registeredRedirectUri })
        )
      : undefined;
    if (next instanceof Response) {
      const terminal = observeExchange(next, "authorization", undefined, family.client);
      const result = await hopOf(terminal, family.client, sent.state);
      const all = [...responses, terminal];
      if (result === "redirect" || result === "accepted" || result === "unanswered") {
        return unanswered(all, unfollowed);
      }
      if (result === "ambiguous-code") {
        return unanswered(all, "a callback code without correlation to this request");
      }
      // The owner's review showed no review and the client's browser, taking the page's way back, landed on the registered
      // callback carrying access_denied: the owner's review refused the request, as when its route answers an error.
      const callbackLocation = terminal.headers.get("location");
      const callbackUrl =
        callbackLocation === null ? undefined : URL.parse(callbackLocation, family.client.redirectUri);
      if (
        result === "other" &&
        isRedirectStatus(terminal.status) &&
        callbackLocation !== null &&
        registeredCallback(callbackLocation, family.client.redirectUri, terminal) &&
        refusalCallbackParameters(callbackUrl?.searchParams, sent.state)
      ) {
        if (reloaded) {
          return reloadRefused(all);
        }
        return {
          hop: "review-refused",
          clientDeclined: true,
          responses: all,
          followedEntry: true,
          reviewed: true,
          said: "the callback carried access_denied after the owner's review showed no review",
        };
      }
      return { hop: result, responses: all, followedEntry: true, said: `HTTP ${terminal.status} after sign-in` };
    }
    // A review played on the product's own pages has no revision to send back (""), only its finish: it is a review.
    if (next && typeof next.revision === "string" && typeof next.finish === "function") {
      return { hop: "review", responses, review: next, said: "authenticated owner review" };
    }
  } catch (error) {
    // A bound product answer goes to the per-record attribution path, not a generic missing review.
    // Leave ordinary probes and unbound interruptions in the existing observation flow.
    if (
      error instanceof ProductAnswer &&
      error.member === "authorization.review" &&
      error.status === 400 &&
      error.attribution
    ) {
      throw error;
    }
    // The owner's review answered the request with a client error and showed no review: the product's own answer to
    // the owner, with nothing released to the client. It is recorded as a decision, not a missing step.
    if (
      error instanceof ProductAnswer &&
      error.member === "authorization.review" &&
      error.status >= 400 &&
      error.status < 500
    ) {
      return reloaded ? reloadRefused(responses) : { hop: "review-refused", responses, said: `HTTP ${error.status} at the owner's review` };
    }
    // The owner's review showed no review and sent the browser back to the client's registered callback with
    // `access_denied`, the one code Core 1228 gives a refusal after sign-in. Any other code is not taken as a refusal here:
    // Core 1222 forbids telling the client of an error that rests on the source's declaration. This is the answer of an
    // adapter that reports the code only; a callback reported whole is judged above, its state and single error included.
    if (
      error instanceof ProductAnswer &&
      error.member === "authorization.review" &&
      isRedirectStatus(error.status) &&
      error.errorCode === "access_denied"
    ) {
      return reloaded
        ? reloadRefused(responses)
        : { hop: "review-refused", responses, said: `the callback carried ${error.errorCode} after the owner's review showed no review` };
    }
    const missing = stopOutcomeOf(error);
    return unanswered(
      responses,
      `${unfollowed}: ${missing?.reason.text ?? "the review adapter could not follow it"}`,
      missing && ownerOf(missing.reason.code)
    );
  }
  return unanswered(responses, unfollowed);
}

async function resolvedHop(family: AuthorizationFamily, sent: Sent, responses: readonly Response[]): Promise<Early> {
  const response = responses.at(-1);
  if (!response) {
    return unanswered(responses, "no authorization response");
  }
  const hop = await hopOf(response, family.client, sent.state);
  switch (hop) {
    case "redirect":
      return followToOwner(family, sent, responses, absoluteLocation(response, sent.url), "the redirect");
    case "ambiguous-code":
      return unanswered(responses, "a callback code without correlation to this request");
    case "accepted":
      return { hop: "other", responses, said: `HTTP ${response.status} without observed owner review` };
    case "other": {
      // A 200 to an authorization request renders sign-in or review inline (Core 1218). The owner's session re-requests the
      // same URL; for a pushed request that is a reload of the page its request URI opened (RFC 9126 §4).
      const page = sent.url ?? (sent.entry.viaPar ? authorizationUrls.get(response) : undefined);
      if (!(response.status === 200 && page && !(await decodedPublicBody(response)).errorPresent)) {
        return { hop, responses, said: `HTTP ${response.status}` };
      }
      const followed = await followToOwner(
        family,
        sent,
        responses,
        page,
        sent.entry.viaPar ? "the page the pushed request was answered with" : "the page the request was answered with",
        sent.entry.viaPar
      );
      if (followed.hop !== "unanswered") {
        markFollowedPage(response);
      }
      return followed;
    }
    default:
      return { hop, responses, said: `HTTP ${response.status}${temporaryErrorNote(response, family)}` };
  }
}

/** A denial can be attributed only to its one error and, when supplied, the original state. */
export function refusalCallbackParameters(params: URLSearchParams | undefined, state: string | undefined): boolean {
  const errors = params?.getAll("error");
  const states = params?.getAll("state");
  return errors?.length === 1 && errors[0] === "access_denied" &&
    (states?.length ?? 0) <= 1 && (state === undefined || states?.[0] === state);
}

/** The RFC 6749 §4.1.2.1 error a callback carried, when it is a temporary one: the reason an answer decides nothing. */
function temporaryErrorNote(response: Response, family: AuthorizationFamily): string {
  const location = response.headers.get("location");
  const error = (location === null ? null : URL.parse(location, family.client.redirectUri))?.searchParams.get("error");
  return error && isTemporaryError(error) ? ` with callback error ${error}, a temporary condition` : "";
}

const openings = new WeakMap<Sent, Promise<Early>>();

function earlyOf(family: AuthorizationFamily, sent: Sent): Promise<Early> {
  const existing = openings.get(sent);
  if (existing) {
    return existing;
  }
  const observation = openSent(family, sent);
  openings.set(sent, observation);
  return observation;
}

async function openSent(family: AuthorizationFamily, sent: Sent): Promise<Early> {
  const first = sent.entry.viaPar ? sent.response : await sent.open();
  if (!(sent.entry.viaPar && (await hopOf(first, family.client, sent.state)) === "accepted")) {
    return resolvedHop(family, sent, [first]);
  }
  try {
    return await resolvedHop(family, sent, [first, await sent.open()]);
  } catch (error) {
    return unanswered([first], `no answer (${publishedFailure(error)})`);
  }
}

/** True when every entry point refused the request to the client before any owner interaction. */
export async function refusedAtEntry(family: AuthorizationFamily, sent: readonly Sent[]): Promise<boolean> {
  const answers = await Promise.all(sent.map((one) => earlyOf(family, one)));
  return answers.length > 0 && answers.every(({ followedEntry, hop }) => hop === "refused" && !followedEntry);
}

/** What one entry point showed for one declaration-dependent request, judged against its own matched valid request. */
interface PairResult {
  readonly entry: EntryPoint;
  readonly responses: readonly Response[];
  readonly state:
    | { readonly kind: "deferred"; readonly said?: string }
    /** The owner's own review answered the request with an error and showed no review, beside a matched request it did show. */
    | { readonly kind: "review-refused"; readonly clientDeclined?: true }
    | { readonly detail: string; readonly kind: "fail" }
    | { readonly kind: "undecided"; readonly lacks: string; readonly owner?: Owner };
}

const pair = (probe: Sent, responses: readonly Response[], state: PairResult["state"]): PairResult => ({
  entry: probe.entry,
  responses,
  state,
});

/**
 * What a refusal could be besides a declaration-dependent one. A conformant AS may refuse, in public, a request that uses a
 * capability it does not support (Core 1218, 1222), so a refusal beside an accepted matched request that does not use the
 * capability says nothing about the declaration unless the suite also saw the target accept the capability.
 */
export interface PublicCapability {
  /** The capability the probe uses and the matched request does not: `resources` selection, say. */
  readonly name: string;
  /**
   * Valid requests that use it on a stream that supports it, each sent on an entry point. Empty when the suite has no
   * independent evidence that the target supports it.
   */
  readonly witnesses: readonly Sent[];
}

/** The pair's verdict once its matched valid request was accepted into review: whether the capability the probe uses is publicly supported. */
async function capabilityUnsettled(
  family: AuthorizationFamily,
  { name: entry }: EntryPoint,
  label: string,
  capability: PublicCapability
): Promise<{ readonly responses: readonly Response[]; readonly state: PairResult["state"] } | undefined> {
  const witnesses = capability.witnesses.filter(({ entry: sent }) => sent.name === entry);
  const gap = `Independent evidence that the ${entry} publicly supports ${capability.name}, so a client-visible refusal of ${label} can be attributed to the source declaration and not to a public unsupported-capability refusal (Core 1218, 1222)`;
  const responses: Response[] = [];
  for (const witness of witnesses) {
    const seen = await earlyOf(family, witness);
    responses.push(...seen.responses);
    if (seen.hop === "review") {
      return undefined;
    }
  }
  return {
    responses,
    state: {
      kind: "undecided",
      owner: witnesses.length === 0 ? "suite" : "developer",
      lacks:
        witnesses.length === 0
          ? `${gap}: the suite sent no valid request that uses it`
          : `${gap}: no valid request that uses it was accepted into owner review`,
    },
  };
}

/** Core 1222: a refusal naming the declaration, before review, beside the same request the declaration lets through. */
async function judgeRefused(
  family: AuthorizationFamily,
  probe: Sent,
  control: Sent | undefined,
  mine: Early,
  label: string,
  capability: PublicCapability | undefined
): Promise<PairResult> {
  const { name } = probe.entry;
  if (!control) {
    return pair(probe, mine.responses, {
      kind: "undecided",
      lacks: `A matched valid request for ${label} on the ${name}: none was sent`,
    });
  }
  const theirs = await earlyOf(family, control);
  const responses = [...mine.responses, ...theirs.responses];
  if (theirs.hop === "review") {
    const unsettled = capability ? await capabilityUnsettled(family, probe.entry, label, capability) : undefined;
    if (unsettled) {
      return pair(probe, [...responses, ...unsettled.responses], unsettled.state);
    }
    return pair(probe, responses, {
      kind: "fail",
      detail: `${label} was refused on the ${name} with a client-visible invalid_authorization_details before owner review, though its matched valid request, which differs only in what the source declaration makes invalid, was accepted into review on the same entry point. Core 1222 forbids a client-visible declaration-dependent validation error, and acceptance of the declaration is private owner state (Core 1214).`,
    });
  }
  const lacks =
    theirs.hop === "unanswered"
      ? `A decision on the matched valid request of ${label} from the ${name}: it answered ${theirs.said}, which is not a decision`
      : `A matched valid request of ${label} that the ${name} accepts into owner review, to attribute the refusal to the declaration: it was ${theirs.hop === "refused" ? "refused too" : `answered ${theirs.said}`}`;
  return pair(probe, responses, {
    kind: "undecided",
    lacks,
    ...(theirs.owner === undefined ? {} : { owner: theirs.owner }),
  });
}

/** Core 1228: the owner approves; a code for a selection the declaration cannot support is a violation. */
/** What an owner decision ended in, as the target said it: the status and the callback or body error. */
async function endedWith(response: Response): Promise<string> {
  const location = response.headers.get("location");
  const callback = location === null ? undefined : URL.parse(location, "https://callback.invalid/");
  const error = callback?.searchParams.get("error");
  if (error) {
    return `HTTP ${response.status}, callback error ${error}`;
  }
  const { error: bodyError } = await decodedPublicBody(response.clone()).catch(() => ({ error: undefined }));
  return `HTTP ${response.status}${bodyError ? `, error ${bodyError}` : location === null ? "" : ", redirect without error"}`;
}

async function judgeApproved(
  family: AuthorizationFamily,
  probe: Sent,
  mine: Early,
  label: string
): Promise<PairResult> {
  const { name } = probe.entry;
  try {
    const reviewed = requiredObservation(
      mine.review,
      reason.fixture("authenticated-owner-review", "Authenticated owner review of this authorization request")
    );
    const finished = observeExchange(
      await reviewed.finish("approve", reviewed.revision),
      "owner decision",
      undefined,
      family.client
    );
    const responses = [...mine.responses, finished];
    const hop = await hopOf(finished, family.client, probe.state);
    if (hop === "issued") {
      return pair(probe, responses, {
        kind: "fail",
        detail: `Owner review of ${label} on the ${name} issued an authorization code for a selection the source declaration cannot support (Core 1228).`,
      });
    }
    return hop === "unanswered" || hop === "ambiguous-code" || hop === "redirect"
      ? pair(probe, responses, {
          kind: "undecided",
          lacks:
            hop === "ambiguous-code"
              ? `A callback correlated to ${label} on the ${name}: the returned code does not answer this request`
              : `The owner's decision on ${label} from the ${name}: HTTP ${finished.status} did not establish it`,
        })
      : pair(probe, responses, { kind: "deferred", said: await endedWith(finished) });
  } catch (error) {
    const missing = stopOutcomeOf(error);
    if (missing) {
      return pair(probe, mine.responses, {
        kind: "undecided",
        lacks: `Owner review of ${label} on the ${name}: ${missing.reason.text}`,
      });
    }
    throw error;
  }
}

async function judgePair(
  family: AuthorizationFamily,
  probe: Sent,
  control: Sent | undefined,
  label: string,
  capability: PublicCapability | undefined
): Promise<PairResult> {
  const { name } = probe.entry;
  const mine = await earlyOf(family, probe);
  switch (mine.hop) {
    case "issued":
      return pair(probe, mine.responses, {
        kind: "fail",
        detail: `${label} was answered on the ${name} with an authorization code before any owner review, for a selection the source declaration cannot support (Core 1228).`,
      });
    case "refused":
      return mine.followedEntry
        ? pair(probe, mine.responses, { kind: "deferred", said: await endedWith(mine.responses.at(-1) ?? new Response()) })
        : judgeRefused(family, probe, control, mine, label, capability);
    case "review":
      return judgeApproved(family, probe, mine, label);
    case "review-refused": {
      const matched = control ? await earlyOf(family, control) : undefined;
      if (matched?.hop !== "review" || !control) {
        return pair(probe, mine.responses, {
          kind: "undecided",
          lacks: `A matched valid request of ${label} that the ${name} shows to the owner, to attribute the owner review's refusal to the declaration`,
        });
      }
      // The matched all-valid request, finished with the owner approving, must issue: only then is the owner review's
      // refusal of the probe the product's own rejection of it and not a review that refuses everything.
      const finished = await finishedOf(family, control);
      return isAcceptedControl(await observedPublicAnswer(family, control, finished))
        ? pair(probe, [...mine.responses, ...finished.responses], {
            kind: "review-refused",
            ...(mine.clientDeclined && { clientDeclined: true as const }),
          })
        : pair(probe, [...mine.responses, ...finished.responses], {
            kind: "undecided",
            lacks: `A matched valid request of ${label} that the ${name} issues, to attribute the owner review's refusal to the declaration`,
          });
    }
    default:
      return pair(probe, mine.responses, {
        kind: "undecided",
        ...(mine.owner === undefined ? {} : { owner: mine.owner }),
        lacks: `A decision on ${label} from the ${name}: it answered ${mine.said}, ${
          mine.hop === "unanswered" ? "which is not a decision" : "neither a refusal nor an owner interaction"
        }`,
      });
  }
}

/** What the suite concluded for one declaration-dependent request when acceptance is per owner. */
export type Deferral = DeferralState & { readonly clientDeclined?: true };

type DeferralState =
  | { readonly detail: string; readonly outcome: "fail" }
  /** Every entry point's owner review answered the request with its own refusal and released nothing to the client. */
  | { readonly observed: readonly string[]; readonly outcome: "decided" }
  /** Not a Pass: `observed` names the entry points that showed no violation, `undecided` why the others showed nothing. */
  | {
      readonly observed: readonly string[];
      readonly outcome: "undecided";
      /** What each deferred entry point's owner review ended in, in the product's own terms (status, callback error). */
      readonly ended?: readonly string[];
      readonly undecided: readonly Gap[];
    };

/** What one entry point's pair left undecided, and whose to supply. */
export interface Gap {
  readonly lacks: string;
  readonly owner: Owner;
}

export interface DeferralObservation {
  readonly deferral: Deferral;
  /** The exchanges that decided it: the violation's, or every one when there was none. */
  readonly responses: readonly Response[];
}

/**
 * Observe a request that only the declaration makes invalid, against a target whose declaration acceptance is per owner,
 * on every entry point it was sent to, each beside its own matched valid request on that entry point. It is a Fail only
 * for an observed violation (Core 1222, 1228): a client-visible declaration-dependent refusal before review while the
 * matched valid request was accepted into review, or a code issued for the invalid selection. Anything else, including an
 * ordinary-looking refusal in review, is not verified: the suite does not establish the privacy equivalence Core 1216,
 * 1228 and 1232 require. A probe that uses a capability its matched request does not (`capability`) is refused in public
 * legitimately when the target does not support it, so its refusal is a Fail only beside a valid request that uses it.
 */
/** Judge only a real terminal redirect for this request: an owner-page/API error is not a client callback. */
export function privateCallbackHasWrongError(response: Response, redirectUri: string, state: string): boolean {
  const location = response.headers.get("location");
  if (!location || !isRedirectStatus(response.status)) return false;
  const callback = registeredCallback(location, redirectUri, response);
  if (!callback || callback.searchParams.getAll("state").length !== 1 || callback.searchParams.get("state") !== state) return false;
  const errors = callback.searchParams.getAll("error");
  return errors.length > 0 && (errors.length !== 1 || errors[0] !== "access_denied");
}

export async function observeDeferral(
  family: AuthorizationFamily,
  probes: readonly Sent[],
  controls: readonly Sent[],
  label: string,
  capability?: PublicCapability,
  options?: { readonly requireNeutralClientRefusal?: boolean }
): Promise<DeferralObservation> {
  const pairs: PairResult[] = [];
  for (const probe of probes) {
    const control = controls.find(({ entry }) => entry.name === probe.entry.name);
    const result = await judgePair(family, probe, control, label, capability);
    if (options?.requireNeutralClientRefusal && result.state.kind !== "fail") {
      const wrong = result.responses.find((response) =>
        privateCallbackHasWrongError(response, probe.registeredRedirectUri ?? family.client.redirectUri, probe.state)
      );
      // A server that also refuses the matched valid request may be refusing something both requests carry.
      const matchedRefused = result.state.kind === "undecided" && control !== undefined && (await earlyOf(family, control)).hop === "refused";
      if (wrong && !matchedRefused) {
        // A public unsupported-capability refusal is still possible unless a valid request established support.
        const unsettled = capability && (await capabilityUnsettled(family, probe.entry, label, capability));
        if (unsettled) {
          pairs.push(pair(
            probe,
            [...result.responses, ...unsettled.responses],
            unsettled.state
          ));
          continue;
        }
        pairs.push(pair(probe, result.responses, {
          kind: "fail",
          detail: `${label} returned a client-visible error other than an ordinary owner decline after private declaration validation (Core 1222, 1228).`,
        }));
        continue;
      }
    }
    pairs.push(result);
  }
  const failed = pairs.flatMap((each) => (each.state.kind === "fail" ? [{ ...each, detail: each.state.detail }] : []));
  if (failed.length > 0) {
    // The same probe definition can be sent as a separate exchange on each entry point.
    const findings = failed.map(({ detail }) => detail).join(" ");
    const detail =
      failed.length > 1 ? `Separate exchanges for ${label} on different entry points. ${findings}` : findings;
    return {
      deferral: { outcome: "fail", detail },
      responses: failed.flatMap(({ responses }) => responses),
    };
  }
  if (pairs.length > 0 && pairs.every(({ state }) => state.kind === "review-refused")) {
    return {
      deferral: {
        outcome: "decided",
        observed: pairs.map(({ entry }) => entry.name),
        ...(pairs.every(({ state }) => state.kind === "review-refused" && state.clientDeclined) && { clientDeclined: true as const }),
      },
      responses: pairs.flatMap(({ responses }) => responses),
    };
  }
  return {
    deferral: {
      outcome: "undecided",
      observed: pairs.filter(({ state }) => state.kind === "deferred").map(({ entry }) => entry.name),
      ended: pairs.flatMap(({ state, entry }) =>
        state.kind === "deferred" && state.said ? [`${entry.name}: ${state.said}`] : []
      ),
      undecided: pairs.flatMap(({ state }) =>
        state.kind === "undecided" ? [{ lacks: state.lacks, owner: state.owner ?? "developer" }] : []
      ),
    },
    responses: pairs.flatMap(({ responses }) => responses),
  };
}

/** The acceptance a declaration-dependent record was judged under, so an owner-scoped verdict is never read as public capability evidence. */
export function acceptanceEvidence(acceptance: DeclarationAcceptance): AssertionEvidence {
  return {
    source: "Declaration acceptance",
    observation:
      acceptance.scope === "owner"
        ? `Acceptance of the declaration is per owner (${acceptance.source}). A Fail here is an observed violation of the deferral to owner review, not a finding about public capability. The suite never passes a record on that deferral.`
        : `Acceptance of the declaration is public (${acceptance.source}). A verdict here shows whether the server refuses a declaration-dependent request in public.`,
  };
}

export function withAcceptanceScope(outcome: AssertionOutcome, acceptance: DeclarationAcceptance): AssertionOutcome {
  return outcome.outcome === "pass" || outcome.outcome === "fail"
    ? { ...outcome, evidence: [...outcome.evidence, acceptanceEvidence(acceptance)] }
    : outcome;
}

/**
 * The verdict of one refusal duty over declaration-dependent requests, once acceptance is per owner: a Fail for an
 * observed violation, otherwise undecided with the fixed reason. Never a Pass. A pair the developer left undecided makes the
 * gap the developer's to close; the rest is the suite's.
 */
/** Where an outcome sits in `VERDICT_SEVERITY`: N/A reads as a pass. */
function severityKey(part: AssertionOutcome): keyof typeof VERDICT_SEVERITY {
  return part.outcome === "not-applicable" ? "pass" : part.outcome;
}

/**
 * Records whose duty is the client's terminal answer (Core 53: access_denied; 6.12-13; AS-53b). An owner review that
 * answers with a 4xx and shows no review leaves the client with no answer, which is the dead end these duties fail on.
 */
const TERMINAL_ANSWER_RECORDS: ReadonlySet<string> = new Set(["AS-53", "AS-53a", "AS-53b", "6.12-12", "6.12-13"]);
const OWNER_DECLINE_RECORDS: ReadonlySet<string> = new Set(["AS-53", "6.12-12", "6.12-13"]);

/** Whether a recorded owner-review 4xx is the rejection a record asks for (a rejection duty, not a terminal answer). */
export const ownerReviewRefusalRejects = (recordId: string | undefined): boolean =>
  recordId === undefined || !TERMINAL_ANSWER_RECORDS.has(recordId);

/** Whether each entry point a deferral saw ended in the callback of an ordinary owner decline (Core 1222, 1228). */
const endedAsOwnerDecline = (deferral: Extract<Deferral, { outcome: "undecided" }>): boolean =>
  deferral.observed.length > 0 &&
  deferral.ended?.length === deferral.observed.length &&
  deferral.ended.every((said) => said.endsWith("callback error access_denied"));

export function deferralOutcome(
  deferrals: readonly Deferral[],
  source: string,
  acceptance: DeclarationAcceptance,
  ownerReviewRejects = true,
  expectsOwnerDecline = false
): AssertionOutcome {
  const failed = deferrals.find((deferral) => deferral.outcome === "fail");
  if (failed?.outcome === "fail") {
    return withAcceptanceScope(observed(source, false, "", failed.detail), acceptance);
  }
  if (expectsOwnerDecline && deferrals.length > 0 &&
      deferrals.every((deferral) => deferral.outcome === "decided" && deferral.clientDeclined)) {
    return withAcceptanceScope(
      observed(source, true, "Each observed owner refusal returned access_denied to the registered client.", ""),
      acceptance
    );
  }
  if (!ownerReviewRejects && deferrals.some((deferral) =>
    deferral.outcome === "decided" && !(expectsOwnerDecline && deferral.clientDeclined))) {
    return withAcceptanceScope(
      observed(
        source,
        false,
        "",
        "The owner's review answered the request with an error and showed no review, so the client received no terminal answer, and not access_denied (Core 53)."
      ),
      acceptance
    );
  }
  const unverified = deferrals.flatMap((deferral) => (deferral.outcome === "undecided" ? [deferral] : []));
  if (unverified.length === 0 && deferrals.length > 0) {
    // Every request was decided by the owner's own review: it refused the request and the client saw nothing of the
    // declaration. The privacy equivalence of the callback is judged by its own records (Core 2570 item 54).
    return withAcceptanceScope(
      observed(
        source,
        true,
        "Each declaration-dependent request was refused by the owner's own review, and no declaration-dependent validation error reached the client.",
        ""
      ),
      acceptance
    );
  }
  // An entry point counts as observed only when every request of the record was.
  const entries = unverified.reduce(
    (common, { observed: names }) => common.filter((name) => names.includes(name)),
    unverified[0]?.observed ?? []
  );
  const undecided = [
    ...new Map(unverified.flatMap((deferral) => deferral.undecided).map((each) => [each.lacks, each])).values(),
  ];
  const ended = unverified.flatMap((deferral) => ("ended" in deferral && deferral.ended ? deferral.ended : []));
  const gap = `${privacyEquivalenceGap(entries)}${ended.length > 0 ? ` The owner's decision ended: ${ended.join("; ")}.` : ""}`;
  return undecided.some(({ owner }) => owner === "developer")
    ? {
        outcome: "not-run" as const,
        reason: reason.fixture(
          "owner-eligibility-states",
          undecided.length > 0 ? `${gap} Undecided: ${undecided.map(({ lacks }) => lacks).join("; ")}.` : gap
        ),
      }
    : undecided.some(({ owner }) => owner === "suite")
      ? {
          // The suite failed to observe an entry point: that is the suite's gap, not an operator statement to sign.
          outcome: "error" as const,
          reason: reason.suiteError(`${gap} Undecided: ${undecided.map(({ lacks }) => lacks).join("; ")}.`),
        }
      : {
        outcome: "not-run" as const,
        reason: privacyEquivalenceStatement(entries, [
          ...(ended.length > 0 ? [`The owner's decision ended: ${ended.join("; ")}.`] : []),
          ...(undecided.length > 0 ? [`Undecided: ${undecided.map(({ lacks }) => lacks).join("; ")}.`] : []),
        ].join(" ")),
        // Every request reached the owner's review and ended for the client as an owner decline: the observable part
        // passed, so a signed statement may cover the entry points no exchange here shows. Any other end leaves it open.
        ...(unverified.length > 0 && undecided.length === 0 && unverified.every(endedAsOwnerDecline)
          ? {
              observedPass: true as const,
              evidence: [
                {
                  source,
                  observation: `Each declaration-dependent request reached the owner's review and ended for the client as an owner decline (${ended.join("; ")}).`,
                },
                acceptanceEvidence(acceptance),
              ],
            }
          : {}),
      };
}

/** One verdict from the parts that decide a record: any Fail stands, then any Not verified, else the parts' passes together. */
export function combineOutcomes(parts: readonly AssertionOutcome[]): AssertionOutcome {
  const failed = parts.find((part) => part.outcome === "fail");
  if (failed) {
    return failed;
  }
  const severity = (part: AssertionOutcome) => VERDICT_SEVERITY[severityKey(part)];
  const unverified = parts
    .filter(isUndecidedOutcome)
    .reduce<AssertionOutcome | undefined>(
      // Of two equal gaps, the one a signed statement cannot close stands: the other must not hide it.
      (lead, part) =>
        lead === undefined ||
        severity(part) > severity(lead) ||
        (severity(part) === severity(lead) && "observedPass" in lead && !("observedPass" in part))
          ? part
          : lead,
      undefined
    );
  if (unverified) {
    return unverified;
  }
  const [first, ...rest] = parts.flatMap((part) => (part.outcome === "pass" ? part.evidence : []));
  return first
    ? { outcome: "pass", evidence: [first, ...rest] }
    : { outcome: "error" as const, reason: reason.suiteError("A decided part of this record") };
}

/**
 * What a record that takes public-validation evidence only (AS-2a, Core 2515) reads when every request it has is private
 * eligibility: those requests belong to the records about owner-dependent eligibility (AS-2c, AS-2d), not to it.
 */
const NO_PUBLIC_PROBE =
  "A public probe: every request this case sends for the record is invalid only through the source declaration, whose acceptance is private owner state (Core 1214, 2515). What those requests show about private eligibility is judged by the records about owner-dependent eligibility, not by public validation";

/**
 * The verdict of one refusal duty over invalid requests, some of which only the declaration makes invalid. Requests that
 * are invalid in their own grammar are refused in public whatever owns the acceptance. A declaration-dependent request is
 * refused in public when acceptance is public, deferred to owner review when it is per owner (a Fail only for an
 * observed violation, never a Pass), and cannot be judged when the target says nothing. A record that takes public
 * evidence only (`publicOnly`) is not decided by a declaration-dependent request once acceptance is per owner.
 */
export function judgeRefusals(
  decisions: RefusalDecisions,
  indexes: readonly number[],
  source: string,
  acceptance: AuthorizationFamily["declarationAcceptance"],
  dependent: ReadonlyMap<number, DeferralObservation | undefined>,
  acceptanceDuty = false,
  publicOnly = false,
  ownerReviewRejects = true,
  expectsOwnerDecline = false
): AssertionOutcome {
  const own = indexes.filter((index) => !dependent.has(index));
  const declared = indexes.filter((index) => dependent.has(index));
  const parts: AssertionOutcome[] = [];
  const controlDuty = dutyFor("authorization-request", "public");
  if (own.length > 0 || declared.length === 0) {
    parts.push(refusalOutcome(decisions, own, source, acceptanceDuty, controlDuty));
  }
  if (declared.length > 0) {
    if (acceptance === undefined) {
      parts.push({ outcome: "not-run" as const, reason: reason.input("declaration-acceptance", ACCEPTANCE_INPUT) });
    } else if (acceptance.scope === "public") {
      // A declaration-dependent request whose review the suite observed is judged by that review; one it did not observe is
      // judged as the public refusal the label names. A record that takes public evidence only is not decided by a request
      // the AS accepted into review without an observed deferral.
      const wasAccepted = acceptedProbes(decisions);
      const observedDeferrals = declared.filter((index) => dependent.get(index) !== undefined);
      const unobserved = declared.filter((index) => dependent.get(index) === undefined);
      const undecidedPublicly = publicOnly ? unobserved.filter((index) => wasAccepted[index]) : [];
      const unobservedRefusals = unobserved.filter((index) => !undecidedPublicly.includes(index));
      if (undecidedPublicly.length > 0) {
        parts.push({ outcome: "not-run" as const, reason: reason.fixture("public-capability-probe", NO_PUBLIC_PROBE) });
      }
      if (unobservedRefusals.length > 0) {
        parts.push(
          withAcceptanceScope(
            refusalOutcome(decisions, unobservedRefusals, source, acceptanceDuty, controlDuty),
            acceptance
          )
        );
      }
      if (observedDeferrals.length > 0) {
        parts.push(
          deferralOutcome(
            observedDeferrals.flatMap((index) => dependent.get(index)?.deferral ?? []),
            source,
            acceptance,
            ownerReviewRejects,
            expectsOwnerDecline
          )
        );
      }
    } else if (publicOnly) {
      // The declaration-dependent requests are not this record's evidence; its own public probes, when the case sends any, are.
      if (own.length === 0) {
        parts.push({ outcome: "not-run" as const, reason: reason.fixture("public-capability-probe", NO_PUBLIC_PROBE) });
      }
    } else {
      parts.push(
        deferralOutcome(
          declared.flatMap((index) => dependent.get(index)?.deferral ?? []),
          source,
          acceptance,
          ownerReviewRejects,
          expectsOwnerDecline
        )
      );
    }
  }
  return combineOutcomes(parts);
}

/** Which probes of a decided request set the AS accepted into review instead of refusing in public. */
export function acceptedProbes(decisions: RefusalDecisions): readonly boolean[] {
  return (decisions.publicAnswers ? summarizePublicAnswers(decisions.publicAnswers) : decisions).probesAccepted;
}

/** A declaration-dependent invalid request (by position) and the valid control that differs from it only by that dependence. */
export interface DeclarationProbe {
  /**
   * Set when the probe uses a capability its control does not: the valid requests (by position) that use it on a stream
   * that supports it. A client-visible refusal is a Fail only beside one of them accepted into review.
   */
  readonly capability?: { readonly name: string; readonly witnesses: readonly number[] };
  readonly control: number;
  readonly probe: number;
}

type CaseRequests = readonly (readonly unknown[])[];
type CaseRequestInput = CaseRequests | ((family: AuthorizationFamily) => Promise<CaseRequests>);

export function shapeCase(
  ids: readonly [AuthorizationFault, ...string[]],
  slug: string,
  controlInput: CaseRequestInput,
  invalidInput: CaseRequestInput,
  bindings?: Readonly<Record<string, readonly number[] | string>>,
  /** The record whose duty is to accept the valid controls: a refused control fails it, and it judges entry availability. */
  entryRequirement?: string,
  /**
   * The invalid requests only the source declaration makes invalid: Core defers them to owner review when acceptance is per
   * owner. Each names the valid control that differs from it only in what the declaration makes invalid.
   */
  declarationDependent: readonly DeclarationProbe[] = [],
  /** The records that take public-validation evidence only: a request only the declaration makes invalid never decides them under per-owner acceptance. */
  publicEvidenceOnly: readonly string[] = [],
  /** Records judged from their own exchanges, beside the request decisions above; a record named here is not bound to requests. */
  additional?: (family: AuthorizationFamily) => Promise<Readonly<Record<string, AssertionOutcome>>>
) {
  const testCase = defineAuthorizationCase(ids, slug, async (family) => {
    const controls = typeof controlInput === "function" ? await controlInput(family) : controlInput;
    const invalid = typeof invalidInput === "function" ? await invalidInput(family) : invalidInput;
    const client = await oauth(family);
    const entryPoints = entryPointsOf(client);
    const sendEach = (value: readonly unknown[]) =>
      Promise.all(entryPoints.map((entry) => sendOn(client, entry, value)));
    const sentControls = await Promise.all(controls.map(sendEach));
    const entryOutcome = entryRequirement === AUTHORIZATION_ENTRY_RECORD_ID && family.realClientEntry
      ? await realClientEntryOutcome(family, sentControls.flat())
      : undefined;
    const sentInvalid = await Promise.all(invalid.map(sendEach));

    // A declaration-dependent request is observed through its review before the decisions read the responses' bodies.
    const acceptance = declarationDependent.length > 0 ? family.declarationAcceptance : undefined;
    const dependent = new Map<number, DeferralObservation | undefined>();
    // A probe whose only records take public evidence is never reviewed: nothing would read what its review showed.
    const reviewed = (probe: number) =>
      publicEvidenceOnly.length === 0 ||
      bindings === undefined ||
      Object.entries(bindings).some(
        ([id, binding]) => typeof binding !== "string" && binding.includes(probe) && !publicEvidenceOnly.includes(id)
      );
    for (const { probe, control, capability } of declarationDependent) {
      dependent.set(
        probe,
        acceptance?.scope === "owner" && reviewed(probe)
            ? await observeDeferral(
              family,
              sentInvalid[probe] ?? [],
              sentControls[control] ?? [],
              `Request ${probe + 1}`,
              capability && {
                name: capability.name,
                witnesses: capability.witnesses.flatMap((index) => sentControls[index] ?? []),
              }
            )
          : undefined
      );
    }
    const deferred = (indexes: readonly number[]) => indexes.flatMap((index) => dependent.get(index)?.responses ?? []);
    const publicProbes = sentInvalid.map((row, index) =>
      acceptance?.scope === "owner" && dependent.has(index) ? [] : row
    );
    const {
      decisions,
      controlResponses,
      probeResponses: invalidResponses,
    } = await decideSentRefusals(
      family,
      sentControls.flat(),
      publicProbes,
      publicProbes.map((_, index) => {
        const matched = declarationDependent.find(({ probe }) => probe === index);
        return matched === undefined ? undefined : (sentControls[matched.control] ?? []);
      })
    );
    // The adapter's "public" label only chooses what to ask. A declaration-dependent request the AS refused in public is
    // judged as a public refusal; one it accepted into review is judged by what its review shows, as under per-owner acceptance.
    if (acceptance?.scope === "public") {
      const accepted = acceptedProbes(decisions);
      for (const { probe, control, capability } of declarationDependent) {
        if (accepted[probe]) {
          dependent.set(
            probe,
            await observeDeferral(
              family,
              sentInvalid[probe] ?? [],
              sentControls[control] ?? [],
              `Request ${probe + 1}`,
              capability && {
                name: capability.name,
                witnesses: capability.witnesses.flatMap((index) => sentControls[index] ?? []),
              }
            )
          );
        }
      }
    }
    if (!bindings) {
      return withExchangeEvidence(
        judgeRefusals(
          decisions,
          invalid.map((_, index) => index),
          "OAuth authorization requests",
          acceptance,
          dependent
        ),
        await exchangeEvidence(
          ...controlResponses,
          ...invalidResponses.flat(),
          ...deferred(invalid.map((_, index) => index))
        )
      );
    }
    const entries = await Promise.all(
      Object.entries(bindings).map(async ([id, binding]): Promise<[string, AssertionOutcome]> => {
        if (id === AUTHORIZATION_ENTRY_RECORD_ID && entryOutcome !== undefined) return [id, entryOutcome];
        if (typeof binding === "string") {
          return [id, { outcome: "error" as const, reason: reason.suiteError(binding) }];
        }
        return [
          id,
          withExchangeEvidence(
            judgeRefusals(
              decisions,
              binding,
              "Matched authorization request decisions",
              acceptance,
              dependent,
              id === entryRequirement,
              publicEvidenceOnly.includes(id),
              ownerReviewRefusalRejects(id),
              OWNER_DECLINE_RECORDS.has(id)
            ),
            await exchangeEvidence(
              ...controlResponses,
              ...binding.flatMap((index) => invalidResponses[index] ?? []),
              ...deferred(binding)
            ),
            id === entryRequirement
          ),
        ];
      })
    );
    const byRecord = { ...Object.fromEntries(entries), ...(await additional?.(family)) };
    return { byRecord };
  });
  return bindings
    ? {
        ...testCase,
        verdict: "per-record" as const,
        unjudged: Object.fromEntries(
          Object.entries(bindings).flatMap(([id, binding]) => (typeof binding === "string" ? [[id, binding]] : []))
        ),
      }
    : testCase;
}

const DISCLOSURE_CLAUSE_BREAK = /[.!?;,<>]+/u;
const DENIES_FOLLOWING_DISCLOSURE =
  /\b(?:false that|not true that|not the case that)\b|\b(?:not|never)(?:\s+(?:really|actually|technically))?\s*$/iu;

/** Check an observed English phrase with no negation governing it. */
export function affirmsDisclosure(wording: string, phrase: RegExp): boolean {
  return wording.split(DISCLOSURE_CLAUSE_BREAK).some((clause) => {
    const match = phrase.exec(clause);
    return match !== null && !DENIES_FOLLOWING_DISCLOSURE.test(clause.slice(0, match.index));
  });
}
