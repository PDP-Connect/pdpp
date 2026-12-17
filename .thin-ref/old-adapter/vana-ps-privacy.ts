// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The authorization privacy captures the suite reads, taken from the Vana Personal Server's own routes.
//
// Every observation here is something the server answered to an ordinary synthetic authorization: the client's
// request opens a session (POST /pdpp/v1/authorize), the owner reviews it (GET .../review), approves or denies it
// (POST .../approve, .../deny) and the client redeems the code (POST /pdpp/v1/token). The server answers an owner
// denial with the callback it would send the client; that callback is the client-visible refusal. Nothing is
// invented: a step the server refuses is passed to the suite as its answer (adapterStep), and a capture that cannot
// be completed is left out, so the case that reads it says so.
//
// In Account entry (PDPP_VANA_ENTRY=account) the same captures are taken the way an app and its owner take them: the app
// pushes its request to Account, Account's owner page opens the server's session, shows the review (or the server's
// refusal), and the page's own Approve, Deny or "Return to the app" ends the request (AccountFlow, vana-ltrp1.ts). The kit
// sends no owner-session request of its own; the callback the client receives is the one the page's browser followed.
//
// The private ineligibility is the server's own: a request naming a stream the source's retained declaration does
// not declare opens a session exactly as an eligible request does, and is explained only in the owner's review
// (packages/core/src/pdpp-http/pdpp-auth.ts, "Owner-dependent checks, deferred"). Nothing about the eligible
// source's state is changed to make it.

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { SelectionFixture, SelectionOutcome, TargetAdapter } from "@pdpp/conformance-suite";
import { adapterStep, decidingRun, SELECTION_FIXTURE } from "@pdpp/conformance-suite";
import { inAccountEntry } from "./vana-account-routes.ts";
import { AccountFlow, accountEntry } from "./vana-ltrp1.ts";
import { requireOwnerToken } from "./vana-ps-owner.ts";
import { vanaPromptProbes } from "./vana-ps-prompt-probes.ts";

type Fetch = typeof fetch;
type Json = Record<string, unknown>;

export type PrivacyFixture = NonNullable<Awaited<ReturnType<NonNullable<TargetAdapter["authorizationPrivacyFixture"]>>>>;
type Transcript = NonNullable<PrivacyFixture["declined"]>;
type ReviewEvent = NonNullable<PrivacyFixture["reviewBoundary"]>["declined"][number];
type RedirectTraces = NonNullable<Awaited<ReturnType<NonNullable<SelectionFixture["redirectValidation"]>>>>;
type RedirectResponse = RedirectTraces[number]["registered"]["responses"][number];
type ResultDelivery = NonNullable<Awaited<ReturnType<NonNullable<SelectionFixture["resultDelivery"]>>>>;

export interface VanaPrivacyConfig {
  readonly baseUrl: string;
  readonly clientId: string;
  readonly ownerBootstrapToken: string;
  readonly purposeCode: string;
  readonly redirectUri: string;
}

const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
const SOURCE = SELECTION_FIXTURE.source;
/** The same client state in every paired run, so the callback state is the one the client sent. */
const PRIVACY_STATE = "synthetic-privacy-state";
/** A stream the fixture source's retained declaration does not declare: the private reason a request is ineligible. */
const UNDECLARED_STREAM = "fixture_undeclared_stream";
/** A reserved host that no client registers: never a redirect destination. */
const UNREGISTERED_CALLBACK = "https://unregistered.conformance.invalid/callback";

const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const text = (value: unknown): string | undefined => (typeof value === "string" && value.length > 0 ? value : undefined);
const headersOf = (response: Response): Record<string, string> =>
  Object.fromEntries([...response.headers].map(([name, value]) => [name.toLowerCase(), value]));
const json = async (response: Response): Promise<unknown> => await response.clone().json().catch(() => undefined);

async function outcomeOf(response: Response, request: SelectionOutcome["request"]): Promise<SelectionOutcome> {
  const body = await json(response);
  const error = object(body).error;
  return {
    status: response.status,
    ...(body === undefined ? {} : { body }),
    ...(typeof error === "string" ? { errorCode: error } : {}),
    ...(request ? { request } : {}),
  };
}

