// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The case families, supplied by the Vana Personal Server's own HTTP surface.
//
// A family control is supplied only when the server has a real route that does
// the thing. A control the server lacks is left off, and the case that needs
// it reads Not run naming it; nothing here invents a stand-in behaviour. A call the server refuses is passed to the
// suite as a product answer (adapterStep or ProductAnswer), never read as a missing input here.
// docs/vana-personal-server.md lists, per family, what is and is not
// supplied and why.

import { submitDeclarationDocumentTo } from "./vana-s-held6.ts";
import { VANA_PRIVACY_STATUS_CHANNELS } from "./vana-ctlchan-status.ts";
import { vanaW4Deployment } from "./vana-w4-build-a.ts";
import { createHash, randomBytes } from "node:crypto";
import type {
  AuthorizationControls,
  AuthorizationFamily,
  AuthorizationOwnerChoice,
  AuthorizationReview,
  AuthorizationReviewTerms,
  FamilyAdapters,
  LockedOwnerChoice,
  OwnerSelection,
  OwnerSelectionResult,
  SelectionDecision,
  SelectionFixture,
  SelectionOutcome,
  SelectionSubmission,
  TokenLifecycleFamily,
  TokenOwnerChoice,
} from "@pdpp/conformance-suite";
import {
  adapterStep,
  CORE_HTTP_VERSION,
  CaseStop,
  PDPP_VERSION_HEADER,
  ProductAnswer,
  decidingRun,
  keepOwnerDecisionReply,
  recordProductExchange,
  SELECTION_FIXTURE as FIXTURE,
  type OwnerDecisionReply,
  type SentParameters,
  stop,
} from "@pdpp/conformance-suite";
import { mintOwnerToken, requireOwnerToken } from "./vana-ps-owner.ts";
import { decisionRouteLabel, type LockedField, type OwnerPage, type OwnerScope, type PageRefusal, type PageReview, type ReviewAssets } from "./vana-ps-page.ts";
import { suppliedReviewOf } from "./vana-page-readings.ts";
import { accessModeOf, earlierDeclarationLabels, otherDisclosureWording, presentationFromPage, termsFromPage, VANA_DISCLOSURE_TEMPLATE } from "./vana-ps-page-read.ts";
import { type OwnerChoices, ownerChoiceBody, ownerChoiceQuery } from "./vana-ps-adapter.ts";
import { type VanaIdentityClients, vanaIdentityClientFor } from "./vana-registry-identity.ts";
import { accountGrant } from "./vana-account-grant.ts";
import { inAccountEntry } from "./vana-account-routes.ts";
import { openVanaOwnerLifecycle } from "./vana-ps-lifecycle.ts";
import { LIFECYCLE_EXPIRY_CLIENT_ID } from "./vana-ps-lifecycle-reads.ts";
import { narrowThroughAccount } from "./vana-account-owner-controls.ts";
import { affectedReader, endingSoonReader, endThroughAccount } from "./vana-account-end-on-screen.ts";
import { timedWindowOpen } from "./vana-timed-window.ts";
import { type OwnerActionWhy, recordOwnerAction, viaServerRoute, WHY } from "./vana-owner-action-path.ts";
import { vanaErasureConfirmation, vanaNarrowing, vanaOwnerReceiptView, type OwnerEndingRoutes } from "./vana-ps-owner-ending.ts";
import type { DisposableResources } from "./vana-wrva.ts";
import { vanaResources } from "./vana-ps-resources.ts";
import { vanaOtherSourceInstance } from "./vana-elig3.ts";
import { vanaSeedKit } from "./vana-ps-seed-fixtures.ts";
import { vanaCountRecords } from "./vana-s-disp.ts";
import { vanaRecordStreamComplete } from "./vana-s-completion.ts";
import { seedVanaSelectionFixture, vanaSelectionDeclaration, vanaSelectionTimeType } from "./vana-ps-selection.ts";
import { vanaDeclarationBindings } from "./vana-ps-declare.ts";
import { vanaEligibility } from "./vana-ps-eligibility.ts";
import { vanaPublicEntry } from "./vana-ps-public-entry.ts";
import { vanaRealClientEntry } from "./vana-ps-real-client-entry.ts";
import { ownerSourceServing } from "./vana-fan-f34.ts";
import { ownerHeadersFor, serverReviewLocation } from "./vana-w4-acc-b.ts";
import { throughAccountCompletion } from "./vana-ps-account-completion.ts";
import { vanaDeclarationReader, vanaTwoStreamFloorReader } from "./vana-s-decl.ts";
import { vanaSelectionDeclarationHooks, type DeclarationDisplayFixtureControl } from "./vana-ps-selection-declarations.ts";
import { observedDisplayValues } from "./vana-ps-declaration-display-change.ts";
import { finalPageInventoryOf } from "./vana-display-inventory.ts";
import { vanaRecipientAuthority } from "./vana-ps-recipient-terms.ts";
import type { LogoHostRecorder } from "./vana-creg3-logo.ts";
import { createDeclarationPointerProbe } from "./vana-ps-declaration-pointer-probe.ts";
import { vanaRenderHooks } from "./vana-ps-render.ts";

import { hasDisposableCompletenessStore, vanaStoreCompleteness } from "./vana-ps-store-completeness.ts";
import { disposableAt } from "./vana-ps-operator-log.ts";
import { vanaApprovalLink } from "./vana-ps-approval-link.ts";
import { vanaSelectionRequests } from "./vana-ps-minimum-selection.ts";
import { publishedDeclaration } from "./vana-ps-published-declarations.ts";

export interface VanaFamilyConfig {
  /**
   * The owner consent surface in front of this server: Vana Account's PDPP consent routes. When set,
   * the owner's review, approval and denial go through Account exactly as its consent page sends them
   * (an Account session cookie plus the owner's PS token in `x-pdpp-owner-token`). When absent, the
   * owner steps go to the server's own owner routes.
   */
  readonly account?: { readonly origin: string; readonly sessionCookie: string };
  /** True for a disposable server Account fronts: private selection variants are arranged by declaring on it. */
  readonly disposableOwnerPage?: boolean;
  readonly baseUrl: string;
  /** Pre-registered client and its exactly matching redirect URI. */
  readonly clientId: string;
  /**
   * Client IDs of three URL-hosted identities, set only on the disposable server a case opened with a public document
   * host and an admission policy that lists that host (vana-ps-disposable.ts): a valid one, one whose document names
   * another client, and one on a host the policy does not admit.
   */
  readonly hostedClients?: { readonly valid: string; readonly invalid: string; readonly policyDenied: string };
  /** Read the synthetic declaration file this launcher provisioned, never an arbitrary product declaration. */
  readonly readSelectionDeclaration?: () => unknown;
  /** Operator credential for POST /pdpp/declarations. */
  readonly operatorToken?: string;
  /** Set only on the disposable server (src/vana-wrva.ts). */
  readonly disposable?: DisposableResources;
  /** A second pre-registered client for the same owner and instance, with the same redirect URI. */
  readonly otherClientId?: string;
  /**
   * A pre-registered client the operator gave a grant lifetime, set only when `clientId` is a client document with none
   * (vana-ps-hosted-apps.ts). Vana as shipped gives no app a lifetime; the cases whose subject is the expiry the AS
   * assigns repeat as this client when the ordinary client's grant shows none (suite `lifetimeClient`/`withGrantLifetime`).
   */
  readonly lifetimeClientId?: string;
  /** A callback of the second client on another host than `redirectUri`, so the two clients sit in different pairwise sectors. */
  readonly otherRedirectUri?: string;
  /** Clients the server was booted with in each requester identity state (see vana-registry-identity.ts). */
  readonly identityClients?: VanaIdentityClients;
  readonly ownerBootstrapToken: string;
  /**
   * The owner's page, driven in a headless browser. When set, an owner review of a request the page can show is read
   * from and decided on Account's /pdpp/authorize page; any other review takes the JSON route below.
   */
  readonly page?: OwnerPage;
  /** The run's listener on the logo host a client's logo_uri names (src/vana-creg3-logo.ts). */
  readonly logoHost?: LogoHostRecorder;
  /** The run's artifact directory (the page directory); the logo host listener's log is written there. */
  readonly artifactDir?: string;
  readonly purposeCode: string;
  readonly redirectUri: string;
  readonly sourceId: string;
  /** A stream a client grant can read, with fields that stream declares. */
  readonly stream: { readonly name: string; readonly fields: readonly string[] };
}

export const VANA_SERVER_LIMITS: readonly string[] = [
  "One owner, one instance per source, single process. Introspection is the owner-authenticated co-located route.",
  "The authorization journey is a session (authorize, review, approve, PKCE exchange); the server publishes no RFC 9126 pushed-authorization endpoint.",
  "The main server has no clock control. The launcher can provide a separate clocked lifecycle process; no crash or restart control is supplied.",
];

/**
 * Whose state the acceptance of a source's declaration is on this server: the owner's. The authorization endpoint
 * checks only owner-independent facts in public (the declaration registry is per-owner state, so every check that
 * needs the declaration runs later), and defers the declaration-dependent checks to authenticated review, where a
 * failure ends for the client in the same `access_denied` as an owner decline. The source is worded without a path or
 * line of the Personal Server's code: a published report names no private source file.
 */
export const VANA_DECLARATION_ACCEPTANCE: NonNullable<AuthorizationFamily["declarationAcceptance"]> = {
  scope: "owner",
  source:
    "The Personal Server's declaration registry is per-owner state, and the server checks declaration acceptance in authenticated review, not on the authorization endpoint",
};

/** The client entry the family plays, because the deployment's client-facing step is outside it. */
export const VANA_ENTRY_LIMIT =
  "The advertised authorization_endpoint serves no client GET: in production Context Gateway takes the client's request and the owner's consent surface opens the server session. The run sends each client authorization request to the advertised endpoint first, and when it answers 404 or 405 plays that step: the request goes to the server as POST /pdpp/v1/authorize with the owner's token and the client's own parameters, and an accepted session answers 302 to the owner review. Evidence from that step is labelled 'Owner-session authorize route', and AS-1 reads Not verified, because no client request reached an entry of the assessed deployment.";

/** What the composed deployment adds when Account supplies the owner steps. */
/** Grant records the run's own input decides on this deployment, disclosed rather than read as earned. */
export const VANA_GRANT_SAMPLE_LIMIT =
  "Sampled: the run requests only canonical record keys and this server keeps one instance per source, so 7-1403-4 (resources issued in canonical form) and 7-1403-5 (the single-handle condition) cannot fail here.";

export const VANA_ACCOUNT_LIMITS: readonly string[] = [
  "The owner's review, approval and denial go through Vana Account's consent routes (/api/pdpp-consent/:session/review|approve|deny), which authenticate the Account owner and forward to the server.",
  "Account's owner sign-in (Privy) is not exercised: the run opens one Account session row in a disposable Account database, the row Account's own session store writes after sign-in.",
  "The owner's PS token reaches Account in x-pdpp-owner-token, as the owner's browser sends it; the run mints it from the server's boot credential instead of a wallet signature.",
  "Account's consent page is not rendered: in production it opens only from a Context Gateway flow, which is outside this deployment. The review is read from the route the page calls.",
];

/**
 * What the owner step reads and does when the page is driven. Which path each review used is in the run's pages/index.json;
 * the counts are appended where the report is written.
 */
export const VANA_PAGE_LIMITS: readonly string[] = [
  "The owner's review, approval and denial run in Account's /pdpp/authorize page, in headless Chromium: the client's request is pushed to Account (POST /api/pdpp/par), the page opens its own Personal Server session for it and the run reads what the page renders and clicks its approve and deny controls. The Personal Server verifies a real wallet signature for the owner, made by the run's own owner wallet through Account's test signer; Account's sign-in (Privy) is not exercised.",
  "The client's request first opens a server session on the JSON route (POST /pdpp/v1/authorize with the owner's token), so the server's own answer to the client's request is what the entry records read. The page then opens a second session for the same parameters; the first is left undecided. A review the page cannot show (a request Account's pushed-request route does not take, or a page that does not render a review) takes the JSON route and is marked 'json-fallback' in pages/index.json.",
  "A disclosure statement is read from the page's rendered text after the 'Customize fields & details' section is open: the page shows one line about copies after access ends before that, and the statements are inside the section. The facet of each statement is the run's reading of what the sentence says.",
  "The page has no control for the grant's expiry or the owner's language, and none that picks among instances; a record that needs one reads Not verified naming it. Core 1250 makes narrowing and Core 1280 expiry choice a MAY.",
];

/** The owner-step limits when the page is driven, with how many reviews each path served. */
function pageLimits(page: OwnerPage): readonly string[] {
  const { page: onPage, fallback } = page.counts();
  return [
    ...VANA_PAGE_LIMITS,
    "The server's own review of the entry session, the comparison with the page, and any review the page could not show use the owner's token minted from the server's boot credential and Account's JSON consent routes.",
    `Owner reviews so far: ${onPage} on the page, ${fallback} on the JSON route because the page could not be used (reasons per review: pages/index.json in the run's output).`,
  ];
}

/** The parameters the adapter sent for each response of the played step, decoded: what the suite compares with its own. */
const sentFor = new WeakMap<Response, SentParameters>();

const sentDetail = (response: Response): { readonly sent?: SentParameters } => {
  const sent = sentFor.get(response);
  return sent === undefined ? {} : { sent };
};

/** The authorization parameters a client puts in the query as JSON text. */
const JSON_QUERY_PARAMETERS = ["authorization_details", "client_display"] as const;

/**
 * The client-facing authorization entry. In Vana's deployment a client never reaches the server's
 * authorization endpoint itself: Context Gateway takes the client's request and the owner's own consent
 * surface opens the server session with the owner's token (Account's openPersonalServerSession,
 * POST /pdpp/v1/authorize). This plays that step for a client's authorization request, so the server
 * decides on exactly the parameters the client sent. An accepted request answers 302 to the owner
 * interaction; a refusal is the server's own reply, unchanged.
 */
async function openOwnerSession(
  config: VanaFamilyConfig,
  http: Fetch,
  sessions: SessionSources,
  request: Request
): Promise<Response> {
  if (inAccountEntry()) {
    // Account entry: a client's request reaches the owner through Account's pushed-request route and page. This step
    // plays the server's own authorize route in place of Context Gateway and builds a 302 of its own, which no app gets
    // from the product; the case that sent its request to the server's own endpoint has no route through Account.
    throw stop.control(
      "account-entry.owner-session",
      "A client's authorization request sent to the Personal Server's own endpoint; in Account entry the app's entry is Account's pushed-request route and page, and the kit builds no reply of its own"
    );
  }
  const url = new URL(request.url);
  const parameters: Record<string, unknown> = Object.fromEntries(url.searchParams);
  // A client sends these two as JSON text in the query; the server's session route takes them as JSON members of its
  // request body. Left as text, the server refuses `client_display` ("client_display must be an object") before any
  // owner review exists.
  for (const name of JSON_QUERY_PARAMETERS) {
    const value = url.searchParams.get(name);
    if (value === null) {
      continue;
    }
    try {
      parameters[name] = JSON.parse(value) as unknown;
    } catch {
      // Unparseable JSON is still the client's request; the server judges it as sent.
    }
  }
  const opened = await openSession(config, http, sessions, parameters);
  const session = (await opened
    .clone()
    .json()
    .catch(() => undefined)) as { session_id?: unknown } | undefined;
  // What was sent is the decoded form of the client's query, member for member (`authorization_details` and
  // `client_display` as objects): the suite compares it with the request it built.
  if (opened.status !== 201 || typeof session?.session_id !== "string" || !session.session_id) {
    sentFor.set(opened, parameters);
    return opened;
  }
  const location = isRecoveryRequest(parameters)
    ? serverReviewLocation(config.baseUrl, session.session_id)
    : reviewLocation(config, session.session_id);
  const entered = new Response(null, { status: 302, headers: { location } });
  sentFor.set(entered, parameters);
  return entered;
}

/** The owner's surface opens the server session for a client's parameters, with the owner's token. */
async function openSession(
  config: VanaFamilyConfig,
  http: Fetch,
  sessions: SessionSources,
  parameters: Readonly<Record<string, unknown>>
) {
  // The owner's token is scoped to the source the request names; a request that names none the server
  // serves goes with the deployment's own, and the server decides it.
  const requested = requestedSource(parameters);
  const named =
    requested === undefined ? null : await mintOwnerToken(config.baseUrl, config.ownerBootstrapToken, requested, http);
  const send = async (owner: string) =>
    await http(`${config.baseUrl}/pdpp/v1/authorize`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
      redirect: "manual",
      body: JSON.stringify(parameters),
    });
  let opened = await send(named ?? (await ownerBearer(config, http)));
  let recoverySource: string | undefined;
  if (requested === undefined && isRecoveryRequest(parameters) && opened.status === 400) {
    // A lifecycle recovery request names grants, not a source. The server verifies each grant against the owner's
    // token, which is scoped to one source, so the owner's surface tries the source of each grant this run opened a
    // session for or pushed a request for through Account entry (runSources), as the owner's own ending does (endGrant).
    // The first source whose token the server accepts decides.
    for (const sourceId of runSources(config, sessions).filter((source) => source !== config.sourceId)) {
      // biome-ignore lint/performance/noAwaitInLoops: the next source is tried only when this one's token is refused
      const token = await mintOwnerToken(config.baseUrl, config.ownerBootstrapToken, sourceId, http);
      if (token === null) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: the next source is tried only when this one's token is refused
      const retried = await send(token);
      opened = retried;
      if (retried.status === 201) {
        recoverySource = sourceId;
        break;
      }
    }
  }
  if (opened.status !== 201) {
    // The server's refusal of the client's request is the exchange the verdict rests on: keep it on the running case.
    recordProductExchange({
      method: "POST",
      url: `${config.baseUrl}/pdpp/v1/authorize`,
      requestHeaderNames: ["authorization", "content-type"],
      status: opened.status,
      headers: opened.headers,
      body: await opened.clone().text(),
    });
  }
  if (opened.status !== 201 && process.env.VANA_TRACE) {
    // VANA_TRACE=1: show the server's refusal, to tell it from an arrangement fault.
    process.stderr.write(
      `  POST /pdpp/v1/authorize ${JSON.stringify(parameters)} -> ${opened.status} ${(await opened.clone().text()).slice(0, 400)}\n`
    );
  }
  const session = (await opened
    .clone()
    .json()
    .catch(() => undefined)) as { session_id?: unknown } | undefined;
  if (opened.status === 201 && typeof session?.session_id === "string") {
    sessions.set(session.session_id, {
      parameters,
      // The review mints its owner token again for the source the request names, even when no token could be minted when the
      // session opened (after the owner's eligibility changed): a token for the deployment's source is refused for it.
      source: recoverySource ?? requested ?? config.sourceId,
    });
  }
  return opened;
}

const GRANT_LIFECYCLE_TYPE = "https://pdpp.dev/grant-lifecycle";

/** A lifecycle recovery request: its one authorization detail is of the grant-lifecycle type (Core 1802). */
function isRecoveryRequest(parameters: Readonly<Record<string, unknown>>): boolean {
  return rows(parameters.authorization_details).some((detail) => object(detail).type === GRANT_LIFECYCLE_TYPE);
}

