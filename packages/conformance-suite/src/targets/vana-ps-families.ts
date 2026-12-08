// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The case families, supplied by the Vana Personal Server's own HTTP surface.
//
// A family control is supplied only when the server has a real route that does
// the thing. A control the server lacks is left off, and the case that needs
// it reads Not verified naming it; nothing here invents a stand-in behaviour.
// docs/targets/vana-personal-server.md lists, per family, what is and is not
// supplied and why.

import { createHash, randomBytes } from "node:crypto";
import type { SelectionOutcome } from "../harness/adapter.ts";
import type {
  AuthorizationFamily,
  AuthorizationReview,
  AuthorizationReviewTerms,
} from "../harness/families/authorization.ts";
import type { SourceArtifactsFamily } from "../harness/families/source-artifacts.ts";
import type { TokenLifecycleFamily, TokenOwnerChoice } from "../harness/families/tokens.ts";
import type { FamilyAdapters } from "../harness/family.ts";
import { CORE_HTTP_VERSION, PDPP_VERSION_HEADER } from "../harness/http.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import type { OwnerSelection, SelectionDecision, SelectionFixture } from "../harness/selection-fixture.ts";
import { mintOwnerToken } from "./vana-ps-owner.ts";
import { vanaResources } from "./vana-ps-resources.ts";
import { seedVanaSelectionFixture, vanaSelectionTimeType } from "./vana-ps-selection.ts";

export interface VanaFamilyConfig {
  /**
   * The owner consent surface in front of this server: Vana Account's PDPP consent routes. When set,
   * the owner's review, approval and denial go through Account exactly as its consent page sends them
   * (an Account session cookie plus the owner's PS token in `x-pdpp-owner-token`). When absent, the
   * owner steps go to the server's own owner routes.
   */
  readonly account?: { readonly origin: string; readonly sessionCookie: string };
  readonly baseUrl: string;
  /** Pre-registered client and its exactly matching redirect URI. */
  readonly clientId: string;
  /** Operator credential for POST /pdpp/declarations. */
  readonly operatorToken?: string;
  /** A second pre-registered client for the same owner and instance, with the same redirect URI. */
  readonly otherClientId?: string;
  readonly ownerBootstrapToken: string;
  readonly purposeCode: string;
  readonly redirectUri: string;
  readonly sourceId: string;
  /** A stream a client grant can read, with fields that stream declares. */
  readonly stream: { readonly name: string; readonly fields: readonly string[] };
}

export const VANA_SERVER_LIMITS: readonly string[] = [
  "One owner, one instance per source, single process. Introspection is the owner-authenticated co-located route.",
  "The authorization journey is a session (authorize, review, approve, PKCE exchange); the server publishes no RFC 9126 pushed-authorization endpoint.",
  "No clock, crash or restart control is offered by the server; none is supplied.",
];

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
  const url = new URL(request.url);
  const parameters: Record<string, unknown> = Object.fromEntries(url.searchParams);
  const details = url.searchParams.get("authorization_details");
  if (details !== null) {
    try {
      parameters.authorization_details = JSON.parse(details) as unknown;
    } catch {
      // Unparseable JSON is still the client's request; the server judges it as sent.
    }
  }
  const opened = await openSession(config, http, sessions, parameters);
  const session = (await opened
    .clone()
    .json()
    .catch(() => undefined)) as { session_id?: unknown } | undefined;
  if (opened.status !== 201 || typeof session?.session_id !== "string" || !session.session_id) {
    return opened;
  }
  return new Response(null, { status: 302, headers: { location: reviewLocation(config, session.session_id) } });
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
  const owner = named ?? (await ownerBearer(config, http));
  const opened = await http(`${config.baseUrl}/pdpp/v1/authorize`, {
    method: "POST",
    headers: { authorization: `Bearer ${owner}`, "content-type": "application/json" },
    redirect: "manual",
    body: JSON.stringify(parameters),
  });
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
    sessions.set(session.session_id, named === null || requested === undefined ? config.sourceId : requested);
  }
  return opened;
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