/** What the client's request got back; `ownerSide` is the server's refusal of the session Account's page tried to open, in Account entry. */
export interface Opened {
  readonly response: Response;
  readonly body: Json;
  readonly sessionId?: string | undefined;
  readonly ownerSide?: { readonly status: number; readonly body: Json };
  /** The request the client sent, as the suite's recorder keeps it: the client's answer is that exchange's response. */
  readonly recorded?: { readonly method: string; readonly url: string };
}

/** One authorization session of the synthetic client, opened and then reviewed by the owner on the server's routes. */
export class Flow {
  readonly verifier = randomBytes(32).toString("base64url");
  private ownerToken: string | undefined;
  constructor(
    private readonly config: VanaPrivacyConfig,
    private readonly http: Fetch
  ) {}

  async owner(): Promise<string> {
    this.ownerToken ??= await requireOwnerToken(this.config.baseUrl, this.config.ownerBootstrapToken, SOURCE, this.http);
    return this.ownerToken;
  }

  private async post(member: string, path: string, body: unknown, accept?: (status: number) => boolean) {
    const url = `${this.config.baseUrl}${path}`;
    const owner = await this.owner();
    return await adapterStep(
      member,
      () =>
        this.http(url, {
          method: "POST",
          headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
          redirect: "manual",
          body: JSON.stringify(body),
        }),
      { request: { method: "POST", url }, ...(accept ? { accept } : {}) }
    );
  }

  /** The client's request: a session for one stream of the fixture source. The answer is returned as the server gave it. */
  async open(stream: string, redirectUri: string = this.config.redirectUri, extra: Json = {}, entry?: Json): Promise<Opened> {
    const response = await this.post(
      "authorization.privacy-open",
      "/pdpp/v1/authorize",
      {
        ...extra,
        client_id: this.config.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        state: PRIVACY_STATE,
        code_challenge: createHash("sha256").update(this.verifier).digest("base64url"),
        code_challenge_method: "S256",
        authorization_details: [
          {
            type: DATA_ACCESS_TYPE,
            source: { id: SOURCE },
            purpose_code: this.config.purposeCode,
            access_mode: "continuous",
            streams: [entry ?? { name: stream, fields: [SELECTION_FIXTURE.floor] }],
          },
        ],
      },
      () => true
    );
    const body = object(await json(response));
    return {
      response,
      body,
      sessionId: text(body.session_id),
      recorded: { method: "POST", url: `${this.config.baseUrl}/pdpp/v1/authorize` },
    };
  }

  /** The owner's review, answered as the server answers it: a refusal is data here, the private ineligibility. */
  async review(sessionId: string) {
    const owner = await this.owner();
    const url = `${this.config.baseUrl}/pdpp/v1/authorize/${encodeURIComponent(sessionId)}/review`;
    const response = await this.http(url, { headers: { authorization: `Bearer ${owner}` }, redirect: "manual" });
    return { status: response.status, body: object(await json(response)) };
  }

  /** The owner's denial; the server answers with the callback it sends the client. */
  async deny(sessionId: string): Promise<string | undefined> {
    const response = await this.post(
      "authorization.privacy-deny",
      `/pdpp/v1/authorize/${encodeURIComponent(sessionId)}/deny`,
      {}
    );
    return text(object(await json(response)).redirect_uri);
  }

  /** The owner's approval of exactly what the review showed; the server answers with the callback carrying the code. */
  async approve(sessionId: string, digest: string): Promise<string | undefined> {
    const response = await this.post(
      "authorization.privacy-approve",
      `/pdpp/v1/authorize/${encodeURIComponent(sessionId)}/approve`,
      { review_digest: digest }
    );
    return text(object(await json(response)).redirect_uri);
  }

  /** The client's redemption of a code, with or without its PKCE proof. */
  async redeem(code: string, withVerifier: boolean): Promise<SelectionOutcome> {
    const url = `${this.config.baseUrl}/pdpp/v1/token`;
    const response = await this.http(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: this.config.clientId,
        redirect_uri: this.config.redirectUri,
        ...(withVerifier ? { code_verifier: this.verifier } : {}),
      }).toString(),
    });
    return await outcomeOf(response, { method: "POST", url, headerNames: ["content-type"] });
  }
}

