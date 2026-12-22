// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The authorization privacy fixture (`authorizationPrivacyFixture`) for a product that takes the client's request by push
// (flow `pushed-authorization-request`), built from the kit's routes and the run's second instance.
//
// Ineligibility, as this file defines it: the same owner and the same client, sent to two instances of the product. On
// the run's instance the suite has seeded its selection source and the owner holds one instance of it (eligible), and
// the request names a stream its declaration declares. On a second instance the run starts for the case, the suite
// declares the same source, and the request names a stream that declaration does not declare (ineligible): the signed
// adapter's private ineligibility (the resource server's undeclared-stream refusal), which the product opens
// exactly as an eligible request and explains only in the owner's review. A second instance with no connection is not
// ineligible on a product whose launch provisions the owner's connection on every boot: its review is an ordinary
// reviewable request and no explanation exists to capture. How the product ends that review is its
// own: the owner opens the review on the product's page, the page explains why nothing can be shared (read by the kit's
// `show` task as the region `eligibility`, a `capture` command), and the owner ends the review with the kit's `deny` task,
// which on that page is the product's control that returns the owner to the client. The client's callback is the answer.
//
// The pushed receipts (`pushed`) are the two products' answers to the same push, before any owner is known. The paired
// reviews (`reviewBoundary`) are: the eligible request declined by the owner, and the ineligible request ended by the
// product's page. Every client answer is the product's reply as the suite's recorder kept it; the adapter's account
// carries no correlation labels.

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AuthorizationPrivacyFixture, AuthorizationPrivacyTranscript, AuthorizationReviewEvent } from "../adapter.ts";
import type { OwnerOutcome } from "../browser/owner-pages.ts";
import { caseChannelFromEnv, type SecondInstance } from "../case-channel-client.ts";
import { stop } from "../case-stop.ts";
import { DATA_ACCESS } from "../client-selection.ts";
import { baseValues, connectionOf, declaredOrigins, type KitRun, routeContext } from "../kit/kit-config.ts";
import { plainObject, text } from "../kit/reply-reading.ts";
import { callRoute, declaredAddress, expandAddress, type RouteReply } from "../kit/route-template.ts";
import { sentRequestOf } from "../journey/api-approval.ts";
import { AuthorizationJourney, matchingOwnerCallback } from "../journey/authorization-journey.ts";
import { textClass } from "../published-failure.ts";
import { declarationDocumentMember } from "../seed/declaration-submit.ts";
import { SELECTION_CONNECTION, selectionDescriptors, selectionDocumentFor } from "../seed/selection-seed.ts";
import { SELECTION_FIXTURE } from "../selection-fixture.ts";
import { source as SELECTION_SOURCE } from "../standins/authorization.ts";
import { openRecovering } from "../kit/history-recovery.ts";
import { ownerSignerEntry } from "../browser/flip-pages-owner-browser.ts";
import { sessionOfPage, type PushedOwner } from "./flip-auth-pushed-approval.ts";
import { clientReturnOf, decideOnRoute, pageCannotCarryChoice } from "./flip-auth-review-capture.ts";
import { endPairedReview, type PageEnding } from "./paired-review-ending.ts";
import { promptProbesOf } from "./prompt-probes.ts";
import { clientHandleOf, successfulOf } from "./privacy-successful.ts";
import { kitIntrospect } from "../seed/token-introspect.ts";
import { authorizationOriginsOf, issuersOf } from "../authorization-origins.ts";

/** The region of the kit's `show` task that holds the page's explanation of an ineligible request. */
export const ELIGIBILITY_REGION = "eligibility";

export interface PrivacyParts {
  readonly run: KitRun;
  readonly owner: () => Promise<PushedOwner>;
  /** Seeds the suite's selection source on the run's instance (the eligible side); undefined when it was not seeded. */
  readonly selectionSource: () => Promise<{ readonly instanceId: string } | undefined>;
}