/** The source a client's authorization request names in its first authorization detail, if it names one. */
function requestedSource(parameters: Readonly<Record<string, unknown>>): string | undefined {
  const [first] = rows(parameters.authorization_details);
  const { id } = object(object(first).source);
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

/** The session id in an owner review location (Account's consent route or the server's own). */
function sessionOf(reviewUrl: URL): string {
  const segments = reviewUrl.pathname.split("/").filter(Boolean);
  return decodeURIComponent(segments.at(-2) ?? "");
}

/** Where the owner reviews a pending session: Account's consent route when Account fronts the server. */
function reviewLocation(config: VanaFamilyConfig, sessionId: string): string {
  const id = encodeURIComponent(sessionId);
  return config.account
    ? `${config.account.origin}/api/pdpp-consent/${id}/review`
    : `${config.baseUrl}/pdpp/v1/authorize/${id}/review`;
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : {};
const rows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

/**
 * The declaration name the server chose from a language map, with the language tag it chose: the review's own list of
 * chosen display values (`display_values`), which its digest covers. A flat name carries no tag and is left to the page.
 */
function chosenDeclarationLabel(review: Json): Pick<AuthorizationReviewTerms, "declarationLabel"> {
  const row = rows(review.display_values)
    .map(object)
    .find((entry) => entry.id === "display.name");
  // Core 1411 binds a language tag only for a value chosen from a language map; a plain-string value is bound as which
  // value it is and the exact string, with no language (Core 858: the AS must not assume one).
  return row && text(row.value)
    ? { declarationLabel: { member: "display.name", language: text(row.language) ? String(row.language) : null, text: String(row.value) } }
    : {};
}

type RevisionTerms = NonNullable<Extract<OwnerSelectionResult, { readonly review: unknown }>["review"]["revision"]>;

/**
 * Scope, time, purpose and retention terms on the exact served review revision (the review whose digest the owner
 * approves). Unlike the presentation mapper, this is a wire evidence decoder: do not fill a missing member, type or
 * bound from the declaration fixture, the request or a default.
 */
export function servedSelectionRevision(review: Json, digest: string): RevisionTerms | undefined {
  if (!rows(object(review.data).streams).some((stream) => Object.hasOwn(object(stream), "time_constraint"))) return undefined;
  return servedApprovedTerms(review, digest);
}

/**
 * The terms of the review the owner approved, as that review served them, for the digest the approval carried. The product
 * keeps one object for the final approval artifact and the review revision: the review whose `review_digest` the approval
 * names. So the artifact and the revision are both this read, bound to the approved digest and to nothing else.
 */
export function servedApprovedTerms(review: Json, digest: string): RevisionTerms | undefined {
  if (!digest || review.review_digest !== digest) return undefined;
  const data = object(review.data);
  const expiresAt = text(data.expires_at);
  const streams = rows(data.streams).map(object);
  const received = [];
  for (const stream of streams) {
    const name = text(stream.name);
    if (name === undefined) return undefined;
    const scope = {
      name,
      ...servedStrings(stream, "fields"),
      ...servedStrings(stream, "instance_ids"),
      ...servedStrings(stream, "required_fields"),
      ...servedStrings(stream, "resources"),
    };
    if (!Object.hasOwn(stream, "time_constraint")) {
      received.push(scope);
      continue;
    }
    const { field, type, since, until } = object(stream.time_constraint);
    if (
      !text(field) || (type !== "date" && type !== "date-time") ||
      (since !== undefined && !text(since)) ||
      (until !== undefined && !text(until)) ||
      (since === undefined && until === undefined)
    ) return undefined;
    received.push({
      ...scope,
      time_constraint: {
        field,
        type,
        ...(since !== undefined && { since }),
        ...(until !== undefined && { until }),
      },
    });
  }
  const requester = object(review.requester);
  const policy = object(review.policy);
  return {
    streams: received,
    ...(text(requester.client_id) ? { clientId: String(requester.client_id) } : {}),
    ...(text(policy.purpose_code) ? { purposeCode: String(policy.purpose_code) } : {}),
    ...(text(policy.purpose_description) ? { purposeDescription: String(policy.purpose_description) } : {}),
    ...(policy.retention === undefined ? {} : { retention: policy.retention }),
    ...(expiresAt === undefined ? {} : { expiresAt }),
  };
}

/** A served member that is a list of strings, as served; absent or malformed stays absent. */
function servedStrings(row: Json, member: string): Json {
  const value = row[member];
  return Array.isArray(value) && value.every((entry) => typeof entry === "string") ? { [member]: value } : {};
}

/** The declaration version each review the owner was shown resolved against, by review digest. */
const reviewedVersions = new Map<string, string>();
function noteReviewedVersion(review: Json): void {
  const digest = text(review.review_digest);
  const version = text(object(review.data).source_declaration_version) ?? text(review.source_declaration_version);
  if (digest !== undefined && version !== undefined) reviewedVersions.set(digest, version);
}

/** The review a result's owner approves, as the product served it (the JSON that carries its `review_digest`). */
const servedReviews = new WeakMap<AuthorizationReview, Json>();

/**
 * What the retained consent record kept for one approval: the owner's read of that record for the grant this run's token
 * exchange issued (GET /pdpp/v1/owner/grants/consent). Null when the owner's routes answer no record for the grant.
 */
async function readRetainedEvidence(
  config: VanaFamilyConfig,
  http: Fetch,
  target: { readonly grantId: string; readonly sourceId: string }
): Promise<Json | null> {
  const headers = { authorization: `Bearer ${await ownerBearer(config, http, target.sourceId)}` };
  const read = await http(`${config.baseUrl}/pdpp/v1/owner/grants/consent?grant_id=${encodeURIComponent(target.grantId)}`, { headers });
  if (!read.ok) return null;
  const evidence = object(await read.json().catch(() => undefined)).evidence;
  return typeof evidence === "object" && evidence !== null && !Array.isArray(evidence) ? (evidence as Json) : null;
}

/** Grants a review has already been matched to, so two approvals of one client never read the same record. */
const claimedGrants = new Set<string>();

/**
 * The consent record one approval wrote, found through the owner's own routes. The product writes the grant and its consent
 * evidence at the owner's approval, before the client redeems the code, so the grant the owner's listing shows after the
 * decision and not before is this approval's. The record counts only when its review digest is one this approval carried.
 * Nothing here reads a token or the client's copy of the grant.
 */
function consentRecordOf(config: VanaFamilyConfig, http: Fetch, target: { readonly clientId: string; readonly sourceId: string }) {
  let before: readonly Json[] | null = null;
  let after: readonly Json[] | null = null;
  let found: Json | null | undefined;
  return {
    /** Runs the owner's decision, listing the client's grants on both sides of it. */
    async around<T>(decide: () => Promise<T>): Promise<T> {
      before = await ownerGrantRows(config, http, target.clientId, target.sourceId).catch(() => null);
      const decided = await decide();
      after = await ownerGrantRows(config, http, target.clientId, target.sourceId).catch(() => null);
      found = undefined;
      return decided;
    },
    /** The record whose digest is one of these, or null when no new grant of the client carries one. */
    async evidence(digests: readonly string[]): Promise<Json | null> {
      if (found !== undefined) return found;
      if (before === null || after === null) return null;
      const known = new Set(before.map((row) => text(row.grant_id)));
      for (const row of after) {
        const grantId = text(row.grant_id);
        if (grantId === undefined || known.has(grantId) || claimedGrants.has(grantId)) continue;
        // biome-ignore lint/performance/noAwaitInLoops: each candidate is read until one carries this approval's digest
        const record = await readRetainedEvidence(config, http, { grantId, sourceId: target.sourceId });
        if (record && typeof record.review_digest === "string" && digests.includes(record.review_digest)) {
          claimedGrants.add(grantId);
          found = record;
          return record;
        }
      }
      return null;
    },
  };
}

/**
 * The persisted consent evidence as terms, for the approval whose digest is `approvedDigest`. The record keeps the digest the
 * approval bound (a hash over the decision fields: streams with their fields and instances, purpose, retention, expiry,
 * client) and, per stream, the required floor and the time window; it keeps no copy of the other members. So its terms are
 * the approved review's own, admitted only when the record's digest is that approval's digest, with the floor and time window
 * taken from the record's stored members. A record bound to another digest returns terms that carry nothing of the approval,
 * so the suite reads them as changed.
 */
export function retainedTermsOf(evidence: Json, approvedDigest: string, approved: RevisionTerms): RevisionTerms {
  if (evidence.review_digest !== approvedDigest) return { streams: [] };
  const own = membersTheRecordKeeps(evidence);
  const { clientClaims: _claims, clientDisplay: _display, declarationLabel: _label, ...digestBound } = approved as Partial<AuthorizationReviewTerms> & RevisionTerms;
  const stored = rows(evidence.streams).map(object);
  const streams = rows(approved.streams).map(object).map((row) => {
    const kept = stored.find((entry) => entry.name === row.name);
    const window = object(kept?.time_window);
    const { time_constraint, required_fields: _approvedFloor, ...rest } = row;
    const reviewed = object(time_constraint);
    return {
      ...rest,
      // The floor the record itself stored; one it did not store is absent, never an empty list.
      ...(Array.isArray(kept?.required_fields) ? { required_fields: rows(kept?.required_fields).map(String) } : {}),
      ...(Object.keys(reviewed).length > 0 && (window.since !== undefined || window.until !== undefined)
        ? {
            time_constraint: {
              field: reviewed.field,
              type: text(window.type) ?? reviewed.type,
              ...(text(window.since) ? { since: String(window.since) } : {}),
              ...(text(window.until) ? { until: String(window.until) } : {}),
            },
          }
        : {}),
    };
  });
  return { ...digestBound, ...own, streams };
}

/**
 * The terms the owner's consent-record route returns for one approval, apart from every other read of the review:
 * admitted only for the digest the approval carried, with the members the record itself keeps. A record the route does not
 * answer, or one bound to another digest, is no retained read (null), never a copy of the review.
 */
export async function retainedFromRecord(
  evidenceFor: () => Promise<Json | null | undefined>,
  served: Json,
  digest: string
): Promise<AuthorizationReviewTerms | null> {
  const evidence = await evidenceFor();
  const approved = servedApprovedTerms(served, digest);
  if (!evidence || !approved || evidence.review_digest !== digest) return null;
  return {
    accessMode: vanaReviewTerms(served).accessMode,
    earlierDeclarationLabels: [],
    ...retainedTermsOf(evidence, digest, approved),
  } as unknown as AuthorizationReviewTerms;
}

/**
 * The members the persisted consent record itself keeps, read from the record and not from the review it was approved
 * from: the client claims with their attribution, the requester metadata and the declaration display values the review
 * showed, and the recipient terms identity. A member the record does not keep is left out, so a surface that does not
 * carry it is unobserved and never inherits the review's copy.
 */
function membersTheRecordKeeps(evidence: Json): Partial<AuthorizationReviewTerms> {
  const claims = object(evidence.client_claims);
  const displayed = object(evidence.displayed);
  const client = object(displayed.client);
  const labels = rows(displayed.display_values)
    .map(object)
    .flatMap((entry) =>
      text(entry.id) && text(entry.value)
        ? [{ member: String(entry.id), language: text(entry.language) ?? null, text: String(entry.value) }]
        : []
    );
  const name = labels.find((label) => label.member === "display.name");
  const terms = object(evidence.recipient_terms);
  return {
    ...(Array.isArray(claims.commitments)
      ? {
          clientClaims: rows(claims.commitments).map(String),
          ...(typeof claims.attributed_to === "string" ? { claimAttribution: claims.attributed_to } : {}),
        }
      : {}),
    ...(Object.keys(object(client.display)).length > 0 ? { clientDisplay: object(client.display) } : {}),
    ...(text(client.display_name) ? { requesterLabel: String(client.display_name) } : {}),
    ...(name ? { declarationLabel: name } : {}),
    ...(text(terms.id) && text(terms.version) ? { recipientTerms: { id: String(terms.id), version: String(terms.version) } } : {}),
  };
}

// null denotes a timed response without usable revision evidence. Keep it
// distinct from a non-timed case that was not part of this capture.
const timedSelectionRevisions = new WeakMap<AuthorizationReview, RevisionTerms | null>();
function rememberSelectionRevision(result: AuthorizationReview, served: Json): void {
  if (rows(object(served.data).streams).some((row) => Object.hasOwn(object(row), "time_constraint"))) {
    timedSelectionRevisions.set(result, servedSelectionRevision(served, result.revision) ?? null);
  }
}

/** Map the server's review model (`review` in GET .../review) onto the suite's review terms. Unshown terms stay absent. */
export function vanaReviewTerms(review: Json): AuthorizationReviewTerms {
  const data = object(review.data);
  const policy = object(review.policy);
  const requester = object(review.requester);
  const expiresAt = data.expires_at;
  // The positive trust signal the review model carries, named as Core requires:
  // approval and verified domain control stay distinct, and neither is
  // presented as the other. The owner's page badge, when read, replaces this
  // model wording in termsFromPage; on the JSON route this is what the served
  // review itself states, so the case can tell a trusted requester from one
  // with no positive signal (null) instead of not running.
  const trust = [
    ...(requester.app_approved === true ? ["Approved app"] : []),
    ...(text(requester.verified_domain) ? [`Verified domain: ${String(requester.verified_domain)}`] : []),
  ];
  return {
    accessMode: data.access_mode === "single_use" ? "single_use" : "continuous",
    earlierDeclarationLabels: [],
    streams: rows(data.streams).map((entry) => {
      const stream = object(entry);
      const window = object(stream.time_constraint);
      const name = String(stream.name);
      const field = text(window.field);
      const type = field === undefined ? undefined : vanaSelectionTimeType(name, field);
      return {
        name,
        fields: rows(stream.fields).map(String),
        instance_ids: rows(stream.instance_ids).map(String),
        // A floor the served review does not state is absent, never an empty list.
        ...(Array.isArray(stream.required_fields) ? { required_fields: rows(stream.required_fields).map(String) } : {}),
        ...(Array.isArray(stream.resources) ? { resources: stream.resources.map(String) } : {}),
        ...(text(stream.sort_field) ? { sort_field: String(stream.sort_field) } : {}),
        ...(field && type
          ? {
              time_constraint: {
                field,
                type,
                ...(text(window.since) ? { since: String(window.since) } : {}),
                ...(text(window.until) ? { until: String(window.until) } : {}),
              },
            }
          : {}),
      };
    }) as unknown as AuthorizationReviewTerms["streams"],
    ...chosenDeclarationLabel(review),
    ...(text(requester.client_id) ? { clientId: String(requester.client_id) } : {}),
    // The requester metadata the AS resolved and the claims it bound, as the review model carries them.
    ...(Object.keys(object(requester.display)).length > 0 ? { clientDisplay: object(requester.display) } : {}),
    ...(Array.isArray(object(review.client_claims).commitments)
      ? { clientClaims: rows(object(review.client_claims).commitments).map(String) }
      : {}),
    ...(text(requester.display_name) ? { requesterLabel: String(requester.display_name) } : {}),
    positiveTrustIndicator: trust.length > 0 ? trust.join("; ") : null,
    ...(text(policy.purpose_code) ? { purposeCode: String(policy.purpose_code) } : {}),
    ...(text(policy.purpose_description) ? { purposeDescription: String(policy.purpose_description) } : {}),
    ...(policy.retention === undefined ? {} : { retention: policy.retention }),
    // The review model's `policy` is the purpose and retention the grant will carry, the Core terms a condition can become.
    // Every string it carries is a condition the review represents as Core-enforced.
    coreEnforcedConditions: stringLeaves(policy),
    ...(typeof expiresAt === "string" ? { expiresAt } : {}),
  };
}

function stringLeaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(stringLeaves);
  if (typeof value === "object" && value !== null) return Object.values(value).flatMap(stringLeaves);
  return [];
}

/** The server answers an owner decision with `{ redirect_uri }`; a browser follows it. Express that as the redirect. */
/** Independent rendered and review observations; the returned grant only identifies the issuance. */
export function observedApprovalRequester(
  envelope: unknown,
  html: string | undefined,
  decisionDigest: string | undefined,
  issued: unknown,
  clientId: string,
) {
  const review = object(object(envelope).review);
  if (html === undefined || !decisionDigest || review.review_digest !== decisionDigest) return undefined;
  const grants = rows(object(issued).authorization_details)
    .map(object)
    .filter((item) => item.type === "https://pdpp.dev/data-access")
    .map((item) => object(item.grant));
  if (grants.length !== 1 || !text(grants[0]?.grant_id) || object(grants[0]?.client).client_id !== clientId) return undefined;
  const artifact = vanaReviewTerms(review);
  const shown = presentationFromPage(html);
  if (!shown.clientDisplay || !artifact.clientDisplay || artifact.clientId !== clientId) return undefined;
  return { artifact, clientDisplay: shown.clientDisplay };
}

/**
 * The redirect the case follows on to the app, from the JSON reply the owner's approve or deny route gave. With
 * `route` named (Account fronts the server), the reply itself is kept beside the redirect, so a verdict cites the reply
 * the product gave and not the redirect made here.
 */
export async function asRedirect(response: Response, route?: string): Promise<Response> {
  if (!response.ok) {
    return response;
  }
  const raw = await response.clone().text().catch(() => "");
  const body = (() => {
    try {
      return JSON.parse(raw) as { redirect_uri?: unknown };
    } catch {
      return undefined;
    }
  })();
  if (typeof body?.redirect_uri !== "string") {
    return response;
  }
  return handedOn(body.redirect_uri, route === undefined ? undefined : {
    source: route,
    status: response.status,
    body: raw,
    ...(response.headers.get("content-type") === null ? {} : { contentType: response.headers.get("content-type") as string }),
  });
}

/**
 * The redirect to the app that the case is handed after an owner's decision. When the deployment's own reply to that
 * decision was read (Account's page, or its approve and deny routes), it is kept with the redirect: the redirect is the
 * kit's hand-off, the reply is what the product said.
 */
function handedOn(location: string, reply: OwnerDecisionReply | undefined): Response {
  const handoff = new Response(null, { status: 302, headers: { location } });
  return reply === undefined ? handoff : keepOwnerDecisionReply(handoff, reply);
}

/**
 * Account's page took the owner's browser to the app and no reply of the product was read for it (the page's "Return to
 * the app" builds the redirect itself). What was observed is the browser's request at the app's callback, kept as that.
 */
export function navigatedTo(location: string, reply: OwnerDecisionReply | undefined): Response {
  return handedOn(location, reply ?? {
    source: "Account page: the owner's browser sent to the app (request at the callback)",
    status: 0,
    body: "",
    location,
    navigation: true,
  });
}

/** The owner's approve or deny route on Account for a session, named without the session. */
export function accountDecisionRoute(path: "approve" | "deny"): string {
  return `Account owner ${path === "approve" ? "approval" : "denial"} (POST /api/pdpp-consent/{session}/${path})`;
}

/**
 * The owner's streams, fields and time bounds as the server's review and approve routes carry them (and Account's, which
 * forward them): `decline[s]`, `field[s]` and `since[s]`/`until[s]` on the review, `owner_choices` on the approval. An
 * instance pick is carried apart (`instancePicksOf`); a resource pick has no such member: it is not offered.
 */
function ownerChoicesOf(streams: NonNullable<AuthorizationOwnerChoice["streams"]>): OwnerChoices {
  const declineStreams: string[] = [];
  const fields: Record<string, readonly string[]> = {};
  const timeRange: Record<string, { since?: string; until?: string }> = {};
  for (const [name, wanted] of Object.entries(streams)) {
    if (wanted === null) {
      declineStreams.push(name);
      continue;
    }
    if (wanted.resources !== undefined) {
      throw stop.control(
        "owner-review.resource-pick",
        `An owner choice of resources for ${name}, which the review and approval routes do not carry`
      );
    }
    if (wanted.fields !== undefined) {
      fields[name] = wanted.fields;
    }
    if (wanted.timeRange !== undefined) {
      const { since, until } = wanted.timeRange;
      timeRange[name] = { ...(since === undefined ? {} : { since }), ...(until === undefined ? {} : { until }) };
    }
  }
  return { declineStreams, fields, timeRange };
}

/**
 * The owner's instance picks as the server's own owner routes carry them: `instance[stream]` on the review query and
 * `instance_choices` on the approval body (pdpp-auth.ts parseInstanceChoices and the approve route). Undefined when the
 * choice names none.
 */
function instancePicksOf(choice: AuthorizationOwnerChoice | undefined): Record<string, string[]> | undefined {
  const picks = Object.entries(choice?.streams ?? {}).flatMap(([name, wanted]) =>
    wanted?.instanceIds === undefined ? [] : [[name, [...wanted.instanceIds] as string[]] as const]
  );
  return picks.length > 0 ? Object.fromEntries(picks) : undefined;
}

/** True when the owner's choice names streams and declines every one of them. */
function declinesEveryStream(choice: AuthorizationOwnerChoice): boolean {
  const named = Object.values(choice.streams ?? {});
  return named.length > 0 && named.every((wanted) => wanted === null);
}

/**
 * The owner's review and decision on the JSON route: Account's consent routes when Account fronts the server, else the
 * server's own owner routes. This is the path where the page cannot be reached, and the one the page's review is
 * compared with. It carries the owner's streams, fields and time bounds, not an expiry, a language or a representative.
 */
function jsonOwnerReview(config: VanaFamilyConfig, http: Fetch, sessions: SessionSources) {
  return async (
    location: string,
    choice?: AuthorizationOwnerChoice,
    // The review is read without the choice in its query, and the choice is carried only on the approval.
    choiceOnApprovalOnly = false
  ): Promise<AuthorizationReview | null> => {
    const narrowing = choice?.streams === undefined ? undefined : ownerChoicesOf(choice.streams);
    const instancePicks = instancePicksOf(choice);
    const proposedRetention = retentionOf(choice);
    const proposedCondition = conditionOf(choice);
    if (choice?.expiresAt !== undefined) {
      throw stop.control("owner-review.expiry", "An owner review control that sets the grant expiry");
    }
    if (choice?.language !== undefined) {
      throw stop.control("owner-review.language", "An owner language choice on the consent surface");
    }
    if (choice?.representativeSessions !== undefined) {
      throw stop.control("owner-review.representatives", "Authorized and unauthorized representative sessions");
    }
    const reviewUrl = new URL(location);
    const reviewedSource = sessions.get(sessionOf(reviewUrl))?.source ?? config.sourceId;
    const owner = await ownerBearer(config, http, reviewedSource);
    const sessionUrl = reviewUrl.href.replace(REVIEW_SUFFIX, "");
    const headers = ownerHeadersFor(reviewUrl, config.account, owner);
    // The review is a product call: a refusal goes to the suite as the answer of `authorization.review`, which
    // attributes it by the duty Core places on the product at that step.
    // The refusal's own body (its error_description) is kept with the refusal for the case that reads it; ProductAnswer
    // itself keeps no body text.
    let refusedBody: unknown;
    const reviewed = await adapterStep(
      "authorization.review",
      async () => {
        const choiceUrl = new URL(reviewUrl);
        for (const [key, value] of new URLSearchParams(ownerChoiceQuery(choiceOnApprovalOnly ? undefined : narrowing).slice(1))) {
          choiceUrl.searchParams.append(key, value);
        }
        // The owner's instance pick resolves the review; it is sent on the review even when other choices wait for the approval.
        for (const [stream, picks] of Object.entries(instancePicks ?? {})) {
          for (const pick of picks) choiceUrl.searchParams.append(`instance[${stream}]`, pick);
        }
        // The owner's proposed retention is a condition on the review (owner conditions: retention_max_duration and
        // retention_on_expiry), carried by the server's own owner route; Account's page has no control for it.
        if (proposedRetention) {
          choiceUrl.searchParams.append("retention_max_duration", proposedRetention.max_duration);
          choiceUrl.searchParams.append("retention_on_expiry", proposedRetention.on_expiry);
        }
        // An owner condition outside the two the owner route defines (retention, purpose) is sent as its own member, the
        // way an owner's client of the route could send one; the route has nothing to attach it to.
        if (proposedCondition !== undefined) choiceUrl.searchParams.append("condition_other", proposedCondition);
        const answered = await http(choiceUrl, { headers, redirect: "manual" });
        if (!answered.ok) refusedBody = await answered.clone().json().catch(() => undefined);
        if (!answered.ok && process.env.VANA_TRACE) {
          // VANA_TRACE=1: show the server's refusal, to tell a product answer from an arrangement fault.
          process.stderr.write(
            `  GET ${reviewUrl.pathname} -> ${answered.status} ${(await answered.clone().text()).slice(0, 400)}\n`
          );
        }
        return answered;
      },
      { request: { method: "GET", url: `${reviewUrl.origin}${reviewUrl.pathname}` } }
    ).catch((error: unknown) => {
      if (error instanceof ProductAnswer && refusedBody !== undefined) reviewRefusalBodies.set(error, refusedBody);
      throw error;
    });
    const envelope = object(await reviewed.json().catch(() => undefined));
    const review = object(envelope.review ?? envelope.recovery);
    const digest = text(review.review_digest);
    if (!digest) {
      // The server asks the owner to choose an instance before it shows a review.
      return null;
    }
    const shown = vanaReviewTerms(review);
    const choicesBody = ownerChoiceBody(narrowing);
    const conditionsBody =
      proposedRetention || proposedCondition !== undefined
        ? {
            owner_conditions: {
              ...(proposedRetention ? { retention: proposedRetention } : {}),
              ...(proposedCondition !== undefined ? { other: proposedCondition } : {}),
            },
          }
        : {};
    // The decision carries an owner token minted for the reviewed source when the owner decides: a token minted at
    // review time stops being scoped to the source once the owner removes the reviewed connection, and the server
    // then refuses the approval for the token, not for the change the owner made.
    const decide = async (path: "approve" | "deny", body: Json) =>
      http(`${sessionUrl}/${path}`, {
        method: "POST",
        headers: {
          ...ownerHeadersFor(reviewUrl, config.account, await ownerBearer(config, http, reviewedSource)),
          "content-type": "application/json",
        },
        redirect: "manual",
        body: JSON.stringify(body),
      }).then((answered) => asRedirect(answered, config.account ? accountDecisionRoute(path) : undefined));
    const askedClient = text(sessions.get(sessionOf(reviewUrl))?.parameters.client_id);
    const record = askedClient === undefined ? undefined : consentRecordOf(config, http, { clientId: askedClient, sourceId: reviewedSource });
    const result: AuthorizationReview = {
      artifact: shown,
      shown,
      revision: digest,
      // The owner's consent-record route for the grant this approval created (found through the owner's grant listing).
      retained: () => retainedFromRecord(() => (record ? record.evidence([digest]) : Promise.resolve(null)), review, digest),
      finish: (decision, revision) =>
        decision === "approve"
          ? (() => {
              const approve = () => decide("approve", { review_digest: revision, ...(choicesBody ? { owner_choices: choicesBody } : {}), ...(instancePicks ? { instance_choices: instancePicks } : {}), ...conditionsBody });
              return record ? record.around(approve) : approve();
            })()
          : decide("deny", {}),
    };
    noteReviewedVersion(review);
    rememberSelectionRevision(result, review);
    servedReviews.set(result, review);
    return result;
  };
}

/**
 * The browser's trace of one review's assets, with the logo policy the product's own review states for the requester. The
 * product shows a client-supplied logo only for an approved app or a client whose domain it verified, so a requester that
 * is neither (`app_approved` false, no `verified_domain`) is under the denied branch; the other two are named from the
 * same two fields. The trace itself is the browser's: nothing here reads the page's HTML.
 */
export function assetTraceOf(review: Json, assets: ReviewAssets | undefined): Pick<AuthorizationReview, "assetTrace"> {
  if (assets === undefined) return {};
  const requester = object(review.requester);
  const logoPolicy =
    typeof requester.verified_domain === "string" ? "verified" : requester.app_approved === true ? "approved-proxied" : "denied";
  return { assetTrace: { complete: assets.complete, logoPolicy, requestedUrls: assets.requestedUrls, visibleIconUrl: assets.visibleIconUrl } };
}

/**
 * An artifact whose declaration label and per-stream floor are the ones the server's review states (the review whose
 * digest the approval carried), not the page's reading of them: a member the review does not state is left out, never
 * filled from the page.
 */
export function withServedMembers(artifact: AuthorizationReviewTerms, served: AuthorizationReviewTerms): AuthorizationReviewTerms {
  const { declarationLabel: _page, ...withoutLabel } = artifact;
  return {
    ...withoutLabel,
    ...(served.declarationLabel ? { declarationLabel: served.declarationLabel } : {}),
    streams: artifact.streams.map(({ required_fields: _own, ...row }) => {
      const floor = served.streams.find((entry) => entry.name === row.name)?.required_fields;
      return (floor === undefined ? row : { ...row, required_fields: floor }) as AuthorizationReviewTerms["streams"][number];
    }),
  };
}

/** The members of the server's review model that the page must show the same way; the model is what the page is read against. */
function modelFacts(terms: AuthorizationReviewTerms): Json {
  return {
    accessMode: terms.accessMode,
    purposeCode: terms.purposeCode,
    streams: terms.streams.map(({ name, fields, instance_ids, required_fields }) => ({
      name,
      fields: [...fields].sort(),
      instance_ids: [...instance_ids].sort(),
      required_fields: required_fields === undefined ? undefined : [...required_fields].sort(),
    })),
  };
}

/** The entry through which the owner's page takes a client's request. */
const ACCOUNT_PUSH_ENTRY = "Account pushed authorization request route (POST /api/pdpp/par)";

/** What the owner's page showed when it would not let the owner approve, keyed by the stop the decision threw. */
const ownerPageRefusals = new WeakMap<object, { reason: string; url: string }>();

/** Controls the owner's choice reached that the page shows ticked and locked, keyed by the review that page showed. */
const lockedReviews = new WeakMap<object, readonly LockedField[]>();
const ownerPageReviews = new WeakMap<AuthorizationReview, PageReview>();

/**
 * The labels the owner's page showed on its choice step before any choice, read from the page's stream rows. Undefined when
 * the review did not come from the page, or the page shows no label; the suite then reads the case as not run.
 */
function preChoiceLabels(review: AuthorizationReview | PageReview): NonNullable<SelectionSubmission["streamChoices"]> | undefined {
  const page = ("observed" in review ? review : ownerPageReviews.get(review))?.observed;
  if (!page?.streamNecessity || !page.language) return undefined;
  return {
    language: page.language,
    labels: Object.entries(page.streamNecessity).map(([stream, text]) => ({ stream, text })),
  };
}

/**
 * What the owner's page approved, when that is a different review from the one the kit read before the owner's choice.
 * The page fetches the review for the owner's narrowed choice when the owner decides, and sends that review's digest in its
 * approval (ApprovalPageCapture.decisionDigest). Terms and revision read from the review the page fetched for that digest are
 * what the owner approved; the review read before the choice still holds the un-narrowed terms.
 */
interface ApprovedPageReview {
  readonly shown: AuthorizationReviewTerms;
  /** Undefined when the approved review carries no time bound; null when it is timed but its revision is not usable evidence. */
  readonly revisionTerms: RevisionTerms | null | undefined;
  /** The review the page fetched and approved at the owner's click, and the digest that approval carried. */
  readonly served: Json;
  readonly digest: string;
}
const approvedPageReviews = new WeakMap<AuthorizationReview, () => ApprovedPageReview | undefined>();

const sameMembers = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((member) => b.includes(member));

/**
 * The owner's review and decision. On the owner's page when the page can show the request, else on the JSON route.
 * The page's review is the one the suite reads and decides; the JSON route's review of the session the client's request
 * opened is read beside it, and any difference between the two is kept in pages/index.json.
 */
function ownerReview(
  config: VanaFamilyConfig,
  http: Fetch,
  sessions: SessionSources,
  lockedIsOutcome = false,
  routeWhenNotOffered = false
) {
  const followed = ownerReviewOrReturn(config, http, sessions, lockedIsOutcome, routeWhenNotOffered);
  return async (location: string, choice?: AuthorizationOwnerChoice): Promise<AuthorizationReview | null> => {
    const reached = await followed(location, choice, false);
    // Only a caller that asked to follow the page's "Return to the app" is given the callback answer.
    return reached instanceof Response ? null : reached;
  };
}


/** The source the pushed request's one authorization detail names. */
function pushedSource(pushed: URLSearchParams): string | undefined {
  try {
    const details: unknown = JSON.parse(pushed.get("authorization_details") ?? "null");
    return Array.isArray(details) ? text(object(object(details[0]).source).id) : undefined;
  } catch {
    return undefined;
  }
}

/** What the report says of an owner choice made on Account's own endpoint (see `ownerStepNote`). */
export const ACCOUNT_ENDPOINT_NOTE =
  "The owner's choice was sent to Account's own endpoint because Account's page does not offer it.";

/** The product answer an owner's page was given instead of a review, as the page received it. */
function pageRefusal(refusal: PageRefusal): ProductAnswer {
  let body: unknown;
  try {
    body = JSON.parse(refusal.body);
  } catch {
    body = undefined;
  }
  const answer = new ProductAnswer(refusal.member, {
    status: refusal.status,
    ...(body === undefined ? {} : { body }),
    request: { method: refusal.method, url: refusal.url },
  });
  if (body !== undefined) reviewRefusalBodies.set(answer, body);
  return answer;
}

/** Account entry: the owner's step could not be made on Account's page, so the record is not run. */
function noAccountRoute(reason: string): never {
  throw stop.control("owner-review.account-page", `The owner's step on Account's page for the client's own pushed request (${reason})`);
}

/**
 * The same review, and, when the owner's page shows no review but offers "Return to the app", the callback the client's
 * browser lands on if it takes it (a Response: the client's terminal answer). `followRefusal` asks for that.
 */
function ownerReviewOrReturn(
  config: VanaFamilyConfig,
  http: Fetch,
  sessions: SessionSources,
  lockedIsOutcome = false,
  routeWhenNotOffered = false
) {
  const jsonRoute = jsonOwnerReview(config, http, sessions);
  return async (
    location: string,
    choice: AuthorizationOwnerChoice | undefined,
    followRefusal: boolean
  ): Promise<AuthorizationReview | Response | null> => {
    const entry = sessions.accountEntries.get(location);
    // Account entry has no JSON owner route to fall back to: the owner's step is Account's page or nothing.
    const json: typeof jsonRoute = entry ? async () => noAccountRoute("the page could not carry it") : jsonRoute;
    const entrySession = entry ? `account:${entry.requestUri ?? location}` : sessionOf(new URL(location));
    const opened = entry ? { parameters: entry.parameters, source: entry.source } : sessions.get(entrySession);
    /**
     * A client's browser that the server's refusal stopped on Account's review step has one way on: the page's own "Return
     * to the app" sends /deny for the session, and the deny's redirect is the client's callback. This makes that same
     * call on Account's route, for a caller that follows the refusal; any other answer is the caller's to see.
     */
    // Account entry: what Account's completion route needs to give the client its redirect for this pushed request.
    const completionOf = (requestUri: string | undefined) =>
      entry && config.account && requestUri !== undefined
        ? {
            accountOrigin: config.account.origin,
            sessionCookie: config.account.sessionCookie,
            resource: new URL(config.baseUrl).origin,
            clientId: text(entry.parameters.client_id) ?? config.clientId,
            requestUri,
            sourceId: entry.source,
          }
        : undefined;
    // A pushed request names its request_uri up front; one the run pushes when it opens the page learns it from Account's answer.
    let completion = completionOf(entry?.requestUri);
    const denyRefused = async (error: unknown, reviewAt: string = location): Promise<Response> => {
      if (!(error instanceof ProductAnswer && error.member === "authorization.review" && error.status >= 400 && error.status < 500)) {
        throw error;
      }
      const reviewUrl = new URL(reviewAt);
      const reviewedSource = sessions.get(sessionOf(reviewUrl))?.source ?? sessions.get(entrySession)?.source ?? config.sourceId;
      return await http(`${reviewUrl.href.replace(REVIEW_SUFFIX, "")}/deny`, {
        method: "POST",
        headers: {
          ...ownerHeadersFor(reviewUrl, config.account, await ownerBearer(config, http, reviewedSource)),
          "content-type": "application/json",
        },
        redirect: "manual",
        body: JSON.stringify({}),
      })
        .then((answered) => asRedirect(answered, config.account ? accountDecisionRoute("deny") : undefined))
        .then((denied) => (completion && reviewAt !== location ? throughAccountCompletion(http, completion, "deny", denied) : denied));
    };
    /**
     * Account entry: the review of the session the page opened, on Account's own consent route (the one the page's script
     * calls), for an owner choice the page's controls do not offer. The choice, and what the product answers to it, are
     * the owner's own; only the page's missing control is stood in for. Undefined outside Account entry.
     */
    const accountReviewOf = (session: string): string | undefined => {
      if (!(entry && config.account)) return undefined;
      sessions.set(session, { parameters: entry.parameters, source: entry.source });
      return reviewLocation(config, session);
    };
    /**
     * The owner's review and decision on Account's consent route. Account's route ends only the server's session; the
     * redirect the client gets is Account's completion of the pushed request, as on the page (vana-ps-account-completion.ts).
     */
    const accountRoute = async (reviewAt: string, ownerChoice?: AuthorizationOwnerChoice, choiceOnApprovalOnly = false) => {
      const reviewed = await jsonRoute(reviewAt, ownerChoice, choiceOnApprovalOnly);
      const completing = completion;
      if (!(reviewed && completing)) return reviewed;
      const decide = reviewed.finish;
      // The review object is keyed by identity in the reviews the kit has noted, so its decision is replaced in place.
      (reviewed as { finish: typeof decide }).finish = async (decision, revision) =>
        await throughAccountCompletion(http, completing, decision === "approve" ? "approve" : "deny", await decide(decision, revision));
      return reviewed;
    };
    const page = config.page;
    // The page has no control for a retention the owner proposes or an instance the owner picks: those choices are made
    // on the server's owner route.
    // Account's page has a step for an instance pick (the owner chooses among the source's instances before the review); the
    // server's owner route is the way to a pick only where there is no Account page.
    if (!(page && opened) || retentionOf(choice) !== undefined || conditionOf(choice) !== undefined || (!entry && instancePicksOf(choice) !== undefined)) {
      if (entry) {
        if (page && (retentionOf(choice) !== undefined || conditionOf(choice) !== undefined)) {
          // The page has no control for a retention the owner proposes or a condition. The page still opens the review for the
          // pushed request (the app's entry), and the owner's choice is made on Account's own consent route for that session, as
          // for any control the page lacks; the report says so (ACCOUNT_ENDPOINT_NOTE).
          const shown =
            entry.requestUri === undefined
              ? await page.open(entry.parameters, undefined, false, lockedIsOutcome, routeWhenNotOffered)
              : await page.openPushed(entry.requestUri, entry.parameters, undefined, false, lockedIsOutcome, routeWhenNotOffered);
          if (entry.requestUri === undefined) completion = completionOf(shown.requested?.requestUri);
          if (shown.kind === "review") {
            const accountReview = accountReviewOf(shown.review.session);
            if (accountReview !== undefined) {
              page.note({ path: "account-route", entrySession, pageSession: shown.review.session, reason: "the page has no control for a proposed retention or a condition" });
              sessions.madeOnAccountEndpoint.add(location);
              return followRefusal
                ? await accountRoute(accountReview, choice).catch((error: unknown) => denyRefused(error, accountReview))
                : await accountRoute(accountReview, choice);
            }
          }
          noAccountRoute(shown.kind === "unreachable" ? shown.reason : "no Account consent route for the page's session");
        }
        noAccountRoute(page ? "the page has no control for a proposed retention or a condition" : "no Account page is configured for this run");
      }
      if (!followRefusal) {
        return json(location, choice);
      }
      // No page to click on: the same deny the page's "Return to the app" sends, made without the page.
      return json(location, choice).catch(denyRefused);
    }
    const outcome = entry
      ? entry.requestUri === undefined
        ? await page.open(entry.parameters, choice, followRefusal, lockedIsOutcome, routeWhenNotOffered)
        : await page.openPushed(entry.requestUri, entry.parameters, choice, followRefusal, lockedIsOutcome, routeWhenNotOffered)
      : await page.open(opened.parameters, choice, followRefusal, lockedIsOutcome, routeWhenNotOffered);
    if (entry && entry.requestUri === undefined) completion = completionOf(outcome.requested?.requestUri);
    if (outcome.kind === "unreachable") {
      // The route stands in only for a control the page itself reported missing: a page that offers the control is the owner's step.
      const accountReview = entry && outcome.session !== undefined && outcome.notOffered !== undefined ? accountReviewOf(outcome.session) : undefined;
      if (accountReview !== undefined) {
        // The page showed the review but has no control for this choice (a locked required field, a stream it will not
        // let the owner decline, a bound it will not accept). The owner's choice is made on Account's consent route for
        // the same session, and the server's own answer decides it, as the direct setup does on the server's route.
        page.note({ path: "account-route", entrySession, pageSession: outcome.session, reason: outcome.reason });
        sessions.madeOnAccountEndpoint.add(location);
        return followRefusal
          ? await accountRoute(accountReview, choice).catch((error: unknown) => denyRefused(error, accountReview))
          : await accountRoute(accountReview, choice);
      }
      if (entry && outcome.returned === undefined) {
        if (outcome.refusal && !followRefusal) {
          // The page was refused the review of the client's own request, or the opening of its session: that answer of the
          // product, as the page received it, is the owner step's answer. The caller that ends the session by the page's
          // "Return to the app" does so through `observeReviewEntry`, which follows the refusal.
          throw pageRefusal(outcome.refusal);
        }
        noAccountRoute(outcome.reason);
      }
      if (outcome.returned !== undefined) {
        page.note({ path: "page", entrySession, decision: `the page showed no review and "Return to the app" sent the browser to the app (${outcome.reason})` });
        return config.account ? navigatedTo(outcome.returned, outcome.returnedReply) : handedOn(outcome.returned, undefined);
      }
      page.note({ path: "json-fallback", entrySession, reason: outcome.reason });
      // The page could not show the request (a disposable server is not the one Account lists for the owner), so the
      // refusal is read and the session ended on Account's own routes, the ones the page would call.
      const viaRoute = followRefusal ? await json(location, choice).catch(denyRefused) : await json(location, choice);
      if (viaRoute instanceof Response) {
        return viaRoute;
      }
      // Account's refusal of the pushed request is kept beside the JSON route's review, so each entry is judged apart.
      return viaRoute && outcome.pushRefusal
        ? { ...viaRoute, entryRefusals: [{ entry: ACCOUNT_PUSH_ENTRY, ...outcome.pushRefusal }] }
        : viaRoute;
    }
    const { review: shownByPage } = outcome;
    const pageReview = object(shownByPage.envelope.review ?? shownByPage.envelope.recovery);
    const digest = text(pageReview.review_digest);
    if (!digest) {
      page.note({ path: "json-fallback", entrySession, reason: "the page's review carried no review digest" });
      return json(location, choice);
    }
    const model = vanaReviewTerms(pageReview);
    // The whole final review is read for prevention wording, not only the sections the page names.
    const observedPage = {
      ...shownByPage.observed,
      otherDisclosureWording: otherDisclosureWording(shownByPage.html, shownByPage.observed),
    };
    const { terms, differences } = termsFromPage(model, observedPage);
    // The same session's review on the JSON route, for the comparison: what the page showed against what the route carries.
    const viaJson = await json(location).catch(() => null);
    const routeDifferences =
      viaJson?.shown && JSON.stringify(modelFacts(viaJson.shown)) !== JSON.stringify(modelFacts(model))
        ? [`the entry session's JSON review differs from the page session's: ${JSON.stringify(modelFacts(viaJson.shown))} against ${JSON.stringify(modelFacts(model))}`]
        : [];
    page.note({
      path: "page",
      entrySession,
      pageSession: shownByPage.session,
      pageNumber: shownByPage.record.seq,
      differences: [...differences, ...routeDifferences],
    });
    // What the page shows of the client's claims and the requester; the review model's own claims and metadata are the artifact's.
    const fromPage = presentationFromPage(shownByPage.html);
    const attributed = object(pageReview.client_claims).attributed_to;
    const bound =
      terms.clientClaims && fromPage.claimPresentation
        ? {
            claimPresentation: {
              ...fromPage.claimPresentation,
              claim: terms.clientClaims.join("\n"),
              attributedTo: typeof attributed === "string" ? attributed : null,
            },
          }
        : {};
    const lockedHere = shownByPage.locked ?? [];
    const pageClient = text(opened.parameters.client_id);
    const pageRecord = pageClient === undefined ? undefined : consentRecordOf(config, http, { clientId: pageClient, sourceId: opened.source });
    const retainedBindingOf = async (grantId: string | undefined, read: Fetch): ReturnType<NonNullable<AuthorizationReview["retainedBinding"]>> => {
      if (grantId === undefined) return null;
      const evidence = await readRetainedEvidence(config, read, { grantId, sourceId: opened.source });
      const revision = text(evidence?.review_digest);
      if (!evidence || revision === undefined) return null;
      const kept = rows(evidence.streams).map(object).find((stream) => stream.name === FIXTURE.stream);
      const required = kept?.required_fields;
      return {
        provenance: "independent-owner-readback" as const,
        grantId,
        subjectAlias: "vana-owner",
        revision,
        floor: kept !== undefined && Array.isArray(required) ? { stream: FIXTURE.stream, requiredFields: required.map(String) } : null,
        terms: null,
      };
    };
    const pageReviewResult: AuthorizationReview = {
      // The review the server served for the approved digest (the one the owner approved, else the one the page showed)
      // states the label and floors the artifact binds; the page's own reading of them is the shown side.
      get artifact() {
        const approved = approvedPageReviews.get(pageReviewResult)?.();
        return withServedMembers({ ...terms, ...bound }, vanaReviewTerms(approved?.served ?? pageReview));
      },
      shown: { ...terms, ...fromPage },
      revision: digest,
      renderedHtml: shownByPage.html,
      ...assetTraceOf(pageReview, shownByPage.assets),
      // A recorded reading of the captured page is supplied only for the kinds no signed statement replaces yet
      // (vana-page-readings.ts). The page's sections, the restriction text and the narrowing and delete words are not
      // supplied: the suite captures them, and a signed statement bound to their digest closes the record.
      ...((reading) => (reading ? { semanticReview: reading } : {}))(suppliedReviewOf(shownByPage.html, terms.requesterLabel)),
      // The mode is the page's own words; the page's prose is not tagged with a language beyond the document's.
      displayedAccessMode: { language: null, mode: accessModeOf(shownByPage.observed.accessMode) },
      // The owner's consent-record route for this approval's grant: by the grant the callback named, else the one the owner's
      // grant listing gained at the approval. Nothing here reads the artifact or the shown terms.
      retained: () => {
        const approved = approvedPageReviews.get(pageReviewResult)?.();
        const approvedDigest = approved?.digest ?? digest;
        const grantId = shownByPage.completedGrantId;
        return retainedFromRecord(
          () => (grantId !== undefined ? readRetainedEvidence(config, http, { grantId, sourceId: opened.source }) : (pageRecord?.evidence([digest, approvedDigest]) ?? Promise.resolve(null))),
          approved?.served ?? pageReview,
          approvedDigest
        );
      },
      // A separate owner read of the consent record the approval wrote (the owner's consent route for the grant the callback
      // named): the approved revision, and the required-field floor the record kept for the fixture stream. Nothing here reads
      // the page, the artifact or the grant. The record keeps no purpose or retention of its own, so no terms are claimed.
      retainedBinding: () => retainedBindingOf(shownByPage.completedGrantId, http),
      // The same owner read once the server was stopped and started on its stored state, so nothing it answers comes from what
      // it held in memory at the approval. Only a throwaway server may be restarted; the measured one gives no such read.
      ...(config.disposableOwnerPage === true && disposableAt(config.baseUrl) !== undefined ? {
        retainedBindingAfterRestart: async () => {
          const handle = disposableAt(config.baseUrl);
          const grantId = shownByPage.completedGrantId;
          if (handle === undefined || grantId === undefined) return null;
          await handle.restart();
          // The process-wide fetch swaps the boot credential the restart replaced; the reads above used the first one.
          return retainedBindingOf(grantId, globalThis.fetch.bind(globalThis));
        },
      } : {}),
      ...(config.disposableOwnerPage === true && config.operatorToken && opened.source === FIXTURE.source ? {
        declarationDisplayBinding: async () => {
          const grantId = shownByPage.completedGrantId;
          const approved = shownByPage.approvedEnvelope;
          const served = object(approved?.review ?? approved?.recovery);
          const revision = text(served.review_digest);
          // The page's deciding request must bind the digest on this served review. Never fall back to the open review.
          if (grantId === undefined || revision === undefined || revision.length > 128 ||
            shownByPage.approvalPage?.decisionDigest !== revision) return null;
          const record = await readRetainedEvidence(config, http, { grantId, sourceId: opened.source }).catch(() => null);
          const retainedRevision = text(record?.review_digest);
          return {
            // The product's approved artifact and review revision are this one served response, not two independent reads.
            approvedReview: { provenance: "approved-owner-review-response" as const, revision,
              values: observedDisplayValues(served.display_values) ?? null },
            // This independent read quotes the owner's record as returned, even if it disagrees with the approved digest.
            retained: retainedRevision === undefined || retainedRevision.length > 128 ? null : {
              provenance: "independent-owner-readback" as const, revision: retainedRevision,
              values: observedDisplayValues(object(record?.displayed).display_values) ?? null,
            },
            // A separate reader's complete inventory of the captured page's declaration-authored text, found by the page's
            // exact text. It is never built from the served or retained values above; none recorded leaves the key out.
            ...((finalPage) => (finalPage ? { finalPage } : {}))(finalPageInventoryOf(shownByPage.html, terms.requesterLabel, revision)),
          };
        },
      } : {}),
      // The earlier step is the page as it stood before the owner's choice; its wording counts when the page's text is a
      // display value the server's review bound. The record is read back through the owner's own route.
      ...(shownByPage.preview
        ? {
            earlierSteps: earlierDeclarationLabels(shownByPage.preview.streams, object(shownByPage.preview.review.review ?? shownByPage.preview.review.recovery)).map(
              (label) => ({ label, affectedChoice: choice !== undefined, ...(shownByPage.preview?.html ? { page: shownByPage.preview.html } : {}) })
            ),
            retainedDisplay: async () => {
              const grantId = shownByPage.completedGrantId;
              if (grantId !== undefined) return readRetainedDisplay(config, http, { grantId, sourceId: opened.source });
              // The approval's callback named no grant: the record is the one the owner's grant listing gained at the approval.
              const evidence = await pageRecord?.evidence([digest, ...(approvedPageReviews.get(pageReviewResult)?.()?.digest ? [approvedPageReviews.get(pageReviewResult)?.()?.digest as string] : [])]);
              if (!evidence) {
                throw stop.fixture("owner-approval.retained-display", "A grant ID from this run’s completed approval, bound to its callback");
              }
              return displayValuesOf(evidence);
            },
          }
        : {}),
      finish: async (decision, revision) => {
        // A digest the page did not show (the suite's stale approval). The direct setup makes that exchange on the JSON
        // route. Through Account there is no such route, so the owner's own click on Account's page is made and the
        // browser sends that digest in place of the one the page held: the page's Approve, Account's route and the
        // Personal Server's answer are the product's.
        const staleOnPage = revision !== digest && !viaJson && entry !== undefined && decision === "approve";
        if (revision !== digest && !staleOnPage) {
          if (!viaJson) {
            throw stop.control("owner-review.json-digest", "An owner review the JSON route shows, to decide with a digest the page did not show");
          }
          return viaJson.finish(decision, revision);
        }
        const pageDecide = () => shownByPage.decide(decision, staleOnPage ? { digest: revision } : undefined);
        if (staleOnPage) {
          page.note({ path: "page", entrySession, pageSession: shownByPage.session, decision: "approve with a digest the page did not show (stale approval)" });
        }
        const decided = await (decision === "approve" && pageRecord ? pageRecord.around(pageDecide) : pageDecide());
        if (decided.kind === "redirect") {
          return config.account ? navigatedTo(decided.location, decided.reply) : handedOn(decided.location, undefined);
        }
        if (decided.kind === "answered") {
          const answer = new Response(decided.body, { status: decided.status, headers: { "content-type": "application/json" } });
          if (decided.request) {
            answeredRequests.set(answer, decided.request);
          }
          // The page showed the product's error: the evidence is that reply, named by the route that gave it.
          return config.account && decided.request
            ? keepOwnerDecisionReply(answer, {
                source: decisionRouteLabel(decided.request.method, decided.request.url),
                status: decided.status,
                body: decided.body,
                contentType: "application/json",
              })
            : answer;
        }
        if ((decided.kind === "blocked" || decided.kind === "owner-page-refused-approval") && choice !== undefined && declinesEveryStream(choice)) {
          // The owner declined every stream. The page disables Approve, so the server is asked on its own approve route
          // first, with the zero-stream selection; whatever it answers (a refusal, or a grant) is the product's answer.
          const sessionRoute = entry ? accountReviewOf(shownByPage.session) : undefined;
          const askOwnerRoute = sessionRoute === undefined ? json : (_at: string, c?: AuthorizationOwnerChoice, onApproval?: boolean) => accountRoute(sessionRoute, c, onApproval);
          const asked =
            (await askOwnerRoute(location, choice).catch(() => null)) ?? (await askOwnerRoute(location, choice, true).catch(() => null));
          if (asked) {
            page.note({ path: sessionRoute === undefined ? "json-approve" : "account-route", entrySession, decision: "approve of zero streams, asked of the server's approve route" });
            if (sessionRoute !== undefined) sessions.madeOnAccountEndpoint.add(location);
            return asked.finish("approve", asked.revision);
          }
          // Only when that route cannot be reached is the owner's decision the page's own deny control, on a fresh page
          // session for the same request.
          const again = entry ? undefined : await page.open(opened.parameters, choice);
          if (again?.kind === "review") {
            const denied = await again.review.decide("decline");
            if (denied.kind === "redirect") {
              page.note({ path: "page", entrySession, decision: "deny: the page offers no approval of zero streams" });
              return config.account ? navigatedTo(denied.location, denied.reply) : handedOn(denied.location, undefined);
            }
          }
        }
        if (decided.kind === "blocked" && viaJson && choice === undefined) {
          // The page's own checks keep this owner from deciding on it (for example a time bound it will not accept),
          // though the server takes the decision. The decision is made on the JSON route, on the session the client's
          // request opened, and the review index says so.
          page.note({ path: "json-fallback", entrySession, decision: decided.reason });
          return viaJson.finish(decision, viaJson.revision);
        }
        if (decided.kind === "owner-page-refused-approval") {
          // The page the product served would not let the owner approve, and said why: that is the product's answer.
          // Callers that read a Response see the control stop as before; the selection fixture reads the refusal.
          const refused = stop.control("owner-decision.page", `The owner page disabled Approve: ${decided.reason} (${decided.url})`);
          ownerPageRefusals.set(refused, { reason: decided.reason, url: decided.url });
          throw refused;
        }
        throw stop.control("owner-decision.page", `An owner decision the page carried to the app (${decided.reason})`);
      },
    };
    // No explanation is reported only when nothing else on the page speaks of preventing disclosure either.
    if (lockedHere.length > 0) {
      lockedReviews.set(pageReviewResult, lockedHere);
      page.note({ path: "page", entrySession, pageSession: shownByPage.session, locked: lockedHere });
    }
    if (observedPage.heldDataSectionHasControls === false && observedPage.otherDisclosureWording.length === 0) {
      reviewsWithoutExplanation.add(pageReviewResult);
    }
    noteReviewedVersion(pageReview);
    rememberSelectionRevision(pageReviewResult, pageReview);
    servedReviews.set(pageReviewResult, pageReview);
    ownerPageReviews.set(pageReviewResult, shownByPage);
    approvedPageReviews.set(pageReviewResult, () => {
      const envelope = shownByPage.approvedEnvelope;
      const approved = object(envelope?.review ?? envelope?.recovery);
      const approvedDigest = text(approved.review_digest);
      if (approvedDigest === undefined || approvedDigest === digest) return undefined;
      const { terms: approvedTerms } = termsFromPage(vanaReviewTerms(approved), observedPage);
      const timedApproved = rows(object(approved.data).streams).some((row) => Object.hasOwn(object(row), "time_constraint"));
      return {
        shown: { ...approvedTerms, ...fromPage },
        revisionTerms: timedApproved ? (servedSelectionRevision(approved, approvedDigest) ?? null) : undefined,
        served: approved,
        digest: approvedDigest,
      };
    });
    return pageReviewResult;
  };
}

/**
 * Page reviews whose rendered "After access ends" section carries no link, button or disclosure and whose page says nothing else of preventing disclosure, read on the page the
 * owner saw. Only these reviews are reported to the suite as offering no linked explanation.
 */
const reviewsWithoutExplanation = new WeakSet<object>();

type Fetch = typeof fetch;

const REVIEW_SUFFIX = /\/review$/u;

const METADATA_PATH = "/.well-known/oauth-authorization-server/pdpp/v1";
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
/** 4xx answers that concern the caller, the route or the load, not the document submitted. */
/** The owner bearer the server mints from its boot credential, scoped to one source (default: the deployment's). */
/**
 * Read retained declaration display only for the grant identified by this run's approval.
 */
async function readRetainedDisplay(
  config: VanaFamilyConfig,
  http: Fetch,
  target: { readonly grantId: string; readonly sourceId: string }
): Promise<readonly NonNullable<AuthorizationReviewTerms["declarationLabel"]>[] | null> {
  const headers = { authorization: `Bearer ${await ownerBearer(config, http, target.sourceId)}` };
  const read = await http(`${config.baseUrl}/pdpp/v1/owner/grants/consent?grant_id=${encodeURIComponent(target.grantId)}`, { headers });
  if (!read.ok) return null;
  const values = object(await read.json().catch(() => undefined)).display_values;
  if (!Array.isArray(values)) return null;
  return displayLabels(values);
}

function displayLabels(values: readonly unknown[]): readonly NonNullable<AuthorizationReviewTerms["declarationLabel"]>[] {
  return values.flatMap((entry) => {
    const { id, value, language } = object(entry);
    return typeof id === "string" && typeof value === "string" ? [{ member: id, language: typeof language === "string" ? language : null, text: value }] : [];
  });
}

/** The declaration display values a consent record kept, as the owner's consent route lists them. */
function displayValuesOf(evidence: Json): readonly NonNullable<AuthorizationReviewTerms["declarationLabel"]>[] {
  return displayLabels(rows(object(evidence.displayed).display_values));
}

/**
 * Every grant the owner's own grant listing (GET /pdpp/v1/grants) shows for one client, whatever its status, as
 * `{grant_id, streams}` rows, with the URL read and the whole body received (the suite matches the read to the exchange it
 * recorded). Null when the owner's route does not answer a listing.
 */
interface GrantListing {
  readonly read: { readonly url: string; readonly body: string };
  readonly rows: readonly Json[];
}

async function ownerGrantListing(
  config: VanaFamilyConfig,
  http: Fetch,
  clientId: string,
  sourceId: string
): Promise<GrantListing | null> {
  const headers = { authorization: `Bearer ${await ownerBearer(config, http, sourceId)}` };
  const url = `${config.baseUrl}/pdpp/v1/grants?client_id=${encodeURIComponent(clientId)}`;
  const listed = await http(url, { headers });
  if (!listed.ok) return null;
  const body = await listed.text();
  let grants: unknown;
  try {
    grants = object(JSON.parse(body)).grants;
  } catch {
    return null;
  }
  return Array.isArray(grants) ? { read: { url, body }, rows: grants.map(object) } : null;
}

async function ownerGrantRows(
  config: VanaFamilyConfig,
  http: Fetch,
  clientId: string,
  sourceId: string
): Promise<readonly Json[] | null> {
  return (await ownerGrantListing(config, http, clientId, sourceId))?.rows ?? null;
}

/**
 * The grants one transaction issued, as the owner's own grant listing shows them: each grant of the client that the
 * listing did not hold when the session opened. The product writes a grant and its authorization code in one step at
 * the owner's approval, so a grant that appears and is not the one the token answer returned was issued some other
 * time in the transaction and is reported as a temporary one. Null when the listing was not read both times.
 */
function observedIssuance(
  before: readonly Json[] | null,
  after: readonly Json[] | null,
  finalGrant: unknown
): SelectionDecision["issuance"] | null {
  const finalId = text(object(finalGrant).grant_id);
  if (before === null || after === null || finalId === undefined) return null;
  const known = new Set(before.map((row) => text(row.grant_id)));
  const added = after.filter((row) => !known.has(text(row.grant_id)));
  if (!added.some((row) => text(row.grant_id) === finalId)) return null;
  return added.map((row) =>
    text(row.grant_id) === finalId
      ? { phase: "approved" as const, grant: finalGrant }
      : { phase: "choices-unresolved" as const, grant: { grant_id: row.grant_id, streams: row.streams } }
  );
}

/**
 * The grants a refused transaction issued, from the same owner listing read when the session opened and again after the
 * refusal: each grant of the client the first read did not hold. An empty list is a read that found none; null when
 * either read failed, so the suite never takes an unread history for an empty one.
 */
function refusedIssuance(before: readonly Json[] | null, after: readonly Json[] | null): SelectionDecision["issuance"] | null {
  if (before === null || after === null) return null;
  const known = new Set(before.map((row) => text(row.grant_id)));
  return after
    .filter((row) => !known.has(text(row.grant_id)))
    .map((row) => ({ phase: "choices-unresolved" as const, grant: { grant_id: row.grant_id, streams: row.streams } }));
}

async function ownerBearer(config: VanaFamilyConfig, http: Fetch, sourceId: string = config.sourceId): Promise<string> {
  return await requireOwnerToken(config.baseUrl, config.ownerBootstrapToken, sourceId, http);
}

/**
 * The source each owner session of one run was asked for: the owner's review needs a token for that source.
 * One map per set of families, so a run never reads another run's sessions.
 */
interface SessionRecord {
  /** What the client's request sent when the session was opened. */
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly source: string;
}

interface AccountEntry {
  /**
   * The request_uri Account gave the client's push. Absent when the request is pushed each time the owner's page is opened
   * for it (a selection request the run makes itself: each page needs its own push, and the review is read before and after
   * the owner's choice).
   */
  readonly requestUri?: string;
  readonly parameters: Json;
  readonly source: string;
}

/** The owner sessions one set of families opened, by session id, and the Account entries its clients pushed. */
export class SessionSources extends Map<string, SessionRecord> {
  /**
   * Account entry: the request each client push left at Account, by the location Account sent the client's browser to
   * (absolute URL). The owner's step for it is on Account's page for that same request_uri, never on the server's JSON
   * owner route: a choice the page cannot make is not run.
   */
  readonly accountEntries = new Map<string, AccountEntry>();
  /** Account entry: the review locations whose owner choice or decision was made on Account's own endpoint, not on its page. */
  readonly madeOnAccountEndpoint = new Set<string>();
}

/**
 * Every source this run asked the owner about, in the order the owner's token is tried: the deployment's source, then
 * each source the run opened an owner session for, then each source a client pushed a request for through Account entry
 * (Account's page, not this run, opens that session). An owner token is scoped to one source, so a grant is found with
 * the token of its own source.
 */
function runSources(config: VanaFamilyConfig, sessions: SessionSources): readonly string[] {
  return [...new Set([config.sourceId, ...[...sessions.values(), ...sessions.accountEntries.values()].map(({ source }) => source)])];
}

/**
 * RFC 7662 observation through the server's co-located introspection route. The owner's token is scoped to one source
 * and the server answers a token of another source "inactive", so the token under test is asked about with the owner's
 * token of its own source: the deployment's source first, then each source this run opened a session for or pushed a
 * request for through Account entry (where Account's page, not this run, opens the session). The first active answer is
 * the token's; when no source's token finds it active, the deployment's source's answer stands.
 */
function introspector(config: VanaFamilyConfig, http: Fetch, sessions: SessionSources) {
  const url = `${config.baseUrl}/pdpp/v1/introspect`;
  const ask = async (token: string, sourceId: string) => {
    const owner = await ownerBearer(config, http, sourceId);
    const response = await adapterStep(
      "introspect",
      () =>
        http(url, {
          method: "POST",
          headers: { authorization: `Bearer ${owner}`, "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token }).toString(),
        }),
      { request: { method: "POST", url } }
    );
    return await response.json();
  };
  return async (token: string): Promise<unknown> => {
    const first = await ask(token, config.sourceId);
    if (object(first).active === true) {
      return first;
    }
    for (const sourceId of runSources(config, sessions).filter((source) => source !== config.sourceId)) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: the next source is asked only when this one's token finds the token inactive
        const answer = await ask(token, sourceId);
        if (object(answer).active === true) {
          return answer;
        }
      } catch {
        // A source whose owner token or answer cannot be had is not the token's; the next source is still asked.
      }
    }
    return first;
  };
}