/** Map the server's review model (`review` in GET .../review) onto the suite's review terms. Unshown terms stay absent. */
export function vanaReviewTerms(review: Json): AuthorizationReviewTerms {
  const data = object(review.data);
  const policy = object(review.policy);
  const requester = object(review.requester);
  const expiresAt = data.expires_at;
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
        required_fields: rows(stream.required_fields).map(String),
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
    }),
    ...(text(requester.client_id) ? { clientId: String(requester.client_id) } : {}),
    ...(text(requester.display_name) ? { requesterLabel: String(requester.display_name) } : {}),
    ...(text(policy.purpose_code) ? { purposeCode: String(policy.purpose_code) } : {}),
    ...(text(policy.purpose_description) ? { purposeDescription: String(policy.purpose_description) } : {}),
    ...(policy.retention === undefined ? {} : { retention: policy.retention }),
    ...(typeof expiresAt === "string" ? { expiresAt } : {}),
  };
}

/** The server answers an owner decision with `{ redirect_uri }`; a browser follows it. Express that as the redirect. */
async function asRedirect(response: Response): Promise<Response> {
  if (!response.ok) {
    return response;
  }
  const body = (await response
    .clone()
    .json()
    .catch(() => undefined)) as { redirect_uri?: unknown } | undefined;
  return typeof body?.redirect_uri === "string"
    ? new Response(null, { status: 302, headers: { location: body.redirect_uri } })
    : response;
}