const lowerHeaders = (headers: Headers): Record<string, string> => Object.fromEntries([...headers].map(([name, value]) => [name.toLowerCase(), value]));

/** One client answer as the transcript shape, naming the exchange the recorder kept. */
const transcriptOf = (sent: RouteReply, requestState: string): AuthorizationPrivacyTranscript => {
  const request = sentRequestOf(sent);
  return {
    status: sent.reply.status,
    body: sent.reply.json ?? sent.reply.text,
    headers: lowerHeaders(sent.reply.headers),
    requestState,
    transactionStates: [],
    recorded: { method: request.method, url: request.url },
  };
};

/**
 * The user agent's delivery of the server's callback to the client: a GET of the callback's path and query on a
 * loopback listener that stands in for the client's registered callback host. The request is made through the
 * process's fetch, so the suite's recorder keeps it whole; the listener only answers 204. Returns the URL
 * requested, or undefined when the delivery did not complete. (Ported from the signed adapter's deliverCallback:
 * an arrival parsed out of a decision reply or a page was never itself a recorded request, so naming it left the
 * recorded-client-answers gate with no exchange to find.)
 */
export async function deliverCallback(callback: string, http: typeof fetch = fetch): Promise<string | undefined> {
  const parsed = URL.parse(callback);
  if (!parsed) {
    return;
  }
  const server = createServer((request, response) => {
    request.resume();
    response.writeHead(204).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") {
      return;
    }
    const url = `http://127.0.0.1:${address.port}${parsed.pathname}${parsed.search}`;
    const delivered = await http(url, { redirect: "manual" });
    await delivered.arrayBuffer().catch(() => undefined);
    return delivered.status === 204 ? url : undefined;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

const OWN_ISSUER = "<the issuer of the instance that answered>";

/** A callback from this review's actual listener, not from a replay or a parsed redirect. */
export function recordedReviewCallback(
  arrivalUrl: string | undefined, redirectUri: string, requestState: string, issuers: readonly string[] = []
): AuthorizationPrivacyTranscript | undefined {
  const arrived = arrivalUrl === undefined ? null : URL.parse(arrivalUrl);
  const observed = arrived && matchingOwnerCallback([arrived], 0, { state: requestState, redirectUri });
  if (!observed) return undefined;
  // The paired flows run on two instances the suite started at two addresses, so each answer names its own issuer
  // (RFC 9207). One mark stands for "this instance's own issuer"; any other `iss` is compared as sent.
  const callback = Object.fromEntries(observed.searchParams);
  if (callback.iss !== undefined && issuers.includes(callback.iss)) callback.iss = OWN_ISSUER;
  return {
    status: 200,
    body: null,
    headers: {},
    callback,
    requestState,
    transactionStates: [],
    recorded: { method: "GET", url: observed.href },
  };
}

/** The kit's run for the second instance: the same parameters, that instance's addresses and launcher values. */
export function secondRunOf(run: KitRun, second: SecondInstance): KitRun {
  const { values } = second;
  // The parameters document names the launcher's credential values (`launcher.envNames`); only those become secrets.
  const launcher = plainObject((run.parameters as unknown as Readonly<Record<string, unknown>>).launcher);
  const names = Array.isArray(launcher.envNames) ? launcher.envNames.filter((name): name is string => typeof name === "string") : [];
  const secrets = Object.fromEntries(names.flatMap((name) => (typeof values[name] === "string" ? [[name, values[name] as string]] : [])));
  const bases: Record<string, string> = {};
  // The launcher registered this instance's own listener, including its callback for preregistered clients.
  for (const name of ["as", "rs", "app", "callback"] as const) {
    if (typeof values[name] === "string" && values[name] !== "") bases[name] = values[name];
  }
  if (bases.as === undefined && bases.rs === undefined) {
    throw stop.control("second-instance", "the second instance's authorization or resource server address in its context");
  }
  // The second instance has its own owner wallet: the first instance's signer would sign for an account its page never asks for.
  const { signer: _first, ...rest } = run;
  return { ...rest, bases, secrets, ...ownerSignerEntry(run.parameters, secrets) };
}

/** The ordinary eligible request: the suite's selection source, its first stream, every field. */
export function ordinaryRequest() {
  const [stream] = selectionDescriptors().streams;
  if (stream === undefined) throw stop.control("seed", "a stream of the suite's selection source");
  return [
    {
      type: DATA_ACCESS,
      source: { id: SELECTION_SOURCE.id },
      purpose_code: "https://pdpp.dev/purpose/export",
      access_mode: "continuous",
      streams: [{ name: stream.name, fields: Object.keys(stream.properties) }],
    },
  ];
}

/**
 * A stream the selection source's retained declaration does not declare: the private reason a request is ineligible
 * (the signed adapter's `UNDECLARED_STREAM`). The request is otherwise the ordinary one, with the floor field the
 * signed adapter asked for, so nothing public about it differs but the stream name.
 */
export const UNDECLARED_STREAM = "fixture_undeclared_stream";

export function ineligibleRequest() {
  return [
    {
      type: DATA_ACCESS,
      source: { id: SELECTION_SOURCE.id },
      purpose_code: "https://pdpp.dev/purpose/export",
      access_mode: "continuous",
      streams: [{ name: UNDECLARED_STREAM, fields: [SELECTION_FIXTURE.floor] }],
    },
  ];
}

/** Push the request as the client with a fixed state, so the two instances get the same public input. */
async function push(run: KitRun, client: { readonly id: string; readonly redirectUri: string }, state: string, details: readonly unknown[]) {
  const route = run.parameters.routes?.pushedRequest;
  if (route === undefined) throw stop.control("owner-review", "the route pushedRequest");
  const verifier = randomBytes(32).toString("base64url");
  const values = {
    ...baseValues(run),
    clientId: client.id,
    redirectUri: client.redirectUri,
    state,
    responseType: "code",
    codeChallenge: createHash("sha256").update(verifier).digest("base64url"),
    codeChallengeMethod: "S256",
    authorizationDetails: details,
    authorizationDetailsJson: JSON.stringify(details),
  };
  const sent = await callRoute(route, values, routeContext(run));
  return { sent, values, verifier };
}

/** The consent entry for a pushed request, on an origin the kit declared. */
function entryOf(run: KitRun, values: Readonly<Record<string, unknown>>, requestUri: string): string {
  const entry = run.parameters.addresses?.consentEntry;
  if (entry === undefined) throw stop.control("owner-review", 'the "consentEntry" address the owner opens a pushed request at');
  return declaredAddress(expandAddress(entry, { ...values, requestUri }, run.secrets), declaredOrigins(run), "consent entry address");
}

/** The selection source as the product knows it: the source the owner credential for its review/decision routes is minted for. */
const selectionSourceAlias = (run: KitRun): string => run.parameters.sourceAliases?.[SELECTION_SOURCE.id] ?? SELECTION_SOURCE.id;

/** The page's explanation, from the region the kit's `show` task captured. */
const explanationOf = (outcome: OwnerOutcome): string | undefined =>
  outcome.ran.flatMap((task) => (task.captured?.[ELIGIBILITY_REGION]?.found ? [task.captured[ELIGIBILITY_REGION].text ?? ""] : [])).find((value) => value.trim() !== "");

/**
 * The explanation on the kit's review route itself, when the page captured none: a refused review answers the
 * owner's read of it with the reason in its error body (the signed adapter's refusedFlow read that body, then
 * denied the same session). Only a refusal (403, or 400 on some products) carries an explanation; a readable
 * review is not one, so an eligible flow gains nothing here.
 */
async function reviewExplanation(run: KitRun, owner: PushedOwner, url: string): Promise<string | undefined> {
  const sessionId = await sessionOfPage(run, owner, url).catch(() => undefined);
  if (sessionId === undefined) return undefined;
  const values = { ...baseValues(run), sessionId, sourceAlias: selectionSourceAlias(run) };
  // The signed run read the review on the authorization server itself (the declared owner-decision base plus
  // the session's review suffix, as the deny below is built), and the ineligible review answered 403 with the
  // explanation. That recorded read is the capture; the kit's reviewRead route is the product's consent page
  // route, which an ineligible flow may never record. Prefer the server review when the kit declares the base.
  const serverReview = ownerDecisionReviewUrl(run.parameters.addresses?.ownerDecision, values, sessionId);
  const route = serverReview !== undefined
    ? { as: "owner" as const, method: "GET", url: serverReview }
    : run.parameters.routes?.reviewRead;
  if (route === undefined) return undefined;
  const read = await callRoute(route, values, { ...routeContext(run, await owner.ownerSession()), scopedOwnerFirst: true }).catch(() => undefined);
  if (read === undefined || (read.reply.status !== 403 && read.reply.status !== 400)) return undefined;
  const body = plainObject(read.reply.json);
  const value = text(body.error_description) ?? text(body.message);
  return value !== undefined && value.trim() !== "" ? value : undefined;
}


/**
 * The owner's denial on the authorization server itself, when the kit declares an `ownerDecision` address: the
 * suite builds the decision address from that declared base plus its own known suffix, so the recorded answer
 * comes from the authorization endpoint's origin (the recorded-client-answers gate names that origin), not from
 * a broker origin the metadata does not name. No product path is named here; the base is the kit's declaration.
 * Undefined when the kit declares no such address, so the caller falls back to the declared decision route.
 */
export function ownerDecisionDenyUrl(address: string | undefined, bases: Readonly<Record<string, string>>, sessionId: string): string | undefined {
  if (address === undefined) return undefined;
  return `${expandAddress(address, bases, {})}/${encodeURIComponent(sessionId)}/deny`;
}

/** The owner's review on the authorization server itself, from the same declared base as the deny. */
export function ownerDecisionReviewUrl(address: string | undefined, bases: Readonly<Record<string, string>>, sessionId: string): string | undefined {
  if (address === undefined) return undefined;
  return `${expandAddress(address, bases, {})}/${encodeURIComponent(sessionId)}/review`;
}

async function denyOnOwnerDecision(
  run: KitRun,
  owner: Pick<PushedOwner, "ownerSession">,
  sessionId: string
): Promise<{ readonly reply: RouteReply; readonly arrival?: URLSearchParams } | undefined> {
  const values = { ...baseValues(run), sourceAlias: selectionSourceAlias(run) };
  const url = ownerDecisionDenyUrl(run.parameters.addresses?.ownerDecision, values, sessionId);
  if (url === undefined) return undefined;
  const reply = await callRoute(
    { as: "owner", method: "POST", url, headers: { "content-type": "application/json" }, body: {}, returns: { redirectUri: "$.redirect_uri" } },
    values,
    { ...routeContext(run, await owner.ownerSession()), scopedOwnerFirst: true }
  );
  const redirect = clientReturnOf(reply);
  return { reply, ...(redirect !== undefined && { arrival: new URL(redirect).searchParams }) };
}

/**
 * Deny through the kit-declared owner-decision address when present, else the declared decision route. This is
 * only the fallback for a page with no decision or return control (paired-review-ending.ts): the server's own
 * deny answers a redirect carrying the error without the client's state or iss, so a flow ended here cannot
 * match the recorded callback to the request the way the page's ending does.
 */
async function denyReview(run: KitRun, owner: PushedOwner, sessionId: string) {
  const routed = await denyOnOwnerDecision(run, owner, sessionId).catch(() => undefined);
  return routed?.arrival !== undefined ? routed : decideOnRoute(run, owner, { sessionId, revision: undefined, sourceAlias: selectionSourceAlias(run) }, "deny");
}

/** A page decision as the paired ending reads it: its arrival, or that the page offered no usable control. */
const pageEndingOf = (ended: { readonly outcome: OwnerOutcome; readonly arrival?: URLSearchParams } | undefined): PageEnding =>
  ended === undefined
    ? { pageHasNoControl: true }
    : { ...(ended.arrival !== undefined && { arrival: ended.arrival }), pageHasNoControl: ended.arrival === undefined && pageCannotCarryChoice(ended.outcome) };

/** The server-deny fallback for the session the page at `url` opened, when that session can be named. */
const serverDenyOf = (run: KitRun, owner: PushedOwner, url: string | undefined) => async () => {
  const sessionId = url === undefined ? undefined : await sessionOfPage(run, owner, url).catch(() => undefined);
  return sessionId === undefined ? undefined : denyReview(run, owner, sessionId).catch(() => undefined);
};

/**
 * One paired flow: push, the owner opens the review, the owner ends it with `deny` (decline on an eligible review; the
 * page's own return control on an ineligible one), and the client's callback. Undefined when the owner's page did not get
 * as far as a decision: the fixture then leaves the pair out and the case keeps its reason.
 */
async function reviewFlow(run: KitRun, owner: PushedOwner, state: string, details: readonly unknown[], allowExplainedProductReturn = false): Promise<{ readonly events: AuthorizationReviewEvent[]; readonly receipt: AuthorizationPrivacyTranscript; readonly callback?: AuthorizationPrivacyTranscript } | undefined> {
  const client = owner.client();
  const { sent, values } = await push(run, client, state, details);
  const receipt = transcriptOf(sent, state);
  const events: AuthorizationReviewEvent[] = [{ kind: "client", transcript: receipt }];
  const requestUri = sent.reply.status >= 200 && sent.reply.status < 300 ? text(plainObject(sent.reply.json).request_uri) : undefined;
  if (requestUri === undefined) {
    return { events, receipt };
  }
  const expected = { state, redirectUri: client.redirectUri };
  const opened = await openRecovering(run, () => owner.openReview(entryOf(run, values, requestUri), undefined, expected));
  let arrivalUrl: string | undefined;
  const chooseDeny = async (observeProductReturn = false): Promise<PageEnding> => {
    const decided = await owner.decideOpenReview("deny", opened, undefined, { observeProductReturn }).catch(() => undefined);
    arrivalUrl = decided?.arrivalUrl;
    return pageEndingOf(decided);
  };
  // The pushed receipt is already the product's answer: an ineligible page that explains/returns instead of
  // awaiting a decision still leaves the paired receipts to judge (AS-52 capability:par must not mask them).
  // It may also be the only place the owner-facing explanation appears (the signed adapter read it from the
  // refused review, then denied the same session for the client's answer):
  // capture that explanation here and end the session on the decision route, instead of dropping both.
  if (opened.outcome.kind !== "awaiting-decision") {
    // An already-returned outcome has captured page observations, but no current review URL.
    const reviewUrl = opened.outcome.kind === "stuck" ? opened.outcome.url : undefined;
    const explainedEarly = (reviewUrl === undefined ? undefined : await reviewExplanation(run, owner, reviewUrl)) ??
      explanationOf(opened.outcome);
    if (explainedEarly !== undefined) {
      events.push({ kind: "owner-authenticated" });
      events.push({ kind: "owner-eligibility-explained", text: explainedEarly });
    }
    // Only the ineligible branch can use an automatic return, and only after an owner-facing explanation was captured.
    // The eligible comparison still requires a genuine owner's decline.
    const observeProductReturn = allowExplainedProductReturn && explainedEarly !== undefined;
    const endedEarly = await endPairedReview(
      async (): Promise<PageEnding> => {
        if (opened.outcome.kind !== "returned") return chooseDeny(observeProductReturn);
        arrivalUrl = observeProductReturn ? opened.arrivalUrl : undefined;
        return !observeProductReturn || opened.arrival === undefined
          ? { pageHasNoControl: true }
          : { arrival: opened.arrival, pageHasNoControl: false };
      },
      serverDenyOf(run, owner, reviewUrl)
    );
    const callback = endedEarly === undefined || explainedEarly === undefined
      ? undefined
      : recordedReviewCallback(arrivalUrl, client.redirectUri, state, await issuersOf(run.bases));
    if (callback !== undefined) {
      events.push({ kind: "owner-interaction-completed" });
      events.push({ kind: "client", transcript: callback });
      return { events, receipt, callback };
    }
    return { events, receipt };
  }
  events.push({ kind: "owner-authenticated" });
  const explained = (await reviewExplanation(run, owner, opened.outcome.url)) ?? explanationOf(opened.outcome);
  if (explained !== undefined) events.push({ kind: "owner-eligibility-explained", text: explained });
  // End through the owner's page first: the page's decline is what sends the client its callback carrying the
  // request's state (and iss), as in the signed run. The server deny route answers a redirect with the error
  // alone, so it is only the fallback for a page that offers no decision control.
  const ended = await endPairedReview(
    () => chooseDeny(allowExplainedProductReturn && explained !== undefined),
    serverDenyOf(run, owner, opened.outcome.url)
  );
  const callback = ended === undefined ? undefined : recordedReviewCallback(arrivalUrl, client.redirectUri, state, await issuersOf(run.bases));
  if (callback === undefined) return { events, receipt };
  events.push({ kind: "owner-interaction-completed" });
  events.push({ kind: "client", transcript: callback });
  return { events, receipt, callback };
}

/**
 * One ordinary authorization the owner approved on the run's instance, redeemed by the client: the successful
 * result beside the paired refusals (the signed adapter's approvedFlow). The approved instance is the one the
 * owner's review named, read on the kit's review route when it names one, else the seeded instance.
 */
async function approvedFlow(run: KitRun, owner: PushedOwner, state: string, details: readonly unknown[], seededInstance: string) {
  const route = run.parameters.routes?.tokenExchange;
  if (route === undefined) return undefined;
  const client = owner.client();
  const { sent, values, verifier } = await push(run, client, state, details);
  const requestUri = sent.reply.status >= 200 && sent.reply.status < 300 ? text(plainObject(sent.reply.json).request_uri) : undefined;
  if (requestUri === undefined) return undefined;
  const opened = await owner.openReview(entryOf(run, values, requestUri), undefined, { state, redirectUri: client.redirectUri });
  if (opened.outcome.kind !== "awaiting-decision") return undefined;
  let instanceId = seededInstance;
  const reviewRoute = run.parameters.routes?.reviewRead;
  const sessionId = await sessionOfPage(run, owner, opened.outcome.url).catch(() => undefined);
  if (reviewRoute !== undefined && sessionId !== undefined) {
    const read = await callRoute(reviewRoute, { ...baseValues(run), sessionId, sourceAlias: selectionSourceAlias(run) }, routeContext(run, await owner.ownerSession())).catch(() => undefined);
    const streams = read?.reply.status === 200 && Array.isArray(read.returned.streams) ? read.returned.streams : [];
    const shown = streams.map(plainObject).find((stream) => text(stream.name) !== undefined);
    const instances = Array.isArray(shown?.instance_ids) ? shown.instance_ids : [];
    if (typeof instances[0] === "string" && instances[0] !== "") instanceId = instances[0];
  }
  const ended = await owner.decideOpenReview("approve", opened);
  const code = ended.arrival?.get("code") ?? undefined;
  if (code === undefined || code === null) return undefined;
  const redeemed = await callRoute(route, { ...baseValues(run), code, clientId: client.id, redirectUri: client.redirectUri, codeVerifier: verifier }, routeContext(run));
  const stream = selectionDescriptors().streams[0]?.name ?? SELECTION_FIXTURE.stream;
  // The client holds a pairwise handle for the approved instance, which differs from the identifier the owner's review named:
  // the product's own introspection of the token it issued maps one to the other. Without the route, or without exactly one
  // matching binding, the review's identifier stays and the case says it cannot tie the handle to the instance.
  const token = text(plainObject(redeemed.reply.json).access_token);
  const first = connectionOf(run, SELECTION_SOURCE.id, SELECTION_CONNECTION);
  const introspect = token === undefined ? undefined : kitIntrospect(run, () =>
    Promise.resolve({
      source: SELECTION_SOURCE.id,
      sourceAlias: run.parameters.sourceAliases?.[SELECTION_SOURCE.id] ?? SELECTION_SOURCE.id,
      ...(first !== undefined && { instance: first, instanceId: first }),
    })
  );
  const answer = token === undefined || introspect === undefined ? undefined : await introspect(token).catch(() => undefined);
  const handle = answer === undefined ? undefined : clientHandleOf(answer.body, stream, instanceId);
  return successfulOf(
    { status: redeemed.reply.status, body: redeemed.reply.json },
    { sourceId: SELECTION_SOURCE.id, stream, instanceId: handle ?? instanceId },
    // Streams of the same source the owner was never asked about and the grant omits (the signed adapter's canaries).
    [SELECTION_FIXTURE.optional, SELECTION_FIXTURE.dateTime]
  );
}

/**
 * Two identical pushes of the same request, a second apart so a time header can differ: the members that vary
 * between them are the product's per-transaction values (the signed adapter's controlPair). Without this pair
 * the paired receipts differ in their request references and the comparison cannot be made.
 */
async function controlPair(run: KitRun, owner: PushedOwner, state: string, details: readonly unknown[]) {
  const client = owner.client();
  const first = await push(run, client, state, details);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const second = await push(run, client, state, details);
  return first.sent.reply.status === 201 && second.sent.reply.status === 201
    ? ([transcriptOf(first.sent, state), transcriptOf(second.sent, state)] as const)
    : undefined;
}

/**
 * Declare the suite's selection source on a run's product, the way the seed does on the run's own: as the document when
 * the kit declares `declarationDocumentSubmit` (it carries the whole declaration), else by descriptors on `declarationSubmit`.
 */
export async function declareSelectionSource(run: KitRun): Promise<{ readonly accepted: boolean; readonly status?: number; readonly body?: unknown }> {
  const { document, presets, streams } = selectionDescriptors();
  const byDocument = declarationDocumentMember({ run, session: async () => undefined });
  if (byDocument) return (await byDocument(selectionDocumentFor(run, document))) ?? { accepted: false };
  const route = run.parameters.routes?.declarationSubmit;
  if (route === undefined) throw stop.control("declare.submit", "A route that submits the suite's selection source declaration");
  const { reply } = await callRoute(
    route,
    {
      ...baseValues(run),
      source: SELECTION_SOURCE.id,
      sourceAlias: run.parameters.sourceAliases?.[SELECTION_SOURCE.id] ?? SELECTION_SOURCE.id,
      streams: streams.map((stream) => ({ ...stream, views: stream.views.length > 0 ? stream.views : undefined })),
      presets,
      declaration: { source: { id: SELECTION_SOURCE.id, name: "Conformance selection fixture", version: SELECTION_FIXTURE.revision }, streams },
      document,
    },
    routeContext(run)
  );
  return { accepted: reply.status >= 200 && reply.status < 300, status: reply.status, body: reply.json };
}

/** The fixture, or null when the kit's entry is not a pushed request or the run cannot start a second instance. */
export function pushedPrivacyFixture(parts: PrivacyParts): (() => Promise<AuthorizationPrivacyFixture | null>) | undefined {
  const { run } = parts;
  const { pushedRequest, declarationSubmit, declarationDocumentSubmit } = run.parameters.routes ?? {};
  if (run.parameters.authorizationEntry?.flow !== "pushed-authorization-request" || pushedRequest === undefined || (declarationSubmit === undefined && declarationDocumentSubmit === undefined)) return undefined;
  return async () => {
    const channel = caseChannelFromEnv();
    if (channel === undefined || !(await channel.abilities()).secondInstance) {
      throw stop.control("second-instance", "a second instance of the product the run starts for the case, on which the owner holds no eligible instance");
    }
    // The kit's copy of the product's published record, checked against what this run observed (AS item 55). The suite
    // runs no matched comparison at these entry points, so a row that claims one is left to fail.
    const record = run.parameters.privacyRecord;
    const archive = record && { supportedEntryPoints: record.supportedEntryPoints, published: record.published, observations: [] };
    const seeded = await parts.selectionSource();
    if (seeded === undefined) return archive ? { archive } : null;
    const owner = await parts.owner();
    const second = await channel.secondInstance();
    const ineligibleRun = secondRunOf(run, second);
    let journey: AuthorizationJourney | undefined;
    try {
      // The same source is declared on the second instance, the way the seed declared it on the run's own.
      const declared = await declareSelectionSource(ineligibleRun);
      if (!declared.accepted) {
        throw stop.fixture(
          "second-instance-declaration",
          `the suite's selection source declared on the second instance (the product answered ${declared.status ?? "nothing"}${declared.body === undefined ? "" : ` with ${textClass("a declaration response body", declared.body)}`})`
        );
      }
      const details = ordinaryRequest();
      const state = randomBytes(12).toString("base64url");
      journey = await AuthorizationJourney.open(ineligibleRun);
      const eligible = await reviewFlow(run, owner, state, details);
      const ineligible = await reviewFlow(ineligibleRun, journey, state, ineligibleRequest(), true);
      const control = eligible && ineligible ? await controlPair(run, owner, state, details).catch(() => undefined) : undefined;
      // Repeat the fixture's ordinary eligible decline for a post-review same-state control.
      const repeat = eligible?.callback && ineligible?.callback
        ? await reviewFlow(run, owner, state, details).catch(() => undefined)
        : undefined;
      const after = eligible?.callback && repeat?.callback ? [eligible.callback, repeat.callback] as const : undefined;
      // Both instances, before the second stops: the ineligible flow's redirect comes from the second instance's origin.
      const authorizationOrigins = [...new Set([...await authorizationOriginsOf(run.bases), ...await authorizationOriginsOf(ineligibleRun.bases)])];
      const approvalState = randomBytes(12).toString("base64url");
      const client = owner.client();
      const promptProbes = await promptProbesOf({ bases: run.bases, client, details, entryOf: (requestUri) => entryOf(run, { ...baseValues(run), clientId: client.id }, requestUri) }).catch(() => undefined);
      const successful = await approvedFlow(run, owner, approvalState, details, seeded.instanceId).catch(() => undefined);
      return {
        ...(archive && { archive }),
        ...(eligible && ineligible && { pushed: { eligible: eligible.receipt, ineligible: ineligible.receipt, ...(control && { control }) } }),
        ...(eligible?.callback && { declined: eligible.callback }),
        ...(ineligible?.callback && { ineligible: ineligible.callback }),
        ...(eligible?.callback && ineligible?.callback && { reviewBoundary: {
          declined: eligible.events, ineligible: ineligible.events, authorizationOrigins,
          ...(control && { beforeControls: [control] }),
          ...(after && { afterControls: [after] }),
        } }),
        ...(successful && { successful }),
        ...(promptProbes && { promptProbes }),
      };
    } finally {
      await journey?.close();
      await second.stop();
    }
  };
}