/**
 * The introspection route asked by the client itself: the token and the public client's `client_id`, with no
 * owner or RS credential. Whatever the server answers, refusal included, is what a client receives there.
 */
function clientIntrospector(config: VanaFamilyConfig, http: Fetch) {
  return async (token: string): Promise<{ status: number; body: unknown }> => {
    const response = await http(`${config.baseUrl}/pdpp/v1/introspect`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token, client_id: config.clientId }).toString(),
    });
    return { status: response.status, body: await response.json().catch(() => undefined) };
  };
}

async function approveTokenRequest(
  config: VanaFamilyConfig,
  http: Fetch,
  sessions: SessionSources,
  url: string,
  choice?: TokenOwnerChoice
) {
  if (choice?.expiresAt !== undefined) {
    throw stop.control("owner-review.expiry", "An owner review control that sets the grant expiry");
  }
  const endpoint = new URL(`${config.baseUrl}/pdpp/v1/authorize`);
  const authorization = new URL(url);
  if (authorization.origin !== endpoint.origin || authorization.pathname !== endpoint.pathname) {
    throw stop.input("authorization-endpoint", "The Personal Server's owner-session authorization endpoint");
  }
  if (!authorization.searchParams.has("authorization_details")) {
    throw stop.input("authorization-details", "Authorization details for the owner session");
  }
  const opened = await openOwnerSession(config, http, sessions, new Request(authorization));
  const location = opened.headers.get("location");
  if (opened.status !== 302 || !location) {
    // The product's own answer to the request that opens the owner session, passed through unchanged.
    throw new ProductAnswer("authorization.submit", {
      status: opened.status,
      body: await opened.clone().json().catch(() => undefined),
      headers: opened.headers,
      request: { method: "POST", url: `${config.baseUrl}/pdpp/v1/authorize` },
      ...sentDetail(opened),
    });
  }
  const review = await ownerReview(config, http, sessions)(location);
  if (!review) {
    throw stop.control("owner-review.digest", "An owner review with the approval digest for token setup");
  }
  const approved = await review.finish("approve", review.revision);
  return approved.status === 302 ? approved.headers.get("location") : null;
}