/** The owner's review and decision, through Account when it fronts the server, else the server's owner routes. */
function ownerReview(config: VanaFamilyConfig, http: Fetch, sessions: SessionSources) {
  return async (location: string): Promise<AuthorizationReview | null> => {
    const reviewUrl = new URL(location);
    const owner = await ownerBearer(config, http, sessions.get(sessionOf(reviewUrl)) ?? config.sourceId);
    const sessionUrl = reviewUrl.href.replace(REVIEW_SUFFIX, "");
    const headers: Record<string, string> = config.account
      ? { cookie: `vana_account_session=${config.account.sessionCookie}`, "x-pdpp-owner-token": owner }
      : { authorization: `Bearer ${owner}` };
    const reviewed = await http(reviewUrl, { headers, redirect: "manual" });
    if (!reviewed.ok) {
      if (process.env.VANA_TRACE) {
        process.stderr.write(
          `  GET ${reviewUrl.pathname} -> ${reviewed.status} ${(await reviewed.clone().text()).slice(0, 400)}\n`
        );
      }
      throw new MissingFamilyInput(`An owner review of the pending request (review answered ${reviewed.status})`);
    }
    const envelope = object(await reviewed.json().catch(() => undefined));
    const review = object(envelope.review);
    const digest = text(review.review_digest);
    if (!digest) {
      // The server asks the owner to choose an instance before it shows a review.
      return null;
    }
    const shown = vanaReviewTerms(review);
    const decide = (path: "approve" | "deny", body: Json) =>
      http(`${sessionUrl}/${path}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        redirect: "manual",
        body: JSON.stringify(body),
      }).then(asRedirect);
    return {
      artifact: shown,
      shown,
      revision: digest,
      retained: () => Promise.resolve(null),
      finish: (decision, revision) =>
        decision === "approve" ? decide("approve", { review_digest: revision }) : decide("deny", {}),
    };
  };
}

type Fetch = typeof fetch;

const REVIEW_SUFFIX = /\/review$/u;

const METADATA_PATH = "/.well-known/oauth-authorization-server/pdpp/v1";
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";
/** 4xx answers that concern the caller, the route or the load, not the document submitted. */
/** The owner bearer the server mints from its boot credential, scoped to one source (default: the deployment's). */
async function ownerBearer(config: VanaFamilyConfig, http: Fetch, sourceId: string = config.sourceId): Promise<string> {
  const token = await mintOwnerToken(config.baseUrl, config.ownerBootstrapToken, sourceId, http);
  if (token === null) {
    throw new MissingFamilyInput("An owner credential the server accepts at /pdpp/v1/owner/token");
  }
  return token;
}

/**
 * The source each owner session of one run was asked for: the owner's review needs a token for that source.
 * One map per set of families, so a run never reads another run's sessions.
 */
type SessionSources = Map<string, string>;

/** RFC 7662 observation through the server's co-located introspection route. */
function introspector(config: VanaFamilyConfig, http: Fetch) {
  return async (token: string): Promise<unknown> => {
    const owner = await ownerBearer(config, http);
    const response = await http(`${config.baseUrl}/pdpp/v1/introspect`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }).toString(),
    });
    if (!response.ok) {
      throw new MissingFamilyInput(
        `An introspection answer from the server (POST /pdpp/v1/introspect answered ${response.status})`
      );
    }
    return await response.json();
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
    throw new MissingFamilyInput("An owner review control that sets the grant expiry");
  }
  const endpoint = new URL(`${config.baseUrl}/pdpp/v1/authorize`);
  const authorization = new URL(url);
  if (authorization.origin !== endpoint.origin || authorization.pathname !== endpoint.pathname) {
    throw new MissingFamilyInput("The Personal Server's owner-session authorization endpoint");
  }
  if (!authorization.searchParams.has("authorization_details")) {
    throw new MissingFamilyInput("Authorization details for the owner session");
  }
  const opened = await openOwnerSession(config, http, sessions, new Request(authorization));
  const location = opened.headers.get("location");
  if (opened.status !== 302 || !location) {
    throw new MissingFamilyInput(`An owner authorization session for token setup (HTTP ${opened.status})`);
  }
  const review = await ownerReview(config, http, sessions)(location);
  if (!review) {
    throw new MissingFamilyInput("An owner review with the approval digest for token setup");
  }
  const approved = await review.finish("approve", review.revision);
  return approved.status === 302 ? approved.headers.get("location") : null;
}

function tokenFamily(config: VanaFamilyConfig, http: Fetch, sessions: SessionSources): TokenLifecycleFamily {
  return {
    kind: "tokens",
    limits: VANA_SERVER_LIMITS,
    authorizationEntry: "direct",
    approve: (url, choice) => approveTokenRequest(config, http, sessions, url, choice),
    client: { id: config.clientId, redirectUri: config.redirectUri, authentication: "public" },
    introspect: introspector(config, http),
    introspectAsClient: clientIntrospector(config, http),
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
    controls: { endGrant: (grantId, disposition) => endGrant(config, http, sessions, grantId, disposition) },
  };
}

/**
 * The owner ends a grant through the server's owner revocation route (POST /pdpp/v1/revoke), which takes
 * the owner's disposition for the data the client holds ("keep" or "delete"). The token must be scoped to
 * the grant's source and the server refuses another with 403, so the deployment's source is tried first,
 * then each source this run opened a session for.
 */
async function endGrant(
  config: VanaFamilyConfig,
  http: Fetch,
  sessions: SessionSources,
  grantId: string,
  disposition: "keep" | "delete"
) {
  let answered = 0;
  for (const sourceId of new Set([config.sourceId, ...sessions.values()])) {
    // biome-ignore lint/performance/noAwaitInLoops: the next source is tried only when this one's token is refused
    const owner = await ownerBearer(config, http, sourceId);
    const response = await http(`${config.baseUrl}/pdpp/v1/revoke`, {
      method: "POST",
      headers: { authorization: `Bearer ${owner}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_id: grantId, disposition }).toString(),
    });
    answered = response.status;
    if (response.status === 403) {
      continue;
    }
    const body = (await response.json().catch(() => undefined)) as { status?: unknown } | undefined;
    if (response.ok && body?.status === "revoked") {
      return;
    }
    break;
  }
  throw new MissingFamilyInput(`An owner revocation the server confirms (POST /pdpp/v1/revoke answered ${answered})`);
}