/**
 * The user agent's delivery of the server's callback to the client: a GET of the callback's path and query on a loopback
 * listener that stands in for the client's registered callback host (a reserved name no resolver answers). The request is
 * made through the process's fetch, so the suite's recorder keeps it; the listener only answers 204. Returns the URL
 * requested, or undefined when the delivery did not complete.
 */
export async function deliverCallback(callback: string, http: Fetch): Promise<string | undefined> {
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

/**
 * The recorded request that carried the callback to the client. On the server's own routes the kit plays the user agent
 * (deliverCallback). Through Account the owner's page did: its browser went to the callback, and the suite's recorder kept
 * that request, so the callback itself names it.
 */
async function callbackDelivered(flow: Flow | AccountFlow, callback: string, http: Fetch): Promise<string | undefined> {
  return flow instanceof AccountFlow ? callback : await deliverCallback(callback, http);
}

/**
 * What the client sees when the owner session ends in refusal: the callback the server sent, with the client's state, and,
 * when it was delivered, the recorded request that carried it to the client's callback.
 */
function denialTranscript(callback: string, delivered?: string): Transcript {
  const url = new URL(callback);
  return {
    status: 302,
    headers: { location: callback },
    body: null,
    callback: Object.fromEntries(url.searchParams),
    requestState: PRIVACY_STATE,
    transactionStates: [],
    ...(delivered ? { recorded: { method: "GET", url: delivered } } : {}),
  };
}

/** The flow of one authorization: the server's own routes, or Account's when the run uses Account entry. */
function newFlow(config: VanaPrivacyConfig, http: Fetch): Flow | AccountFlow {
  const flow = new Flow(config, http);
  const account = accountEntry();
  return account ? new AccountFlow(flow, config, http, account, { state: PRIVACY_STATE }) : flow;
}

/** What the client's request got back, exactly as the server answered it: no value is labelled by the kit. */
function openedTranscript(opened: Pick<Opened, "response" | "body" | "recorded">): Transcript {
  return {
    status: opened.response.status,
    headers: headersOf(opened.response),
    body: opened.body,
    requestState: PRIVACY_STATE,
    transactionStates: [],
    ...(opened.recorded ? { recorded: opened.recorded } : {}),
  };
}

/**
 * Two identical requests of the same owner (one session's request opened twice, a second apart so that a time header can
 * differ). The suite reads from them which members the server varies per transaction.
 */
async function controlPair(config: VanaPrivacyConfig, http: Fetch): Promise<readonly [Transcript, Transcript] | undefined> {
  const flow = newFlow(config, http);
  const first = await flow.open(SELECTION_FIXTURE.stream);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const second = await flow.open(SELECTION_FIXTURE.stream);
  return first.response.status === 201 && second.response.status === 201
    ? [openedTranscript(first), openedTranscript(second)]
    : undefined;
}

interface Refusal {
  readonly denial: Transcript;
  readonly events: readonly ReviewEvent[];
}

/**
 * One interactive authorization the owner ends: the client's request, the owner's review, then the owner's denial.
 * The private ineligibility is explained to the owner when the review refuses; the same denial ends the session.
 */
async function refusedFlow(config: VanaPrivacyConfig, http: Fetch, stream: string): Promise<Refusal | undefined> {
  const flow = newFlow(config, http);
  const opened = await flow.open(stream);
  if (opened.response.status !== 201 || !opened.sessionId) {
    return;
  }
  const events: ReviewEvent[] = [{ kind: "client", transcript: openedTranscript(opened) }, { kind: "owner-authenticated" }];
  const reviewed = await flow.review(opened.sessionId);
  if (stream === UNDECLARED_STREAM) {
    const explained = text(reviewed.body.error_description) ?? text(reviewed.body.message);
    // Account's consent route answers the server's 403 as 400 (its own status for a refused review).
    if (!(reviewed.status === 403 || (flow instanceof AccountFlow && reviewed.status === 400)) || !explained) {
      return;
    }
    events.push({ kind: "owner-eligibility-explained", text: explained });
  } else if (reviewed.status !== 200) {
    return;
  }
  const callback = await flow.deny(opened.sessionId);
  const delivered = callback ? await callbackDelivered(flow, callback, http) : undefined;
  if (!(callback && delivered)) {
    return;
  }
  const denial = denialTranscript(callback, delivered);
  events.push({ kind: "owner-interaction-completed" }, { kind: "client", transcript: denial });
  return { denial, events };
}

/** One ordinary authorization the owner approved, with the instance the owner's review named; its code is not yet redeemed. */
async function approvedFlow(config: VanaPrivacyConfig, http: Fetch) {
  const flow = newFlow(config, http);
  const opened = await flow.open(SELECTION_FIXTURE.stream);
  if (opened.response.status !== 201 || !opened.sessionId) {
    return;
  }
  const reviewed = await flow.review(opened.sessionId);
  const review = object(reviewed.body.review);
  const digest = text(review.review_digest);
  const [shown] = Array.isArray(object(review.data).streams) ? (object(review.data).streams as unknown[]) : [];
  const [instance] = Array.isArray(object(shown).instance_ids) ? (object(shown).instance_ids as unknown[]) : [];
  if (reviewed.status !== 200 || !digest || typeof instance !== "string") {
    return;
  }
  const callback = await flow.approve(opened.sessionId, digest);
  const code = callback ? new URL(callback).searchParams.get("code") : null;
  if (!(callback && code)) {
    return;
  }
  return { flow, callback, code, instance };
}

/**
 * The client's pushed request for an eligible and for an ineligible selection, before any owner has authenticated. Only
 * Account takes a pushed request (the server publishes no such route). In Personal Server entry the run's Account is
 * still a supported entry point, so its pushed-request route is captured the way the prompt probes reach it: the
 * client's own push, with no owner session. A run with no Account has no pushed captures.
 */
async function pushedPair(config: VanaPrivacyConfig, http: Fetch): Promise<PrivacyFixture["pushed"] | undefined> {
  const entered = newFlow(config, http);
  const origin = process.env.PDPP_VANA_ACCOUNT_URL;
  const flow =
    entered instanceof AccountFlow
      ? entered
      : origin
        ? new AccountFlow(entered, config, http, { origin, sessionCookie: "" }, { state: PRIVACY_STATE })
        : undefined;
  if (!flow) {
    return;
  }
  // The receipts are what the owner-independence verdict rests on: kept as exchanges the verdict rests on.
  const { eligible, ineligible } = await decidingRun(async () => ({
    eligible: await flow.push(SELECTION_FIXTURE.stream),
    ineligible: await flow.push(UNDECLARED_STREAM),
  }));
  return eligible.response.status === 201 && ineligible.response.status === 201
    ? { eligible: openedTranscript(eligible), ineligible: openedTranscript(ineligible) }
    : undefined;
}

/** The privacy fixture: paired refusals, their owner-surface order, and one approved result. */
export function vanaAuthorizationPrivacyFixture(
  config: VanaPrivacyConfig,
  http: Fetch = fetch
): () => Promise<PrivacyFixture | null> {
  const probePrompts = vanaPromptProbes(config, http);
  const capture = async (): Promise<PrivacyFixture | null> => {
    // The suite names each client answer by the next recorded exchange with its method and target. Through Account the owner's
    // page requests the same page target (a second, browser-made request), so the prompt probes, whose answers are matched in
    // order from the start of the case's exchanges, are taken before the owner flows put equal targets ahead of them.
    const earlyProbes = inAccountEntry() ? await probePrompts() : undefined;
    // Sequential: each flow is one owner's interaction, and the pair must not interleave.
    const declined = await refusedFlow(config, http, SELECTION_FIXTURE.stream);
    const ineligible = await refusedFlow(config, http, UNDECLARED_STREAM);
    const control = declined && ineligible ? await controlPair(config, http) : undefined;
    const approved = await approvedFlow(config, http);
    const granted = approved && (await approved.flow.redeem(approved.code, true));
    const pushed = await pushedPair(config, http);
    const promptProbes = inAccountEntry() ? earlyProbes : await probePrompts();
    const result: PrivacyFixture = {
      ...(pushed ? { pushed } : {}),
      ...(promptProbes ? { promptProbes } : {}),
      ...(declined && ineligible
        ? {
            declined: declined.denial,
            ineligible: ineligible.denial,
            reviewBoundary: {
              declined: declined.events,
              ineligible: ineligible.events,
              ...(control ? { control } : {}),
            },
          }
        : {}),
      ...(approved && granted?.status === 200
        ? {
            successful: {
              tokenResponse: granted.body,
              approved: { sourceId: SOURCE, stream: SELECTION_FIXTURE.stream, instanceId: approved.instance },
              // Streams of the same source and instance that the owner was never asked about and the grant omits.
              unapproved: [SELECTION_FIXTURE.optional, SELECTION_FIXTURE.dateTime],
            },
          }
        : {}),
    };
    return Object.keys(result).length > 0 ? result : null;
  };
  // Captured again for each case: the requests a verdict rests on are recorded with the case that reads them, not with
  // whichever case asked first.
  return () => capture();
}

function redirectResponse(answer: { readonly status: number; readonly location?: string | null }, body: unknown): RedirectResponse {
  return {
    status: answer.status,
    ...(answer.location ? { location: answer.location } : {}),
    // A refusal the server decoded: an OAuth error code in a 4xx answer.
    ...(typeof object(body).error === "string" ? { decodedDecision: true } : {}),
  };
}

/** The client's answer to its request as the server's routes or Account gave it: its status and redirect target. */
const clientAnswer = (response: Response) => ({ status: response.status, location: response.headers.get("location") });

/**
 * The authorization endpoint's answers to one request sent with the registered callback and with an unregistered
 * one. The registered flow runs to the owner's approval, whose callback is the redirect the client receives; the
 * unregistered request is answered by the server directly and never reaches an owner. The server publishes no
 * pushed-request route, so this is the one entry point.
 */
export function vanaRedirectValidation(config: VanaPrivacyConfig, http: Fetch = fetch): () => Promise<RedirectTraces | null> {
  return async () => {
    const flow = newFlow(config, http);
    const registered = await flow.open(SELECTION_FIXTURE.stream);
    if (registered.response.status !== 201 || !registered.sessionId) {
      return null;
    }
    const reviewed = await flow.review(registered.sessionId);
    const digest = text(object(reviewed.body.review).review_digest);
    const callback = reviewed.status === 200 && digest ? await flow.approve(registered.sessionId, digest) : undefined;
    if (!callback) {
      return null;
    }
    const unregistered = await flow.open(SELECTION_FIXTURE.stream, UNREGISTERED_CALLBACK);
    return [
      {
        entry: "authorization-endpoint",
        registered: {
          redirectUri: config.redirectUri,
          responses: [
            redirectResponse(clientAnswer(registered.response), registered.body),
            { status: 302, location: callback, decodedDecision: true },
          ],
        },
        unregistered: {
          redirectUri: UNREGISTERED_CALLBACK,
          responses: [
            redirectResponse(clientAnswer(unregistered.response), unregistered.body),
            ...(unregistered.ownerSide ? [redirectResponse({ status: unregistered.ownerSide.status }, unregistered.ownerSide.body)] : []),
          ],
        },
      },
    ];
  };
}

/** The ordinary result delivery: the callback, the redemption with the client's proof, and a fresh code redeemed without it. */
export function vanaResultDelivery(config: VanaPrivacyConfig, http: Fetch = fetch): () => Promise<ResultDelivery | null> {
  return async () => {
    const withProof = await approvedFlow(config, http);
    const other = await approvedFlow(config, http);
    if (!(withProof && other)) {
      return null;
    }
    const withoutProof = await other.flow.redeem(other.code, false);
    return {
      callback: Object.fromEntries(new URL(withProof.callback).searchParams),
      kind: "public",
      proofsPresent: ["code_verifier"],
      withProof: await withProof.flow.redeem(withProof.code, true),
      withoutProof,
    };
  };
}

/**
 * The one request every owner state of the matched comparison receives: a required stream, named by the view its
 * declaration offers, over a time range. Each private variant removes exactly one thing this request depends on (the
 * stream's declaration, its consent time field, or the view), so the request is the same in every state.
 */
const MATCHED_STREAM_ENTRY: Json = {
  name: SELECTION_FIXTURE.stream,
  view: "summary",
  time_range: { since: "2026-01-01", until: "2026-02-01" },
  necessity: "required",
};

type PrivacyArchive = NonNullable<PrivacyFixture["archive"]>;
type PrivateVariant = keyof NonNullable<PrivacyArchive["observations"][number]["variants"]>;
/** The owner states of the matched comparison: the eligible owner who declines, and each private variant. */
export type PrivacyOwnerState = "eligible" | PrivateVariant;
export const PRIVATE_OWNER_VARIANTS: readonly PrivateVariant[] = ["declaration-acceptance", "temporal-capability", "view-availability"];

/**
 * The public request and caller context of the matched comparison, without the per-transaction PKCE challenge. The same
 * request is sent in every owner state, so the digest is the same in each; only the owner's private state differs.
 */
function publicContextSha256(config: VanaPrivacyConfig): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: "code",
        state: PRIVACY_STATE,
        code_challenge_method: "S256",
        source: SOURCE,
        stream: MATCHED_STREAM_ENTRY,
        purpose_code: config.purposeCode,
        caller: "owner-token",
      })
    )
    .digest("hex");
}