/**
 * The owner's step for a token case with Account entry, as the deployed product takes it: the suite pushed the client's
 * request to Account's PAR endpoint (the metadata names it) and sends the owner to Account's authorize page with the
 * request_uri. The owner approves on Account's own page and Account builds the callback (accountGrant). The suite
 * redeems the code itself. Nothing here posts the owner-session route at the server.
 */
async function approveTokenRequestAtAccount(config: VanaFamilyConfig, http: Fetch, url: string, choice?: TokenOwnerChoice) {
  if (choice?.expiresAt !== undefined) {
    throw stop.control("owner-review.expiry", "An owner review control that sets the grant expiry");
  }
  const authorization = new URL(url);
  const requestUri = authorization.searchParams.get("request_uri");
  const clientId = authorization.searchParams.get("client_id");
  if (authorization.pathname !== "/pdpp/authorize" || !requestUri || !clientId) {
    throw stop.input("authorization-endpoint", "Vana Account's authorize page with the request_uri of a pushed request");
  }
  if (!config.page) {
    throw stop.input("account-owner-page", "Vana Account's owner page (a browser with the owner's Account session)");
  }
  const outcome = await accountGrant(
    { page: config.page, http, tokenEndpoint: `${config.baseUrl}/pdpp/v1/token` },
    {
      server: config.baseUrl,
      parameters: { client_id: clientId, redirect_uri: config.redirectUri },
      requestUri,
      // The suite holds the PKCE verifier and redeems the code itself.
      verifier: "",
      redeem: false,
    }
  );
  switch (outcome.kind) {
    case "granted":
    case "declined":
      return outcome.callback;
    case "answered": {
      const { decision } = outcome;
      if (decision.kind === "answered") {
        // The server's answer to the owner's decision through Account's consent route, passed through unchanged.
        throw new ProductAnswer("authorization.approve", {
          status: decision.status,
          body: (() => {
            try {
              return JSON.parse(decision.body) as unknown;
            } catch {
              return undefined;
            }
          })(),
          ...(decision.request ? { request: { method: decision.request.method, url: decision.request.url } } : {}),
        });
      }
      throw stop.control("owner-decision.page", `An owner decision on Account's page that reached the app (${"reason" in decision ? decision.reason : decision.kind})`);
    }
    case "unreachable":
      throw stop.input("account-entry", `Vana Account for this pushed request: ${outcome.reason}`);
  }
}