function authorizationFamily(
  config: VanaFamilyConfig,
  http: Fetch,
  sessions: SessionSources,
  selection: { readonly failure: string | undefined } = { failure: undefined }
): AuthorizationFamily {
  const sourceMismatch = (snapshot: { source_id?: unknown }, document: unknown) =>
    typeof document === "object" &&
    document !== null &&
    "source_id" in document &&
    snapshot.source_id !== document.source_id;
  const notRead = async (): Promise<never> => {
    await Promise.resolve();
    throw new MissingFamilyInput(
      "Exact retained declaration read-back (the server retains a snapshot but publishes no route that returns the accepted document)"
    );
  };
  const authorizationEndpoint = `${config.baseUrl}/pdpp/v1/authorize`;
  const review = ownerReview(config, http, sessions);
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
  return {
    kind: "authorization",
    limits: [
      ...VANA_SERVER_LIMITS,
      VANA_ENTRY_LIMIT,
      VANA_GRANT_SAMPLE_LIMIT,
      ...(config.account ? VANA_ACCOUNT_LIMITS : []),
    ],
    authorizationEntry: "direct",
    client: { id: config.clientId, redirectUri: config.redirectUri },
    ...(config.otherClientId ? { otherClient: { id: config.otherClientId, redirectUri: config.redirectUri } } : {}),
    introspect: introspector(config, http),
    metadataUrl: `${config.baseUrl}${METADATA_PATH}`,
    request: (request) => {
      if (selection.failure !== undefined) {
        throw new MissingFamilyInput(`The seeded selection fixture (${selection.failure})`);
      }
      const url = new URL(request.url);
      return request.method === "GET" && `${url.origin}${url.pathname}` === authorizationEndpoint
        ? playEntry(request)
        : http(request);
    },
    playedEntry: {
      exchangeOf: (response) => played.get(response),
      missing:
        "A client-reachable authorization entry in the assessed deployment: the advertised authorization_endpoint serves no client GET, and Vana's production entry, Context Gateway, is outside this deployment",
    },
    review: async (location, choice) => {
      if (choice?.streams !== undefined) {
        // Account's review and approve routes forward the owner's instance picks and nothing else, so an owner
        // who narrows or declines a stream on Account's surface is not heard by the server.
        throw new MissingFamilyInput(
          config.account
            ? "An owner narrowing control on Account's consent routes (they forward instance choices only)"
            : "An owner narrowing control (not driven through the server's owner routes by this adapter)"
        );
      }
      if (choice?.expiresAt !== undefined) {
        throw new MissingFamilyInput("An owner review control that sets the grant expiry");
      }
      if (choice?.language !== undefined) {
        throw new MissingFamilyInput("An owner language choice on the consent surface");
      }
      if (choice?.representativeSessions !== undefined) {
        throw new MissingFamilyInput("Authorized and unauthorized representative sessions");
      }
      return await review(location);
    },
    ...(config.operatorToken
      ? {
          declarations: {
            admit: async (document, protectedResource) => {
              if (protectedResource !== undefined) {
                throw new MissingFamilyInput("A protected-resource binding input on declaration admission");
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
                  | { source_id?: unknown; digest?: unknown }
                  | null
                  | undefined;
                if (snapshot && sourceMismatch(snapshot, document)) {
                  return "violation";
                }
                if (
                  typeof snapshot?.source_id === "string" &&
                  snapshot.source_id !== "" &&
                  typeof snapshot.digest === "string" &&
                  snapshot.digest === createHash("sha256").update(submitted, "utf8").digest("hex")
                ) {
                  return "accepted";
                }
                throw new MissingFamilyInput(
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
              throw new MissingFamilyInput(
                `A declaration decision from the server (POST /pdpp/declarations answered ${response.status} without a structured document refusal)`
              );
            },
            read: notRead,
            fetch: notRead,
          },
        }
      : {}),
  };
}

/** The source-declaration input this deployment cannot supply: no declaration its publisher ships was read. */
export const VANA_DECLARATION_INPUT =
  "A source declaration the deployment's publisher ships (the declarations this run's server boots with are suite fixtures the launcher wrote, so they show nothing about Vana's own declarations)";

/**
 * The server boots only with declarations the suite's launcher writes, and publishes no route that returns a
 * declaration it accepted. A suite fixture is not the deployment's declaration, so every source-declaration record
 * names the missing input instead of judging the suite's own file.
 */
function sourceArtifactsFamily(): SourceArtifactsFamily {
  return {
    kind: "sourceArtifacts",
    limits: [
      "No source declaration Vana publishes was read: the server's declarations are suite fixtures written by the launcher.",
    ],
    get declaration(): unknown {
      throw new MissingFamilyInput(VANA_DECLARATION_INPUT);
    },
  };
}

const sameSet = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item) => b.includes(item)) && b.every((item) => a.includes(item));