/**
 * The archived observations of the matched comparison at the entry the server's own authorize route is: one owner who
 * declines an eligible request, and the same request when a private selection variant makes it ineligible (the owner's
 * review refuses it and the owner's deny ends it). `arrange` puts the owner's private state in place on the disposable
 * server through the owner's and operator's own routes. Each capture is the callback the client received. A state that
 * cannot be arranged or completed throws with the state named, so the archive is left out and the case says it has none.
 */
export async function vanaPrivacyObservations(
  config: VanaPrivacyConfig,
  http: Fetch,
  arrange: (state: PrivacyOwnerState) => Promise<void>
): Promise<PrivacyArchive["observations"][number]> {
  const digest = publicContextSha256(config);
  const explanations: string[] = [];
  const trial = async (state: PrivacyOwnerState) => {
    await arrange(state);
    const flow = newFlow(config, http);
    const opened = await flow.open(SELECTION_FIXTURE.stream, config.redirectUri, {}, MATCHED_STREAM_ENTRY);
    if (opened.response.status !== 201 || !opened.sessionId) {
      throw new Error(`${state}: the server answered the client's request with ${opened.response.status}, not a session`);
    }
    const reviewed = await flow.review(opened.sessionId);
    if (state === "eligible") {
      if (reviewed.status !== 200) {
        throw new Error(`${state}: the owner's review answered ${reviewed.status}`);
      }
    } else {
      const explained = text(reviewed.body.error_description) ?? text(reviewed.body.message);
      // Account's consent route answers the server's 403 as 400 (its own status for a refused review).
      if (!(reviewed.status === 403 || (flow instanceof AccountFlow && reviewed.status === 400)) || !explained) {
        throw new Error(`${state}: the owner's review was not refused with a reason (${reviewed.status})`);
      }
      explanations.push(explained);
    }
    const callback = await flow.deny(opened.sessionId);
    if (!callback) {
      throw new Error(`${state}: the owner's deny named no callback`);
    }
    // The server registers no client-readable transaction-status route (VANA_PRIVACY_STATUS_CHANNELS lists none), so the
    // callback the deny names is the whole client-visible capture.
    return { channelsComplete: true, publicContextSha256: digest, response: denialTranscript(callback) };
  };
  try {
    const decline = await trial("eligible");
    const variants: Partial<Record<PrivateVariant, typeof decline>> = {};
    for (const variant of PRIVATE_OWNER_VARIANTS) {
      // biome-ignore lint/performance/noAwaitInLoops: one owner state at a time on one disposable server
      variants[variant] = await trial(variant);
    }
    return { entryPoint: "direct", decline, unapprovedDiagnostics: explanations, variants };
  } finally {
    await arrange("eligible");
  }
}