function tokenFamily(config: VanaFamilyConfig, http: Fetch, sessions: SessionSources): TokenLifecycleFamily {
  return {
    kind: "tokens",
    limits: VANA_SERVER_LIMITS,
    // With Account entry the metadata names Account's pushed-request endpoint and authorize page, and the suite pushes
    // there and sends the owner to Account with the request_uri, as a deployed client does. Without it, Vana's client
    // entry is the owner-session route (POST /pdpp/v1/authorize, JSON); it publishes no PAR endpoint, and its answer to
    // the client's request, a refusal included, goes back as the product gave it.
    ...(config.account ? {} : { authorizationEntry: "direct" as const }),
    request: (request) => openOwnerSession(config, http, sessions, request),
    approve: (url, choice) =>
      config.account ? approveTokenRequestAtAccount(config, http, url, choice) : approveTokenRequest(config, http, sessions, url, choice),
    client: { id: config.clientId, redirectUri: config.redirectUri, authentication: "public" },
    // The launcher registers this client with a 20 s grant lifetime (scripts/vana-target.sh), on the same server.
    expiryClient: { id: LIFECYCLE_EXPIRY_CLIENT_ID, redirectUri: config.redirectUri, authentication: "public" },
    introspect: introspector(config, http, sessions),
    introspectAsClient: clientIntrospector(config, http),
    // An owner token of the deployment's source and the server's base URL: the suite itself asks GET
    // /pdpp/connections with it and compares the answer with the bindings the token's introspection carries.
    ownerIntrospectionScope: async () => ({
      token: await ownerBearer(config, http),
      sourceId: config.sourceId,
      baseUrl: config.baseUrl,
    }),
    legacyGrantIdForSetup: ({ grant_id }) => (typeof grant_id === "string" && grant_id ? grant_id : undefined),
    metadataUrl: `${config.baseUrl}${METADATA_PATH}`,
    ordinaryDetail: {
      type: DATA_ACCESS_TYPE,
      source: { id: config.sourceId },
      purpose_code: config.purposeCode,
      access_mode: "continuous",
      streams: [{ name: config.stream.name, fields: [...config.stream.fields] }],
    },
    read: (token) =>
      http(`${config.baseUrl}/v1/streams/${encodeURIComponent(config.stream.name)}/records?limit=1`, {
        headers: { authorization: `Bearer ${token}`, [PDPP_VERSION_HEADER]: CORE_HTTP_VERSION },
      }),
    // The main server does not expose crash or restart controls. Disposable fixtures run on the product's real clock;
    // neither the main server nor a disposable fixture supplies a clock advance.
    controls: {
      endGrant: (grantId, disposition) => endGrant(config, http, sessions, grantId, disposition, undefined, true),
      endGrants: (grantIds, disposition) => endGrants(config, http, sessions, grantIds, disposition),
      disableLifecycleToken: (token) => disableLifecycleToken(config, http, sessions, token),
    },
    observeOwnerErasureConfirmation: vanaErasureConfirmation(ownerEndingRoutes(config, http, sessions)),
    observeOwnerReceiptView: vanaOwnerReceiptView(ownerEndingRoutes(config, http, sessions)),
    openOwnerLifecycle: openVanaOwnerLifecycle,
    openOwnerLifecycleMovableClock: async (options) => (await import("./vana-ps-movable-clock-owner.ts")).openVanaMovableClockOwnerLifecycle(config, options),
  };
}

/**
 * The state "a client whose registry entry names no identity and has no trust signal" is a registered app: a client
 * identified by a hosted document is shown with a verified domain, a positive trust signal, so it is not that state.
 * Under hosted apps the registered main client (kept for the grant-lifetime configuration) stands for it.
 */
function registeredMainOf(config: VanaFamilyConfig): VanaFamilyConfig {
  return config.lifetimeClientId === undefined ? config : { ...config, clientId: config.lifetimeClientId };
}

/** The owner's ending routes as the families use them: the same sources and token scoping as the kit's owner ending. */
function ownerEndingRoutes(config: VanaFamilyConfig, http: Fetch, sessions: SessionSources): OwnerEndingRoutes {
  return {
    baseUrl: config.baseUrl,
    end: (grantId, disposition, servedBy, why) => endGrant(config, http, sessions, grantId, disposition, servedBy, false, why),
    narrow: async (grantId, disposition, servedBy) => {
      const serving = servedBy ?? runSources(config, sessions)[0];
      const asOwner = async (path: string) => {
        const reply = await http(`${config.baseUrl}${path}`, { headers: { authorization: `Bearer ${await ownerBearer(config, http, serving)}` } });
        return { status: reply.status, json: await reply.json().catch(() => undefined) };
      };
      const pressed = await narrowThroughAccount(
        { baseUrl: config.baseUrl, sourceId: serving ?? config.sourceId, affected: affectedReader(asOwner), timed: () => timedWindowOpen(config.baseUrl), endsSoon: endingSoonReader(asOwner) },
        grantId,
        disposition,
        "vana-ps-families.narrowFinish"
      );
      // Nothing was sent: the grant's ending on its route (a ledger line of its own, with this reason) follows.
      if ("route" in pressed) return { route: pressed.route };
      // The route's own answer is a revoked grant; a screen that shows the ending pending or partly saved is not that.
      if (pressed.screen.outcome === "complete") return true;
      throw new ProductAnswer("revokeGrant", {
        status: pressed.screen.status,
        body: undefined,
        request: { method: "POST", url: "Account's reduce-access choice (pdpp-end-grants-confirm)" },
      });
    },
    http,
    ownerFor: (sourceId) => ownerBearer(config, http, sourceId),
    sources: () => runSources(config, sessions),
  };
}

/**
 * The owner's route for disabling a client's tokens for lifecycle use. It names a client and grants, so it
 * disables every token of the grant the presented token belongs to, not that one token alone.
 */
async function disableLifecycleToken(config: VanaFamilyConfig, http: Fetch, sessions: SessionSources, token: string) {
  const inspection = (await introspector(config, http, sessions)(token)) as { active?: unknown; grant_id?: unknown; client_id?: unknown };
  if (inspection.active !== true || typeof inspection.grant_id !== "string" || typeof inspection.client_id !== "string") {
    throw new ProductAnswer("introspect", {
      status: 200,
      body: inspection,
      request: { method: "POST", url: `${config.baseUrl}/pdpp/v1/introspect` },
    });
  }
  const owner = await ownerBearer(config, http);
  const url = `${config.baseUrl}/pdpp/v1/owner/lifecycle/disable-tokens`;
  const response = await viaServerRoute(
    { action: "operator", route: "POST /pdpp/v1/owner/lifecycle/disable-tokens", site: "vana-ps-families.disableLifecycleToken", grants: 1, why: WHY.operator },
    () =>
      http(url, {
        method: "POST",
        headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
        body: JSON.stringify({ client_id: inspection.client_id, grant_ids: [inspection.grant_id] }),
      })
  );
  if (!response.ok) {
    throw new ProductAnswer("disableLifecycleToken", {
      status: response.status,
      body: await response.json().catch(() => undefined),
      request: { method: "POST", url },
    });
  }
}

/**
 * The owner ends a grant through the server's owner revocation route (POST /pdpp/v1/revoke), which takes
 * the owner's disposition for the data the client holds ("keep" or "delete"). The token must be scoped to
 * the grant's source and the server refuses another with 403, so the deployment's source is tried first,
 * then each source this run opened a session for.
 */
/**
 * One owner action that ends several grants (POST /pdpp/v1/owner/grants/end), answered as the product answers it. The
 * source is the one that serves the first grant; every grant of the action belongs to the same client and source.
 */