/** Whether an owner selection is exactly what the review shows: the only choice the consent surface can carry. */
function choiceIsReview(choice: OwnerSelection, shown: AuthorizationReviewTerms): boolean {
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
    const fieldsMatch = wanted.fields === undefined || sameSet(wanted.fields, row.fields);
    const window = row.time_constraint;
    const timeMatches =
      wanted.timeRange === undefined ||
      (window?.since === wanted.timeRange.since && window.until === wanted.timeRange.until);
    return fieldsMatch && timeMatches;
  });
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
 * The disposable OAuth/RAR selection fixture over this deployment: the client's request opens an owner session
 * (as Context Gateway and the owner's consent surface do), the owner reviews and approves on the same surface the
 * authorization family uses, and the client redeems the code with its PKCE verifier. The only owner choice the
 * surface carries is approving what the review shows; any other choice reads Not verified.
 */
export function vanaSelectionFixture(
  config: VanaFamilyConfig,
  http: Fetch,
  instance: () => string | undefined,
  sessions: SessionSources = new Map()
): () => Promise<SelectionFixture | null> {
  return async () => {
    const instanceId = instance();
    if (!instanceId) {
      return null;
    }
    await Promise.resolve();
    return {
      clientId: config.clientId,
      instanceId,
      submit: async (details, options) => {
        const verifier = randomBytes(32).toString("base64url");
        const opened = await openSession(config, http, sessions, {
          client_id: config.clientId,
          redirect_uri: config.redirectUri,
          response_type: "code",
          state: "synthetic-selection-state",
          code_challenge: createHash("sha256").update(verifier).digest("base64url"),
          code_challenge_method: "S256",
          authorization_details: details,
          ...(options?.clientDisplay ? { client_display: options.clientDisplay } : {}),
        });
        const outcome = await outcomeOf(opened, {
          method: "POST",
          url: `${config.baseUrl}/pdpp/v1/authorize`,
          headerNames: ["authorization", "content-type"],
        });
        const sessionId = (outcome.body as { session_id?: unknown } | undefined)?.session_id;
        if (opened.status !== 201 || typeof sessionId !== "string") {
          return { outcome };
        }
        return {
          outcome,
          choose: async (choice) => {
            const review = await ownerReview(config, http, sessions)(reviewLocation(config, sessionId));
            if (!(review?.shown && choiceIsReview(choice, review.shown))) {
              return null;
            }
            return {
              review: {
                shown: review.shown,
                ...(review.artifact ? { artifact: review.artifact } : {}),
                approve: async (): Promise<SelectionDecision | null> => {
                  const approved = await review.finish("approve", review.revision);
                  const location = approved.headers.get("location");
                  const code = approved.status === 302 && location ? new URL(location).searchParams.get("code") : null;
                  if (!code) {
                    return { outcome: await outcomeOf(approved, undefined) };
                  }
                  const token = await http(`${config.baseUrl}/pdpp/v1/token`, {
                    method: "POST",
                    headers: { "content-type": "application/x-www-form-urlencoded" },
                    body: new URLSearchParams({
                      grant_type: "authorization_code",
                      code,
                      client_id: config.clientId,
                      redirect_uri: config.redirectUri,
                      code_verifier: verifier,
                    }).toString(),
                  });
                  return {
                    outcome: await outcomeOf(token, {
                      method: "POST",
                      url: `${config.baseUrl}/pdpp/v1/token`,
                      headerNames: ["content-type"],
                    }),
                  };
                },
              },
            };
          },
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
} {
  // The resources family has its own declared source; the config's source belongs to the other families.
  const { sourceId: _own, ...rest } = config;
  const resources = vanaResources(rest, http);
  const selection = { failure: undefined as string | undefined, instance: undefined as string | undefined };
  const sessions: SessionSources = new Map();
  return {
    families: {
      authorization: authorizationFamily(config, http, sessions, selection),
      resources: resources.family,
      tokens: tokenFamily(config, http, sessions),
      sourceArtifacts: sourceArtifactsFamily(),
    },
    prepare: async () => {
      // The selection fixture is the authorization cases' input. A seeding failure is kept and named by
      // those cases; it does not stop the resources family from preparing.
      await seedVanaSelectionFixture({
        ...config,
        ownerBearer: (sourceId) => ownerBearer(config, http, sourceId),
        http,
      }).then(
        (instance) => {
          selection.instance = instance;
        },
        (error: unknown) => {
          selection.failure = error instanceof Error ? error.message : String(error);
        }
      );
      await resources.prepare();
    },
    selectionFixture: vanaSelectionFixture(config, http, () => selection.instance, sessions),
  };
}

/** The families this server can supply. The resources family reads Not verified until its `prepare` has run. */
export function vanaFamilies(config: VanaFamilyConfig, http: Fetch = fetch): Partial<FamilyAdapters> {
  return vanaFamiliesWithSetup(config, http).families;
}