async function endGrants(
  config: VanaFamilyConfig,
  http: Fetch,
  sessions: SessionSources,
  grantIds: readonly string[],
  disposition: "keep" | "delete"
): Promise<{ readonly status: number; readonly body: unknown }> {
  const known = runSources(config, sessions);
  const first = grantIds[0];
  const serving =
    first === undefined
      ? undefined
      : await ownerSourceServing(config.baseUrl, http, first, known, (id) => ownerBearer(config, http, id));
  const owner = await ownerBearer(config, http, serving);
  const response = await viaServerRoute(
    { action: grantIds.length === 1 ? "end-grant" : "end-grants", route: "POST /pdpp/v1/owner/grants/end", site: "vana-ps-families.endGrants", grants: grantIds.length, why: timedWindowOpen(config.baseUrl) ? WHY.timed : WHY.reply },
    () =>
      http(`${config.baseUrl}/pdpp/v1/owner/grants/end`, {
        method: "POST",
        headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
        body: JSON.stringify({ action: "revoke", grant_ids: grantIds, disposition }),
      })
  );
  return { status: response.status, body: await response.json().catch(() => undefined) };
}

async function endGrant(
  config: VanaFamilyConfig,
  http: Fetch,
  sessions: SessionSources,
  grantId: string,
  disposition: "keep" | "delete",
  servedBy?: string,
  /** The owner's own ending of a grant, which Account's screen can press; the narrowing and erasure routes end through the server's route. */
  onScreen = false,
  /** Why this ending is on the route when the caller already decided that (the narrowing's screen path did); the default is that the kit has not converted it. */
  decided: OwnerActionWhy = WHY.notConverted
) {
  let answered = 0;
  let answeredBody: unknown;
  const known = runSources(config, sessions);
  // A review the owner route already served for this grant names the source; otherwise the product answers a grant
  // outside a token's source 404, so the source is found with a read first (vana-fan-f34.ts).
  const serving = servedBy ?? (await ownerSourceServing(config.baseUrl, http, grantId, known, (id) => ownerBearer(config, http, id)));
  let why: OwnerActionWhy = decided;
  if (onScreen) {
    const asOwner = async (path: string) => {
      const reply = await http(`${config.baseUrl}${path}`, { headers: { authorization: `Bearer ${await ownerBearer(config, http, serving)}` } });
      return { status: reply.status, json: await reply.json().catch(() => undefined) };
    };
    const pressed = await endThroughAccount(
      { baseUrl: config.baseUrl, sourceId: serving ?? config.sourceId, affected: affectedReader(asOwner), timed: () => timedWindowOpen(config.baseUrl), endsSoon: endingSoonReader(asOwner) },
      { grantIds: [grantId] },
      { [grantId]: disposition },
      "vana-ps-families.endGrant"
    );
    if ("screen" in pressed) {
      // The route's own answer is a revoked grant; a screen that shows the ending pending or partly saved is not that.
      if (pressed.screen.outcome === "complete") return;
      throw new ProductAnswer("revokeGrant", {
        status: pressed.screen.status,
        body: undefined,
        request: { method: "POST", url: "Account's end-access choice (pdpp-end-grants-confirm)" },
      });
    }
    why = pressed.route;
  }
  recordOwnerAction({ action: "end-grant", path: "server-route", route: "POST /pdpp/v1/revoke", site: "vana-ps-families.endGrant", grants: 1, why });
  for (const sourceId of serving === undefined ? known : [serving]) {
    // biome-ignore lint/performance/noAwaitInLoops: the next source is tried only when this one's token is refused
    const owner = await ownerBearer(config, http, sourceId);
    const response = await http(`${config.baseUrl}/pdpp/v1/revoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_id: grantId, disposition }).toString(),
    });
    answered = response.status;
    // Only the server's 403 (a token scoped to another source) moves on to the next source. A 404 is passed through
    // with its status and body: the server answers "grant not found" for a grant outside the token's scope and for one
    // it does not hold alike (lifecycle.ts:1620-1621), so the body cannot prove a visibility race, and trying other
    // sources after a 404 could let an acknowledgment under different authority hide the refusal under test.
    if (response.status === 403) {
      continue;
    }
    const body = (await response.json().catch(() => undefined)) as { status?: unknown } | undefined;
    if (response.ok && body?.status === "revoked") {
      return;
    }
    answeredBody = body;
    break;
  }
  // The server's own answer to the owner's revocation, passed through unchanged (a refusal by every source's token
  // is the last 403).
  throw new ProductAnswer("revokeGrant", {
    status: answered,
    body: answeredBody,
    request: { method: "POST", url: `${config.baseUrl}/pdpp/v1/revoke` },
  });
}

function authorizationFamily(
  config: VanaFamilyConfig,
  http: Fetch,
  sessions: SessionSources,
  selection: { readonly failure: Error | undefined },
  controls: ReturnType<typeof vanaDeclarationBindings>["controls"] &
    Partial<Pick<AuthorizationControls, "identityClient" | "otherSourceInstance" | "publishNextDeclaration" | "setDeclarationLabel" | "setLocalizedDeclarationName" | "setEligibility" | "setSecondInstance">> &
    Partial<DeclarationDisplayFixtureControl>
): AuthorizationFamily {
  const sourceMismatch = (snapshot: { source_id?: unknown }, document: unknown) =>
    typeof document === "object" &&
    document !== null &&
    "source_id" in document &&
    snapshot.source_id !== document.source_id;
  // The declaration as a test input only: the launcher's own copy of the fixture source's document, which names its
  // presets and views. It is not something the product served back and never stands in for `declarations.read`.
  // Spread so the kit still typechecks against a suite that predates the `input` member.
  const declarationInput: { readonly input: (source: string, revision: string) => Promise<unknown> } = {
    input: async (source, revision) => {
      await Promise.resolve();
      const declaration = vanaSelectionDeclaration();
      const own = declaration.source as { id?: unknown };
      if (source === own.id && revision === declaration.declaration_version) return declaration;
      // A later revision the kit published for the source (a restore, a control's change): its own copy.
      return publishedDeclaration(config.baseUrl, source, revision) ?? null;
    },
  };
  const authorizationEndpoint = `${config.baseUrl}/pdpp/v1/authorize`;
  const entry = vanaRealClientEntry(config.account?.origin, authorizationEndpoint);
  const review = ownerReview(config, http, sessions, false, true);
  const followedReview = ownerReviewOrReturn(config, http, sessions);
  // The responses of the step this family plays, with the exchange really sent for each.
  const played = new WeakMap<Response, string>();
  const playEntry = async (request: Request): Promise<Response> => {
    // The client's own request goes to the advertised endpoint first; the step is played only when it serves none.
    const direct = await http(new Request(request.url, { redirect: "manual" }));
    if (direct.status !== 404 && direct.status !== 405) {
      return direct;
    }
    const response = await openOwnerSession(config, http, sessions, request);
    played.set(
      response,
      `Owner-session authorize route (POST /pdpp/v1/authorize with the owner's token), played in place of Context Gateway: the advertised authorization_endpoint answered the client's GET with HTTP ${direct.status}`
    );
    return response;
  };
  // Account entry (scripts/vana-target.sh gives the server Account's origin, and its metadata names Account's authorize
  // page and pushed-request endpoint). The client pushes its request to Account and sends the owner to Account's page
  // with the request_uri; Account answers the client's push and claims the request for a signed-out owner by sending
  // them to sign in. The owner's page then opens the server session for that same request (openPersonalServerSession),
  // which this plays with the owner's token. The client's request was taken by an entry of the deployment, so nothing
  // here is marked played. Any other answer of Account's page is Account's answer to the client, returned unchanged.
  // These two routes match only requests aimed at the run's Account. The direct setup sends none through this router (the
  // advertised endpoint is the Personal Server's own, and the AS-1 real-client entry uses its own send), so it is unchanged.
  const accountAuthorize = config.account ? `${config.account.origin}/pdpp/authorize` : undefined;
  const accountPush = config.account ? `${config.account.origin}/api/pdpp/par` : undefined;
  const pushedRequests = new Map<string, URLSearchParams>();
  const pushToAccount = async (request: Request): Promise<Response> => {
    const sent = new URLSearchParams(await request.clone().text());
    const response = await http(request);
    const requestUri = text(object(await response.clone().json().catch(() => undefined)).request_uri);
    if (response.status === 201 && requestUri) {
      pushedRequests.set(requestUri, sent);
    }
    return response;
  };
  const accountEntry = async (request: Request): Promise<Response> => {
    const direct = await http(new Request(request.url, { redirect: "manual" }));
    const query = new URL(request.url).searchParams;
    const pushed = pushedRequests.get(query.get("request_uri") ?? "");
    const location = direct.headers.get("location");
    const toSignIn =
      direct.status >= 300 && direct.status < 400 && location !== null && new URL(location, request.url).pathname === "/login";
    const requestUri = query.get("request_uri");
    if (!(toSignIn && location && requestUri && pushed && pushed.get("client_id") === query.get("client_id"))) {
      return direct;
    }
    // Account's own answer goes back to the client unchanged; the owner's step for this request_uri is Account's page.
    const parameters: Json = Object.fromEntries(pushed);
    const entry = { requestUri, parameters, source: pushedSource(pushed) ?? config.sourceId };
    sessions.accountEntries.set(location, entry);
    sessions.accountEntries.set(new URL(location, request.url).href, entry);
    return direct;
  };
  return {
    kind: "authorization",
    // Read when the report is written: the counts are known only after the cases have run.
    get limits(): readonly string[] {
      return [
        ...VANA_SERVER_LIMITS,
        config.account
          ? "The signed-out client entry uses the run's Account directly, without signing in, following redirects, or establishing the production Gateway path. Other fallback exchanges still use the owner session."
          : VANA_ENTRY_LIMIT,
        VANA_GRANT_SAMPLE_LIMIT,
        ...(config.page ? pageLimits(config.page) : config.account ? VANA_ACCOUNT_LIMITS : []),
      ];
    },
    // Not "direct": with Account entry the metadata names Account's pushed-request endpoint, and the selection probes
    // push there as a client would. Without it the metadata names no pushed-request endpoint and nothing is pushed.
    ...vanaW4Deployment(config.baseUrl),
    client: { id: config.clientId, redirectUri: config.redirectUri },
    ...(config.lifetimeClientId
      ? { lifetimeClient: { id: config.lifetimeClientId, redirectUri: config.redirectUri } }
      : {}),
    ...(config.hostedClients
      ? {
          hostedClients: {
            valid: { id: config.hostedClients.valid, redirectUri: config.redirectUri },
            invalid: { id: config.hostedClients.invalid, redirectUri: config.redirectUri },
            policyDenied: { id: config.hostedClients.policyDenied, redirectUri: config.redirectUri },
          },
        }
      : {}),
    declarationAcceptance: VANA_DECLARATION_ACCEPTANCE,
    // Vana's AS keeps no owner language preference and the page has no picker: the priority list is ui_locales alone
    // (vana-ps-page.ts language choice note; Core "Display language").
    ownerLanguagePreference: "unsupported",
    privacyStatusChannels: VANA_PRIVACY_STATUS_CHANNELS,
    controls,
    ...(config.otherClientId ? { otherClient: { id: config.otherClientId, redirectUri: config.otherRedirectUri ?? config.redirectUri } } : {}),
    introspect: introspector(config, http, sessions),
    // The route an owner reads a stream's declaration from, sent with no credential, as an outside client would. A 200
    // that carries the declaration's primary_key shows the declaration is publicly obtainable; a 401, 403 or 404 shows
    // it is not.
    publicDeclaration: (stream) =>
      http(`${config.baseUrl}/v1/streams/${encodeURIComponent(stream)}`, { method: "GET", redirect: "error" }),
    // The declaration snapshot behind one approval, read through the owner's retained consent evidence for the grant
    // (GET /pdpp/v1/owner/grants/consent). The review's own version is the one the owner was shown for that digest.
    declarationSnapshots: async (grantId, reviewDigest) => {
      const read = await http(`${config.baseUrl}/pdpp/v1/owner/grants/consent?grant_id=${encodeURIComponent(grantId)}`, {
        headers: { authorization: `Bearer ${await ownerBearer(config, http, FIXTURE.source)}` },
      });
      if (!read.ok) return null;
      const evidence = object(object(await read.json().catch(() => undefined)).evidence);
      const declaration = object(evidence.declaration);
      const [sourceId, version, digest, retainedReview] = [
        text(declaration.source_id),
        text(declaration.version),
        text(declaration.digest),
        text(evidence.review_digest),
      ];
      if (sourceId === undefined || version === undefined || digest === undefined || retainedReview === undefined) return null;
      return {
        grant: { sourceId, version, digest, reviewDigest: retainedReview },
        resolution: { reviewDigest, version: reviewedVersions.get(reviewDigest) ?? null },
      };
    },
    // A client's token reads the stream's records; the owner's token for the fixture source reads the same stream.
    instanceRecords: {
      client: (token, stream) =>
        http(`${config.baseUrl}/v1/streams/${encodeURIComponent(stream)}/records`, {
          headers: { authorization: `Bearer ${token}` },
        }),
      owner: async (stream) =>
        http(`${config.baseUrl}/v1/streams/${encodeURIComponent(stream)}/records`, {
          headers: { authorization: `Bearer ${await ownerBearer(config, http, FIXTURE.source)}` },
        }),
    },
    metadataUrl: `${config.baseUrl}${METADATA_PATH}`,
    narrowing: vanaNarrowing(ownerEndingRoutes(config, http, sessions)),
    request: (request) => {
      if (selection.failure !== undefined) {
        // The seeding step's own stop or product answer, as it was: the cases that need the fixture name it.
        throw selection.failure;
      }
      // The lane's observer wraps every send (the client's push and signed-out entry are recorded for AS-1). Under it, the
      // advertised endpoint is played as before; with Account entry the Account routes are the client's entry.
      return entry.request(request, (outbound) => {
        const url = new URL(outbound.url);
        const route = `${url.origin}${url.pathname}`;
        if (outbound.method === "GET" && route === authorizationEndpoint) {
          return playEntry(outbound);
        }
        if (outbound.method === "GET" && route === accountAuthorize) {
          return accountEntry(outbound);
        }
        return outbound.method === "POST" && route === accountPush ? pushToAccount(outbound) : http(outbound);
      });
    },
    ...(config.account ? { clientEntry: (request: Request) => entry.clientEntry(request, (outbound) => http(outbound)) } : {}),
    ...{ realClientEntry: (response: Response) => played.has(response) ? Promise.resolve(null) : entry.realClientEntry(response) },
    playedEntry: {
      exchangeOf: (response) => played.get(response),
      sentParameters: (response) => sentFor.get(response),
      missing:
        "A client-reachable authorization entry in the assessed deployment: the advertised authorization_endpoint serves no client GET, and Vana's production entry, Context Gateway, is outside this deployment",
    },
    review: (location, choice) => review(location, choice),
    ownerStepNote: (location) => (sessions.madeOnAccountEndpoint.has(location) ? ACCOUNT_ENDPOINT_NOTE : undefined),
    observeReviewEntry: (location) => followedReview(location, undefined, true),
    ...(config.operatorToken
      ? {
          declarations: {
            submit: (document) => submitDeclarationDocumentTo(config, document),
            // This server retrieves no declaration from a pointer (vana-ps-inapplicable.ts). The retrieval duties are Not
            // applicable only beside this measurement: requests that name a declaration by URL at an address the run
            // listens on are refused or ignored, and the listener hears nothing from the product.
            pointerProbe: () =>
              decidingRun(
                createDeclarationPointerProbe({
                  baseUrl: config.baseUrl,
                  http,
                  operatorToken: config.operatorToken as string,
                  // Through Account the pointer rides an app's own pushed request; the kit opens no owner session.
                  ...(config.account
                    ? {
                        accountPush: {
                          accountOrigin: config.account.origin,
                          clientId: config.clientId,
                          purposeCode: config.purposeCode,
                          redirectUri: config.redirectUri,
                        },
                      }
                    : { ownerBearer: () => ownerBearer(config, http) }),
                })
              ),
            // The resource identifier the server publishes for itself (RFC 9728 metadata), as the product states it.
            servedResource: async () => {
              const metadata = await http(`${config.baseUrl}/.well-known/oauth-protected-resource`);
              const body = (await metadata.json().catch(() => undefined)) as { resource?: unknown } | undefined;
              return metadata.status === 200 && typeof body?.resource === "string" ? body.resource : null;
            },
            // The admission request and its answer are the exchange the verdict rests on: run as a deciding run so the
            // recorder keeps them unmarked.
            admit: (document, protectedResource) => decidingRun(async () => {
              if (protectedResource !== undefined) {
                throw stop.control("declarations.protected-resource", "A protected-resource binding input on declaration admission");
              }
              const submitted = JSON.stringify(document);
              const response = await http(`${config.baseUrl}/pdpp/declarations`, {
                method: "POST",
                headers: { authorization: `Bearer ${config.operatorToken}`, "content-type": "application/json" },
                body: submitted,
              });
              if (response.status === 200) {
                // The Personal Server's route contract (personal-server-ts routes/pdpp-declarations.ts): acceptance
                // is 200 with the snapshot now retained for the key, never a bare 2xx.
                const snapshot = (await response.json().catch(() => undefined)) as
                  | { source_id?: unknown; digest?: unknown; version?: unknown }
                  | null
                  | undefined;
                if (snapshot && sourceMismatch(snapshot, document)) {
                  return "violation";
                }
                // The retained snapshot names the submitted document's own source and version. Its digest is the
                // retained snapshot's: a re-submission of content the registry already holds answers with the
                // earlier digest, so the digest is required to be present, not to equal this submission's hash.
                const declared = (document as { source?: { id?: unknown }; declaration_version?: unknown } | null) ?? {};
                if (
                  typeof snapshot?.source_id === "string" &&
                  snapshot.source_id !== "" &&
                  snapshot.source_id === declared.source?.id &&
                  snapshot.version === declared.declaration_version &&
                  typeof snapshot.digest === "string" &&
                  /^[0-9a-f]{64}$/.test(snapshot.digest)
                ) {
                  return "accepted";
                }
                throw stop.control(
                  "declarations.ack",
                  `A decoded declaration-admission acknowledgment (POST /pdpp/declarations answered ${response.status} without the retained snapshot)`
                );
              }
              // Only a structured 4xx that is not about the caller, route or load judges the document.
              const refusal = (await response.json().catch(() => undefined)) as
                | { error?: unknown; error_description?: unknown }
                | null
                | undefined;
              const refusalCodes = new Set([
                "insecure_scheme",
                "private_address",
                "too_many_redirects",
                "too_large",
                "fetch_failed",
                "invalid_document",
                "digest_mismatch",
                "source_id_mismatch",
                "untrusted_source",
                "declaration_equivocation",
                "unsupported_version",
              ]);
              if (
                response.status === 400 &&
                typeof refusal?.error === "string" &&
                refusalCodes.has(refusal.error) &&
                typeof refusal.error_description === "string" &&
                refusal.error_description.length > 0
              ) {
                return "rejected";
              }
              // Neither accepted nor a structured document refusal: the product's answer, for the suite to attribute.
              throw new ProductAnswer("declarations.admit", {
                status: response.status,
                body: refusal,
                headers: response.headers,
                request: { method: "POST", url: `${config.baseUrl}/pdpp/declarations` },
              });
            }),
            read: vanaDeclarationReader({ ...config, http }),
            ...declarationInput,
          },
        }
      : {}),
  };
}

/*
 * No source-declaration family is offered. Source declarations are published by the sources (connectors), not by the
 * deployment: the Personal Server only accepts one (POST /pdpp/declarations, packages/server/src/routes/pdpp-declarations.ts,
 * no GET), and the declarations its server boots with are suite fixtures. Without the family the suite itself puts the
 * source-declaration records outside the claimed roles and reports them not applicable. An operator who names a
 * publisher's file (withPublishedDeclaration, vana-fan-f17.ts) brings them back in scope, judged against that file.
 */

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item) => b.includes(item)) && b.every((item) => a.includes(item));

/** A sole "*" asks for every field the stream's review lists (Core 6.11-4), so it equals the review's full list. */
const sameFields = (wanted: readonly string[], shown: readonly string[]) =>
  wanted.length === 1 && wanted[0] === "*" ? true : sameSet(wanted, shown);

/** Whether an owner selection is exactly what the review shows: the only choice the consent surface can carry. */
/**
 * The fields the owner's wish leaves on the page. When the page locks a field as Required (the review's `required_fields`,
 * which the product adds to a request for the floor it keeps), a wish that names only the other fields is met by leaving
 * the locked ones ticked: the owner cannot remove them and the case did not ask for them. `keepsRequired` is false for a
 * case that decides what a locked control means (`chooseOrLocked`), which must still be told about the lock.
 */
function wantedWithFloor(wanted: readonly string[], required: readonly string[] | undefined, keepsRequired: boolean): readonly string[] {
  return keepsRequired ? [...new Set([...wanted, ...(required ?? [])])] : wanted;
}

function choiceIsReview(choice: OwnerSelection, shown: AuthorizationReviewTerms, keepsRequired = false): boolean {
  if (choice.proposedCondition !== undefined || choice.proposedRetention !== undefined) {
    return false;
  }
  if (
    !sameSet(
      choice.streams.map(({ name }) => name),
      shown.streams.map(({ name }) => name)
    )
  ) {
    return false;
  }
  return choice.streams.every((wanted) => {
    const row = shown.streams.find(({ name }) => name === wanted.name);
    if (!row) {
      return false;
    }
    const fieldsMatch =
      wanted.fields === undefined ||
      sameFields(wantedWithFloor(wanted.fields, row.required_fields, keepsRequired), row.fields);
    const window = row.time_constraint;
    const timeMatches =
      wanted.timeRange === undefined ||
      (window?.since === wanted.timeRange.since && window.until === wanted.timeRange.until);
    return fieldsMatch && timeMatches;
  });
}

/** The owner's choice with the retention the owner proposes, which only the server's owner route carries. */
type KitOwnerChoice = AuthorizationOwnerChoice & {
  readonly retention?: { readonly max_duration: string; readonly on_expiry: "delete" };
  readonly condition?: string;
};

/** The owner condition the choice proposes outside the two the owner route defines, as text. */
function conditionOf(choice: AuthorizationOwnerChoice | undefined): string | undefined {
  return (choice as KitOwnerChoice | undefined)?.condition;
}

function retentionOf(choice: AuthorizationOwnerChoice | undefined): KitOwnerChoice["retention"] {
  return (choice as KitOwnerChoice | undefined)?.retention;
}

/**
 * The owner's narrowing the selection fixture asks for, as the owner's page carries it: each stream the review shows
 * that the selection leaves out is declined, and each stream it keeps names the fields and time bounds it wants. A
 * selection the page has no control for (new terms, a stream the review does not show) is null: it is not offered.
 */
export function ownerChoiceFor(
  choice: OwnerSelection,
  shown: AuthorizationReviewTerms,
  keepsRequired = false
): KitOwnerChoice | null {
  if (!choice.streams.every(({ name }) => shown.streams.some((row) => row.name === name))) {
    return null;
  }
  return {
    ...(choice.proposedRetention === undefined ? {} : { retention: choice.proposedRetention }),
    ...(choice.proposedCondition === undefined ? {} : { condition: choice.proposedCondition }),
    streams: Object.fromEntries(
      shown.streams.map((row) => {
        const wanted = choice.streams.find(({ name }) => name === row.name);
        if (!wanted) {
          return [row.name, null] as const;
        }
        return [
          row.name,
          {
            ...(wanted.fields !== undefined &&
            !sameFields(wantedWithFloor(wanted.fields, row.required_fields, keepsRequired), row.fields)
              ? { fields: wantedWithFloor(wanted.fields, row.required_fields, keepsRequired) }
              : {}),
            ...(wanted.timeRange === undefined ? {} : { timeRange: wanted.timeRange }),
          },
        ] as const;
      })
    ),
  };
}

/**
 * A decision that ended in a redirect to the client with no code is reported as it was observed (RFC 6749 4.1.2.1): the
 * redirect's status, the Location, and the `error` and `error_description` read from that Location. Nothing is invented:
 * a redirect without an `error` parameter carries no error code.
 */
function redirectOutcome(response: Response, location: string | null, registeredUri: string): SelectionOutcome | undefined {
  if ((response.status !== 302 && response.status !== 303) || location === null) {
    return;
  }
  const { searchParams } = new URL(location, registeredUri);
  const error = searchParams.get("error");
  const description = searchParams.get("error_description");
  return {
    status: response.status,
    redirect: { location, registeredUri },
    ...(error === null ? {} : { errorCode: error, body: { error, ...(description === null ? {} : { error_description: description }) } }),
    request: { method: "GET", url: location, headerNames: [] },
  };
}

/** The page request whose refusal an approval answer carries, so the answer is recorded with its exchange. */
const answeredRequests = new WeakMap<Response, NonNullable<SelectionOutcome["request"]>>();

/** The server's own refusal of an owner review it was asked for, as the client-side transaction's outcome. */
type ReviewRefusal = Pick<SelectionOutcome, "status" | "errorCode" | "body">;

/** The refusal body of a review answer, kept beside its ProductAnswer (the answer itself keeps no body text). */
const reviewRefusalBodies = new WeakMap<object, unknown>();

export function reviewRefusalOf(error: unknown): ReviewRefusal | undefined {
  if (!(error instanceof ProductAnswer) || error.member !== "authorization.review") return undefined;
  if (error.status < 400 || error.status >= 500) return undefined;
  const body = reviewRefusalBodies.get(error);
  return {
    status: error.status,
    ...(error.errorCode ? { errorCode: error.errorCode } : {}),
    ...(body === undefined ? {} : { body: body as SelectionOutcome["body"] }),
  };
}

async function outcomeOf(response: Response, request: SelectionOutcome["request"]): Promise<SelectionOutcome> {
  const body = (await response
    .clone()
    .json()
    .catch(() => undefined)) as unknown;
  const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  return {
    status: response.status,
    ...(body === undefined ? {} : { body }),
    ...(typeof error === "string" ? { errorCode: error } : {}),
    ...(request ? { request } : {}),
  };
}

/**
 * Account entry: the entry of a selection request the run makes itself. The request is pushed to Account and Account's page
 * opens the Personal Server session for it (the owner's page, headless), as for an app; the run opens no session with the
 * owner's token. The answer to the client's request is what the product answered: Account's own answer to the push (an
 * accepted request), or the refusal the page received (Account's, or the Personal Server's opening of the session).
 *
 * An accepted request is registered as an Account entry the owner's step reads and decides on the page, each time with its
 * own push (the review is read before the owner's choice and again with it). A request the page cannot carry (Account's PAR
 * takes one detail per source and a PKCE challenge) ends the case as not run with the reason, never on the server's own
 * owner-session route.
 */
export async function entryThroughAccount(
  config: VanaFamilyConfig,
  accountOrigin: string,
  page: OwnerPage,
  sessions: SessionSources,
  parameters: Json
): Promise<
  | { readonly refused: true; readonly outcome: SelectionOutcome }
  | { readonly refused?: false; readonly outcome: SelectionOutcome; readonly pendingId: string; readonly firstReview: PageReview | undefined }
> {
  const pushUrl = `${accountOrigin}/api/pdpp/par`;
  const answered = (status: number, body: unknown, request: { method: string; url: string }): SelectionOutcome => {
    const error = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
    return {
      status,
      ...(body === undefined ? {} : { body }),
      ...(typeof error === "string" ? { errorCode: error } : {}),
      request,
    };
  };
  const first = await page.open(parameters);
  const pushRequest = { method: "POST", url: pushUrl };
  if (first.requested === undefined) {
    if (first.kind === "unreachable" && first.pushRefusal) {
      // Account's refusal of the pushed request is the answer to the client's request.
      return { refused: true, outcome: answered(first.pushRefusal.status, first.pushRefusal.body, pushRequest) };
    }
    throw stop.control(
      "account-entry.push",
      `a selection request the run makes, pushed to Account: ${first.kind === "unreachable" ? first.reason : "the page showed a review for no push"}`
    );
  }
  if (first.kind === "unreachable") {
    const { refusal } = first;
    if (refusal === undefined) {
      noAccountRoute(first.reason);
    }
    let refusalBody: unknown;
    try {
      refusalBody = JSON.parse(refusal.body);
    } catch {
      refusalBody = undefined;
    }
    if (refusal.member === "authorization.submit") {
      // The Personal Server refused to open the session for the request: its refusal, as the page received it, is the answer.
      return { refused: true, outcome: answered(refusal.status, refusalBody, { method: refusal.method, url: refusal.url }) };
    }
    // The session was opened and its review refused: the entry accepted the request, and the refusal comes with the review.
  }
  const pendingId = `account-pending-${sessions.accountEntries.size}`;
  const source = requestedSource(parameters) ?? config.sourceId;
  sessions.accountEntries.set(reviewLocation(config, pendingId), { parameters, source });
  return {
    outcome: answered(first.requested.status, first.requested.body, pushRequest),
    pendingId,
    firstReview: first.kind === "review" ? first.review : undefined,
  };
}

/**
 * The disposable OAuth/RAR selection fixture over this deployment: the client's request opens an owner session
 * (as Context Gateway and the owner's consent surface do), the owner reviews and approves on the same surface the
 * authorization family uses, and the client redeems the code with its PKCE verifier. The only owner choice the
 * surface carries is approving what the review shows; any other choice reads Not verified.
 */
export function vanaSelectionFixture(
  config: VanaFamilyConfig,
  http: Fetch,
  instance: () => string | undefined,
  sessions: SessionSources = new SessionSources(),
  declarationFacts?: ReturnType<typeof vanaDeclarationBindings>["selectionFacts"],
  declarationHooks: Pick<SelectionFixture, "publishNextDeclaration" | "declaredSourceKind" | "declarationRevision" | "logoRender" | "renderInert" | "publicEntry"> = {}
): () => Promise<SelectionFixture | null> {
  const launch = disposableAt(config.baseUrl);
  const isCurrent = () => launch !== undefined && disposableAt(config.baseUrl) === launch;
  const minimumCase = launch?.minimumCollection === true;
  const mayRepeat = () => {
    const stateDir = launch?.stateDir;
    return minimumCase && isCurrent() && stateDir !== undefined && hasDisposableCompletenessStore(stateDir);
  };
  const makeSelection = vanaSelectionRequests(mayRepeat);
  const approvalLink = vanaApprovalLink({ baseUrl: config.baseUrl, ownerBearer: () => ownerBearer(config, http, FIXTURE.source) },
    (request) => http(request));

  return async () => {
    const instanceId = instance();
    if (!instanceId) {
      return null;
    }
    // The server's own answer to which stored connection each of the client's handles names: the owner introspects the
    // token it just issued (`pdpp_instance_bindings`). Nothing is mapped by position or by what the request said.
    const introspectedBindings = async (
      clientId: string,
      tokenBody: unknown
    ): Promise<NonNullable<SelectionDecision["instanceBindings"]>> => {
      const record = (value: unknown): Record<string, unknown> =>
        typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
      const accessToken = record(tokenBody).access_token;
      const details = record(tokenBody).authorization_details;
      const grantId = record(record((Array.isArray(details) ? details : [])[0]).grant).grant_id;
      if (typeof accessToken !== "string" || typeof grantId !== "string") return [];
      const owner = await ownerBearer(config, http, FIXTURE.source);
      const response = await http(`${config.baseUrl}/pdpp/v1/introspect`, {
        method: "POST",
        headers: { authorization: `Bearer ${owner}`, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: accessToken }).toString(),
      });
      const rows = record(await response.json().catch(() => undefined)).pdpp_instance_bindings;
      return (Array.isArray(rows) ? rows : []).flatMap((row) => {
        const { stream, instance_id: handle, rs_instance: stored } = record(row);
        return typeof stream === "string" && typeof handle === "string" && typeof stored === "string"
          ? [{ authority: "rs-enforcement" as const, clientHandle: handle, clientId, grantId, ownerInstanceId: stored, sourceId: FIXTURE.source, stream }]
          : [];
      });
    };
    return {
      clientId: config.clientId,
      // The kit's synthetic client is a redirect target the run listens on: it has no screen of its own, so it offers
      // no deletion inside the client. The Personal Server has no client field or route that says otherwise.
      clientOffersDeletion: false,
      declarationAcceptance: VANA_DECLARATION_ACCEPTANCE,
      identityClient: async (state) => vanaIdentityClientFor(registeredMainOf(config), state),
      disclosureTemplate: VANA_DISCLOSURE_TEMPLATE,
      // Core 1274: the terms in force for the next request, read from the owner's review before consent.
      recipientAuthority: vanaRecipientAuthority({
        ...config,
        ownerBearer: (sourceId) => ownerBearer(config, http, sourceId),
        http,
      }),
      ...(declarationFacts === undefined ? {} : await declarationFacts()),
      ...declarationHooks,
      readTwoStreamFloorDeclaration: vanaTwoStreamFloorReader({ ...config, http }),
      countRecords: vanaCountRecords({ ...config, sourceId: FIXTURE.source, http }),
      // The owner's completion receipt for an empty fixture stream, through the server's own completion route.
      recordStreamComplete: vanaRecordStreamComplete({
        ...config,
        sourceId: FIXTURE.source,
        instance: instanceId,
        countRecords: vanaCountRecords({ ...config, sourceId: FIXTURE.source, http }),
        http,
      }),
      // Isolated control (vana-ps-store-completeness.ts): the stream's completeness, read-only from the run's own store.
      ...(launch || config.disposable
        ? vanaStoreCompleteness(instanceId, launch?.stateDir ?? null, isCurrent)
        : vanaStoreCompleteness(instanceId)),
      ...(minimumCase ? { approvalLink: (grantId: string) => mayRepeat() ? approvalLink(grantId) : Promise.resolve(null) } : {}),
      instanceId,
      // A connection of its own that the owner ends through the owner route, so the request names an ineligible instance.
      otherSourceInstanceId: async () =>
        (await vanaSeedKit(config, http).endedInstanceHandle()) ??
        (await vanaOtherSourceInstance({
          baseUrl: config.baseUrl,
          clientId: config.clientId,
          redirectUri: config.redirectUri,
          purposeCode: config.purposeCode,
          ownerBearer: (sourceId) => ownerBearer(config, http, sourceId),
          http,
        })),
      submit: async (details, options) => {
        // A case may ask as another registered client; the body and subsequent code exchange stay bound to that client.
        const askedClientId = options?.clientId ?? config.clientId;
        const repeatKey = options && "repeatKey" in options ? options.repeatKey : undefined;
        const { verifier, body } = makeSelection({
          clientId: askedClientId, redirectUri: config.redirectUri, details,
          ...(options?.clientDisplay ? { clientDisplay: options.clientDisplay } : {}),
        }, repeatKey);
        // Read the owner's existing grants before making the request.
        const listedBefore = await ownerGrantListing(config, http, askedClientId, FIXTURE.source).catch(() => null);
        // Account entry: the request is pushed to Account and Account's page opens the session on the Personal Server, as for an
        // app. The kit opens no session of its own; the answer to the request is Account's, or the Personal Server's refusal
        // as the page received it.
        const throughAccount = config.account && config.page ? await entryThroughAccount(config, config.account.origin, config.page, sessions, body) : undefined;
        if (throughAccount?.refused) {
          return { outcome: throughAccount.outcome };
        }
        const opened = throughAccount ? undefined : await openSession(config, http, sessions, body);
        const outcome = throughAccount
          ? throughAccount.outcome
          : await outcomeOf(opened as Response, {
              method: "POST",
              url: `${config.baseUrl}/pdpp/v1/authorize`,
              headerNames: ["authorization", "content-type"],
            });
        const sessionId = throughAccount ? throughAccount.pendingId : (outcome.body as { session_id?: unknown } | undefined)?.session_id;
        if (!throughAccount && ((opened as Response).status !== 201 || typeof sessionId !== "string")) {
          return { outcome };
        }
        if (typeof sessionId !== "string") {
          return { outcome };
        }
        const grantsBefore = listedBefore?.rows ?? null;
        // The listing read again after the outcome. Both reads go to the suite as made (URL and whole body); the suite finds
        // them among the exchanges it recorded and reads the grant ids itself.
        const listingAfter = async (): Promise<{ readonly rows: readonly Json[] | null } & Pick<SelectionDecision, "issuanceReads">> => {
          const after = await ownerGrantListing(config, http, askedClientId, FIXTURE.source).catch(() => null);
          return {
            rows: after?.rows ?? null,
            ...(listedBefore && after ? { issuanceReads: { before: listedBefore.read, after: after.read } } : {}),
          };
        };
        // A refusal carries the transaction's issuance history, read again after it, so the suite sees what was issued
        // before the refusal and not only the final answer (Core 1226, 1301).
        const refusalHistory = async (): Promise<Pick<SelectionDecision, "issuance" | "issuanceReads">> => {
          const { rows, issuanceReads } = await listingAfter();
          const issuance = refusedIssuance(grantsBefore, rows);
          return { ...(issuance ? { issuance } : {}), ...(issuanceReads ? { issuanceReads } : {}) };
        };
        // `choose` stops the case when the owner's choice would have to untick a control the page locks; `chooseOrLocked`
        // answers with those controls instead, for a case that decides what a locked control means. `chooseRouted` sends a
        // choice the page cannot offer (its own min/max bounds or lock) to the server's JSON owner route, so the server's
        // own answer decides it (ownerReviewOrReturn, routeWhenNotOffered).
        const chooseWith =
          (lockedIsOutcome: boolean, routed = false) =>
          async (choice?: OwnerSelection): Promise<OwnerSelectionResult | LockedOwnerChoice | null> => {
            const location = reviewLocation(config, sessionId);
            const openReview = ownerReview(config, http, sessions, lockedIsOutcome, routed);
            // The owner's review is where the server may refuse a selection it accepted at the entry: that refusal is the
            // server's answer to the request, not a missing route, so it goes back as the transaction's refusal.
            let reviewRefusal: ReviewRefusal | undefined;
            const decide = async (at: string, ownerChoice?: AuthorizationOwnerChoice) =>
              decidingRun(async () => {
                try {
                  return await openReview(at, ownerChoice);
                } catch (error) {
                  const refusal = reviewRefusalOf(error);
                  if (!refusal) throw error;
                  reviewRefusal = refusal;
                  return null;
                }
              });
            const initial = await decide(location);
            if (reviewRefusal) {
              return { refusal: { outcome: reviewRefusal, ...(await refusalHistory()) } };
            }
            if (!initial?.shown) {
              return null;
            }
            let review = initial;
            const shownBeforeChoice = initial.shown;
            let shown: NonNullable<Extract<OwnerSelectionResult, { review: unknown }>["review"]>["shown"] = shownBeforeChoice;
            let removedStreamOnPage = false;
            // No choice: the owner approves the review as presented, the ordinary path with no optional narrowing.
            if (choice !== undefined && !choiceIsReview(choice, initial.shown, !lockedIsOutcome)) {
              // Account's consent page offers narrowing (optional streams, fields, time bounds): the owner's choice
              // is made on it, and the review that comes back is the one the server resolved for that choice.
              const ownerChoice = ownerChoiceFor(choice, initial.shown, !lockedIsOutcome);
              if (ownerChoice === null) {
                return null;
              }
              const narrowed = await decide(location, ownerChoice);
              if (reviewRefusal) {
                return { refusal: { outcome: reviewRefusal, ...(await refusalHistory()) } };
              }
              if (!narrowed?.shown) {
                return null;
              }
              const locked = lockedReviews.get(narrowed);
              if (locked) {
                // The page offers no way to remove these fields: the owner's narrowing stops there, and the case is told which
                // fields are locked and on which saved page, with no review to approve.
                return { locked: locked.map(({ stream, field, outcome, page }) => ({ stream, field, outcome, page })) };
              }
              review = narrowed;
              shown = narrowed.shown;
              removedStreamOnPage = ownerPageReviews.has(narrowed) && Object.values(ownerChoice.streams ?? {}).some((stream) => stream === null);
            }
            const timed = timedSelectionRevisions.get(review);
            const out = {
                get shown() { return shown; },
                ...(reviewsWithoutExplanation.has(review) ? { openDisclosureExplanation: null } : {}),
                ...(review.earlierSteps ? { earlierSteps: review.earlierSteps } : {}),
                // For timed reviews the page/model projection is not an
                // independent approval artifact or retained consent read.
                ...(timed ? { revision: timed } : {}),
                ...(timed === undefined && !removedStreamOnPage && options?.clientDisplay === undefined && review.artifact
                  ? { artifact: review.artifact }
                  : {}),
                approve: async (): Promise<SelectionDecision | null> => {
                  const approved = await review.finish("approve", review.revision).catch((error: unknown) => {
                    const refusal = typeof error === "object" && error !== null ? ownerPageRefusals.get(error) : undefined;
                    if (refusal) {
                      // Status 0: neither a grant nor a denial happened; the suite decides what the refusal means.
                      return refusal;
                    }
                    throw error;
                  });
                  if (!(approved instanceof Response)) {
                    return { outcome: { status: 0, ownerPageRefusal: approved } };
                  }
                  const location = approved.headers.get("location");
                  const code = approved.status === 302 && location ? new URL(location).searchParams.get("code") : null;
                  if (!code) {
                    return {
                      outcome: redirectOutcome(approved, location, config.redirectUri) ?? (await outcomeOf(approved, answeredRequests.get(approved))),
                      ...(await refusalHistory()),
                    };
                  }
                  const token = await http(`${config.baseUrl}/pdpp/v1/token`, {
                    method: "POST",
                    headers: { "content-type": "application/x-www-form-urlencoded" },
                    body: new URLSearchParams({
                      grant_type: "authorization_code",
                      code,
                      client_id: askedClientId,
                      redirect_uri: config.redirectUri,
                      code_verifier: verifier,
                    }).toString(),
                  });
                  const finalScope = removedStreamOnPage ? ownerPageReviews.get(review)?.approvalPage?.streams : undefined;
                  // The review the page fetched and approved at the owner's click, when it is not the one read before the choice.
                  const approvedByPage = approvedPageReviews.get(review)?.();
                  const scoped = (base: AuthorizationReviewTerms, scope: OwnerScope): AuthorizationReviewTerms => ({
                    ...base,
                    // A served row stands in for the page's row only when the page's kept fields are exactly that row's fields.
                    streams: scope.map((kept) => {
                      const served = base.streams.find((row) => row.name === kept.name);
                      return (served && sameMembers(served.fields, kept.fields) ? served : kept) as AuthorizationReviewTerms["streams"][number];
                    }),
                  });
                  if (removedStreamOnPage) {
                    if (finalScope === undefined) {
                      throw stop.fixture("recorded-approval-page-scope", `The final approved page's kept streams and checked fields were not completely observed (${ownerPageReviews.get(review)?.approvalPage?.scopeFault ?? "no reason recorded"}).`);
                    }
                    shown = scoped((approvedByPage?.shown ?? shown) as AuthorizationReviewTerms, finalScope);
                  } else if (approvedByPage) {
                    shown = approvedByPage.shown;
                  }
                  if (approvedByPage?.revisionTerms) {
                    Object.assign(out, { revision: approvedByPage.revisionTerms });
                  } else if (approvedByPage?.revisionTerms === null) {
                    Reflect.deleteProperty(out, "revision");
                  }
                  const tokenBody: unknown = await token.clone().json().catch(() => undefined);
                  const tokenOutcome = await outcomeOf(token, {
                    method: "POST",
                    url: `${config.baseUrl}/pdpp/v1/token`,
                    headerNames: ["content-type"],
                  });
                  if (removedStreamOnPage && tokenOutcome.status === 200) {
                    const finalScope = ownerPageReviews.get(review)?.approvalPage?.streams;
                    if (finalScope === undefined) {
                      throw stop.fixture("recorded-approval-page-scope", `The final approved page's kept streams and checked fields were not completely observed (${ownerPageReviews.get(review)?.approvalPage?.scopeFault ?? "no reason recorded"}).`);
                    }
                    shown = scoped((approvedByPage?.shown ?? shown) as AuthorizationReviewTerms, finalScope);
                  }
                  if (options?.clientDisplay !== undefined && tokenOutcome.status === 200) {
                    const page = ownerPageReviews.get(review);
                    const requester = observedApprovalRequester(
                      page?.approvedEnvelope, page?.approvedHtml, page?.approvalPage?.decisionDigest, tokenBody, askedClientId
                    );
                    if (requester && shown) {
                      shown = { ...shown, clientDisplay: requester.clientDisplay };
                      Object.assign(out, { artifact: requester.artifact });
                    }
                  }
                  // The approved review, read back by the digest the approval carried, is both the final approval artifact and the
                  // review revision (the product keeps one object for the two). The persisted consent evidence is read through the
                  // owner's route for THIS approval's grant. Nothing here reads another approval of the client.
                  const issuedGrantId = (tokenBody as { authorization_details?: { grant?: { grant_id?: unknown } }[] } | undefined)?.authorization_details?.[0]?.grant?.grant_id;
                  const approvedDigest = approvedByPage?.digest ?? review.revision;
                  const approvedTerms = tokenOutcome.status === 200 ? servedApprovedTerms(approvedByPage?.served ?? servedReviews.get(review) ?? {}, approvedDigest) : undefined;
                  // On a page review the artifact members the page also shows (the declaration name's label and each stream's
                  // floor) are taken from the review the server served for the approved digest, not from what the page
                  // showed, so the shown and bound surfaces stay two independent reads.
                  const servedApproved = approvedTerms ? (approvedByPage?.served ?? servedReviews.get(review)) : undefined;
                  const boundArtifact = (out as { artifact?: AuthorizationReviewTerms }).artifact;
                  if (servedApproved && boundArtifact) {
                    Object.assign(out, { artifact: withServedMembers(boundArtifact, vanaReviewTerms(servedApproved)) });
                  }
                  if (approvedTerms) {
                    if (!("artifact" in out)) Object.assign(out, { artifact: approvedTerms });
                    if (!("revision" in out)) Object.assign(out, { revision: approvedTerms });
                  }
                  const retainedEvidence =
                    approvedTerms && typeof issuedGrantId === "string"
                      ? await readRetainedEvidence(config, http, { grantId: issuedGrantId, sourceId: FIXTURE.source })
                      : null;
                  const retained = approvedTerms && retainedEvidence ? retainedTermsOf(retainedEvidence, approvedDigest, approvedTerms) : undefined;
                  const instanceBindings = await introspectedBindings(askedClientId, tokenBody);
                  // The retained display text, for a review that had an earlier step to compare it with.
                  const approvedGrant = (tokenBody as { authorization_details?: { grant?: { grant_id?: unknown } }[] } | undefined)?.authorization_details?.[0]?.grant?.grant_id;
                  const retainedDisplay =
                    review.earlierSteps && tokenOutcome.status === 200 && typeof approvedGrant === "string"
                      ? await readRetainedDisplay(config, http, { grantId: approvedGrant, sourceId: FIXTURE.source })
                      : null;
                  // The ordinary refresh_token grant against the same token endpoint, for the same authorized grant (AS-51).
                  const issuedRefresh = (tokenBody as { refresh_token?: unknown } | undefined)?.refresh_token;
                  const refresh =
                    tokenOutcome.status === 200 && typeof issuedRefresh === "string"
                      ? async (): Promise<SelectionOutcome> => {
                          const again = await http(`${config.baseUrl}/pdpp/v1/token`, {
                            method: "POST",
                            headers: { "content-type": "application/x-www-form-urlencoded" },
                            body: new URLSearchParams({
                              grant_type: "refresh_token",
                              refresh_token: issuedRefresh,
                              client_id: askedClientId,
                            }).toString(),
                          });
                          return outcomeOf(again, {
                            method: "POST",
                            url: `${config.baseUrl}/pdpp/v1/token`,
                            headerNames: ["content-type"],
                          });
                        }
                      : undefined;
                  const history = tokenOutcome.status === 200 ? await listingAfter() : undefined;
                  const refused = tokenOutcome.status === 200 ? undefined : await refusalHistory();
                  const issuance = history
                    ? observedIssuance(
                        grantsBefore,
                        history.rows,
                        (tokenBody as { authorization_details?: { grant?: unknown }[] } | undefined)?.authorization_details?.[0]?.grant
                      )
                    : (refused?.issuance ?? null);
                  const issuanceReads = history?.issuanceReads ?? refused?.issuanceReads;
                  return {
                    outcome: tokenOutcome,
                    ...(issuanceReads ? { issuanceReads } : {}),
                    ...(retained ? { retained } : {}),
                    ...(retainedDisplay ? { retainedDisplay } : {}),
                    ...(issuance ? { issuance } : {}),
                    ...(instanceBindings.length > 0 ? { instanceBindings } : {}),
                    ...(refresh ? { refresh } : {}),
                  };
                },
            };
            return { review: out };
          };
        // The choice step before the owner chooses, as the page shows it: the labels a case reads for the optional stream.
        // Through Account the page read when the request was made is that choice step.
        const preChoice = throughAccount
          ? throughAccount.firstReview
          : await ownerReview(config, http, sessions)(reviewLocation(config, sessionId)).catch(() => null);
        const streamChoices = preChoice ? preChoiceLabels(preChoice) : undefined;
        return {
          outcome,
          ...(streamChoices ? { streamChoices } : {}),
          choose: chooseWith(false) as NonNullable<SelectionSubmission["choose"]>,
          chooseOrLocked: chooseWith(true),
          chooseRouted: chooseWith(false, true) as NonNullable<SelectionSubmission["chooseRouted"]>,
        };
      },
    };
  };
}

/**
 * The families this server can supply from the configuration it was booted with, and the one step
 * that must run before the cases: the resources family seeds its fixture through the server's own routes.
 */
export function vanaFamiliesWithSetup(
  config: VanaFamilyConfig,
  http: Fetch = fetch
): {
  readonly families: Partial<FamilyAdapters>;
  readonly prepare: () => Promise<void>;
  readonly selectionFixture: () => Promise<SelectionFixture | null>;
  /** Adapter members read from the owner's page (src/vana-ps-render.ts); absent when the run drives no page. */
  readonly renderMembers?: Pick<ReturnType<typeof vanaRenderHooks>, "consentDisplayEvidence" | "renderLocalizedConsent">;
} {
  // The resources family has its own declared source; the config's source belongs to the other families.
  const { sourceId: _own, ...rest } = config;
  const resources = vanaResources(rest, http);
  const selection = {
    failure: undefined as Error | undefined,
    instance: undefined as string | undefined,
    declarationRevision: undefined as string | undefined,
  };
  const sessions = new SessionSources();
  const declarations = vanaDeclarationBindings({
    baseUrl: config.baseUrl,
    http,
    ownerBearer: (sourceId) => ownerBearer(config, http, sourceId),
    observedRevision: () => selection.declarationRevision,
    // After a restore, or once the boot content is held under a revision the product acknowledged (holdBootContent).
    holdsBootContent: () => publishing && published.restoredRevision() !== undefined,
    ...(config.readSelectionDeclaration ? { readBootDeclaration: config.readSelectionDeclaration } : {}),
  });
  const published = vanaSelectionDeclarationHooks({
    baseUrl: config.baseUrl,
    http,
    ...(config.operatorToken ? { operatorToken: config.operatorToken } : {}),
  });
  // Owner eligibility is the owner's real connections; a restored one is seeded again and its handle replaces the old.
  const eligibility = vanaEligibility({
    baseUrl: config.baseUrl,
    http,
    ownerBearer: (sourceId) => ownerBearer(config, http, sourceId),
    reseed: async () => {
      selection.instance = await seedVanaSelectionFixture({
        ...config,
        ownerBearer: (sourceId) => ownerBearer(config, http, sourceId),
        http,
      });
    },
  });
  // Without the operator credential no revision can be published; the members are then left unsupplied.
  const publishing = config.operatorToken !== undefined;
  // On a disposable server Account fronts, a private selection variant is the server's own declaration for the source:
  // the connection is the eligible one, and the variant's declaration is published to this server (never the measured one).
  const setEligibility: NonNullable<AuthorizationControls["setEligibility"]> =
    publishing && config.disposableOwnerPage === true
      ? async (value) => {
          const variant = ["declaration-acceptance", "temporal-capability", "view-availability"].includes(value);
          // The base declaration first, so a connection restored below is seeded against a declaration that has the stream.
          await published.arrangeVariant("base");
          await eligibility.controls.setEligibility(variant ? "eligible" : value);
          if (variant) await published.arrangeVariant(value as "declaration-acceptance");
        }
      : eligibility.controls.setEligibility;
  const authorization = authorizationFamily(config, http, sessions, selection, {
    ...declarations.controls,
    setEligibility,
    setSecondInstance: eligibility.controls.setSecondInstance,
    otherSourceInstance: (clientId: string) =>
      vanaOtherSourceInstance({
        baseUrl: config.baseUrl,
        clientId,
        redirectUri: config.redirectUri,
        purposeCode: config.purposeCode,
        ownerBearer: (sourceId) => ownerBearer(config, http, sourceId),
        http,
      }),
    ...(publishing ? published.controls : {}),
    ...published.displayControls(config.disposableOwnerPage === true),
    identityClient: async (state) => vanaIdentityClientFor(registeredMainOf(config), state),
  });
  // A case that revised the selection source's declaration leaves it revised; undo that before the next case runs.
  // A fresh case starts from an eligible owner: a case that ended with the owner's connection removed (the matched
  // no-instance comparisons stop there when the review is declined) must not leave the next case without one.
  Object.assign(authorization, {
    beforeCase: async () => {
      if (publishing) await published.restore();
      if (selection.failure === undefined) await eligibility.restore();
    },
    // The product cannot re-point the source to the boot revision, so after a restore the boot content is held by the
    // revision the restore published (the selection fixture names it the same way).
    ...(publishing ? { declarationRevision: () => published.restoredRevision() } : {}),
  });
  const render = config.page
    ? vanaRenderHooks({
        baseUrl: config.baseUrl,
        clientId: config.clientId,
        http,
        open: async (parameters) => {
          if (config.account && config.page) {
            // Account entry: the page opens the session for the request it pushes; the run opens none with the owner's token.
            const sessionId = `account-pending-${sessions.accountEntries.size}`;
            sessions.accountEntries.set(reviewLocation(config, sessionId), { parameters, source: requestedSource(parameters) ?? config.sourceId });
            sessions.set(sessionId, { parameters, source: requestedSource(parameters) ?? config.sourceId });
            return { sessionId };
          }
          const opened = await openSession(config, http, sessions, parameters);
          const body = (await opened.clone().json().catch(() => undefined)) as { session_id?: unknown } | undefined;
          return opened.status === 201 && typeof body?.session_id === "string" ? { sessionId: body.session_id } : undefined;
        },
        ...(config.operatorToken ? { operatorToken: config.operatorToken } : {}),
        page: config.page,
        ...(config.logoHost ? { logoHost: config.logoHost } : {}),
        ...(config.artifactDir ? { artifactDir: config.artifactDir } : {}),
        purposeCode: config.purposeCode,
        redirectUri: config.redirectUri,
        retainedDisplay: (grantId) => readRetainedDisplay(config, http, { grantId, sourceId: FIXTURE.source }),
        review: ownerReview(config, http, sessions),
        reviewLocation: (sessionId) => reviewLocation(config, sessionId),
        sessions,
      })
    : undefined;
  return {
    ...(render
      ? { renderMembers: { consentDisplayEvidence: render.consentDisplayEvidence, renderLocalizedConsent: render.renderLocalizedConsent } }
      : {}),
    families: {
      authorization,
      resources: resources.family,
      tokens: tokenFamily(config, http, sessions),
    },
    prepare: async () => {
      // The selection fixture is the authorization cases' input. A seeding failure is kept and named by
      // those cases; it does not stop the resources family from preparing.
      await seedVanaSelectionFixture({
        ...config,
        ownerBearer: (sourceId) => ownerBearer(config, http, sourceId),
        observedDeclarationRevision: (revision) => {
          selection.declarationRevision = revision;
        },
        http,
      }).then(
        (instance) => {
          selection.instance = instance;
        },
        (error: unknown) => {
          selection.failure =
            error instanceof CaseStop || error instanceof ProductAnswer
              ? error
              : stop.adapterError("The selection fixture could not be seeded.", error);
        }
      );
      await resources.prepare();
    },
    // A fresh fixture starts from an eligible owner: a case that ended on another state does not carry it forward.
    // It also puts back the selection source's declaration a privacy capture or a control left revised: not every
    // case that reads this fixture runs the authorization family's beforeCase first.
    selectionFixture: async () => {
      if (publishing) await published.restore();
      // No review names the revision here (Account entry), so the boot content is made current under a revision the
      // product acknowledged, and the declaration facts are read against that one.
      if (publishing && selection.declarationRevision === undefined) await published.holdBootContent();
      if (selection.failure === undefined) {
        await eligibility.restore();
      }
      // The product cannot re-point the source to the boot revision, so a case after a restore names the revision that
      // holds the boot content now.
      const declarationRevision = publishing ? published.restoredRevision() : undefined;
      const fixtureFor = (clientConfig: VanaFamilyConfig) =>
        vanaSelectionFixture(clientConfig, http, () => selection.instance, sessions, declarations.selectionFacts, {
          ...(publishing ? published.hooks : {}),
          ...(declarationRevision ? { declarationRevision } : {}),
          ...render?.selection,
          ...(config.account
            ? {
                publicEntry: vanaPublicEntry(
                  { ...clientConfig, accountOrigin: config.account.origin },
                  http,
                  eligibility.controls.setEligibility,
                  (sourceId) => ownerBearer(clientConfig, http, sourceId)
                ),
              }
            : {}),
        })();
      const ordinary = await fixtureFor(config);
      const { lifetimeClientId } = config;
      // Added to the same object: a copy would read the fixture's lazy members (getters) before the cases set them.
      if (ordinary && lifetimeClientId) {
        Object.defineProperty(ordinary, "withGrantLifetime", {
          enumerable: true,
          value: async () => (await fixtureFor({ ...config, clientId: lifetimeClientId })) ?? undefined,
        });
      }
      return ordinary;
    },
  };
}

/** The families this server can supply. The resources family reads Not verified until its `prepare` has run. */
export function vanaFamilies(config: VanaFamilyConfig, http: Fetch = fetch): Partial<FamilyAdapters> {
  return vanaFamiliesWithSetup(config, http).families;
}
