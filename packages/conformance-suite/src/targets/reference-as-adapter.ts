// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// An adapter for the PDP-Connect reference implementation's real AS + RS.
//
// This is the adapter that makes the grant-enforcement oracles executable. The
// HTTP adapter can only reuse grants an operator minted by hand, so every case
// needing a *specific* grant shape — a narrowed field projection, a stream held
// out, a grant to revoke mid-run — reports Not verified against it. Those are the
// cases that decide whether enforcement is real, so skipping them leaves the
// most important half of the suite unexercised.
//
// The reference AS exposes the whole consent journey over HTTP, so the adapter
// can drive it: register a client (RFC 7591), stage a selection request (PAR),
// approve it as the owner, and receive a grant plus a bound access token. That
// is the real protocol path, not a test seam bolted onto the side.
//
// Everything here is still black-box. The adapter speaks HTTP to the AS and
// hands the suite a token; the cases then speak HTTP to the RS. No server
// internals are imported and no in-process handle is held, so a different
// implementation exposing the same endpoints is testable through this adapter
// unchanged.

import { createHash, randomBytes } from "node:crypto";
import type {
  BlobFixture,
  DeclarationOutcome,
  GrantRequest,
  IssuedGrant,
  MultiInstanceFixture,
  RefreshableGrant,
  SeededStream,
  SelectionOutcome,
  SelectionRequest,
  SourceDeclarationStream,
  SourceDeclarationSubmission,
  StagedApproval,
  TargetAdapter,
  TargetCapabilities,
  TargetReviewIdentity,
} from "../harness/adapter.ts";
import { describeRefusedStep, PreconditionFailed } from "../harness/adapter.ts";
import { frozenWindowMatches, returnedGrantStreams } from "../harness/grant-readback.ts";
import { requestCore } from "../harness/http.ts";
import type { CapturedRequest } from "../harness/http-evidence-shape.ts";
import type { Role } from "../requirements/catalog.ts";

export interface ReferenceAsConfig {
  /** Authorization server base URL, e.g. "http://127.0.0.1:4401". */
  readonly asUrl: string;
  readonly capabilities: TargetCapabilities;
  /** RFC 7591 initial access token the AS requires for client registration. */
  readonly dcrInitialAccessToken: string;
  /** Issuer inventory provisioned independently of protected resource metadata. */
  readonly expectedAuthorizationServers?: readonly string[] | null;
  /** A second subject, so cross-subject isolation (RS-12) is demonstrable. */
  readonly foreignSubjectId?: string;
  /**
   * Record ids the foreign subject's own store holds, per stream. The seeding
   * seeds only `subjectId`, so each listed stream is empty for the foreign
   * subject; an unlisted stream is unknown.
   */
  readonly foreignSubjectRecordIds?: Readonly<Record<string, readonly string[]>>;
  /** Credentials an RS uses at the introspection endpoint (RFC 7662 §2.1). */
  readonly introspectionCredentials?: { readonly clientId: string; readonly clientSecret: string };
  /** Query parameters this deployment requires on owner-token reads. */
  readonly ownerReadParams?: Readonly<Record<string, string>>;
  readonly reviewIdentity?: TargetReviewIdentity;
  readonly roles: readonly Role[];
  /** Resource server base URL, e.g. "http://127.0.0.1:4402". */
  readonly rsUrl: string;
  /** Source the seeded streams belong to. */
  readonly source: { readonly kind: "connector" | "provider_native"; readonly id: string };
  readonly streams: readonly SeededStream[];
  /** Subject the owner token and grants are scoped to. */
  readonly subjectId: string;
  readonly targetId: string;
  readonly targetVersion: string;
}

/**
 * One HTTP step of an arrangement. A refusal or an unreachable server throws
 * `PreconditionFailed` naming the step, status and body excerpt: the runner
 * reports the case as Not verified, so a step that did not happen can never be read
 * as a verdict on the target.
 */
async function step(name: string, send: () => Promise<Response>): Promise<Response> {
  let response: Response;
  try {
    response = await send();
  } catch (error) {
    throw new PreconditionFailed(`${name} could not reach the target.`, {
      cause: error,
    });
  }
  if (!response.ok) {
    throw new PreconditionFailed(await describeRefusedStep(name, response));
  }
  return response;
}

async function stepJson<T>(name: string, send: () => Promise<Response>): Promise<T> {
  return decodeStepJson(name, await step(name, send));
}

async function decodeStepJson<T>(name: string, response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    throw new PreconditionFailed(`${name} answered ${response.status} with a body that is not JSON`, { cause: error });
  }
}

function postForm(url: string, body: Record<string, string>): Promise<Response> {
  return fetch(url, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
}

function postJson(url: string, body: unknown, token?: string): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return fetch(url, { method: "POST", headers, body: JSON.stringify(body), redirect: "manual" });
}

/** A stream uses either a view or an explicit field selector. */
function selectionTerms(s: GrantRequest["streams"][number]): { view?: string; fields?: string[] } {
  if (s.view) {
    return { view: s.view };
  }
  return { fields: s.fields.length > 0 ? [...s.fields] : ["*"] };
}

const CALLBACK_URI = "http://127.0.0.1/conformance-callback";
/** Subject the reference AS assigns to an owner action taken without a session. */
const FANIN_OWNER_SUBJECT = "owner_local";
const DATA_ACCESS_TYPE = "https://pdpp.dev/data-access";

/** Parse a response body as JSON, or return null when it is not JSON. */
function parseJson(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function lowerCaseHeaders(response: Response): Record<string, string> {
  return Object.fromEntries([...response.headers].map(([k, v]) => [k.toLowerCase(), v]));
}

/**
 * The machine-readable error code of a JSON error body, when it carries one.
 * The token endpoint answers the RFC 6749 shape (`error` is the code); the PAR
 * and consent routes answer Core's envelope (`error.code`).
 */
function errorCodeOf(body: Record<string, unknown> | null): string | undefined {
  const error = body?.error;
  if (typeof error === "string") {
    return error;
  }
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" ? code : undefined;
}

/** A request that is plain enough to repeat down the OAuth route without changing its meaning. */
function isPlainRequest(wanted: GrantRequest): boolean {
  return (
    wanted.accessMode === undefined &&
    wanted.clientClaims === undefined &&
    wanted.purposeCode === undefined &&
    wanted.retention === undefined &&
    wanted.timeConstraint === undefined &&
    wanted.streams.every((s) => s.view === undefined)
  );
}

/** A staged OAuth authorization request: the pending consent and the PKCE secret that will redeem its code. */
interface OAuthStaged {
  readonly clientId: string;
  readonly requestUri: string;
  readonly verifier: string;
}

interface ApprovalRefusal {
  readonly errorCode?: string;
  readonly phase?: "approval";
  /** The approval request that drew this refusal, for the case that cites it. */
  readonly request?: CapturedRequest;
  readonly revisionField?: true;
  readonly status: number;
}

async function approvalRefusalOf(response: Response, request: CapturedRequest): Promise<ApprovalRefusal | undefined> {
  const refusalBody = parseJson(await response.text()) as {
    error?: { param?: unknown; message?: unknown } | string | null;
  } | null;
  const errorCode = errorCodeOf(refusalBody);
  if (response.status < 400 || response.status >= 500 || errorCode === undefined) {
    return undefined;
  }
  const detail = refusalBody?.error;
  // The pinned reference AS emits a specific stale-review diagnostic without
  // a structured param or dedicated error code.
  const revisionField =
    typeof detail === "object" &&
    detail !== null &&
    (detail.param === "approval_review_revision" ||
      (response.status === 400 &&
        errorCode === "invalid_request" &&
        detail.message === "Pending consent review is stale"));
  return {
    status: response.status,
    errorCode,
    phase: "approval",
    request,
    ...(revisionField && { revisionField: true }),
  };
}

export class ReferenceAsAdapter implements TargetAdapter {
  readonly targetId: string;
  readonly targetVersion: string;
  readonly roles: readonly Role[];
  readonly capabilities: TargetCapabilities;
  readonly expectedAuthorizationServers?: readonly string[] | null;
  readonly reviewIdentity?: TargetReviewIdentity;
  private readonly config: ReferenceAsConfig;
  private clientId: string | null = null;
  /** One device-flow client per subject: the AS binds a dynamic client to its first owner subject. */
  private readonly ownerClients = new Map<string, Promise<string>>();
  /** Streams each staged request resolved to, keyed by the handle `stageApproval` returned. */
  private readonly reviewedByHandle = new Map<string, unknown[]>();
  /** The review request sent for each staged request, and the status that answered it. */
  private readonly reviewExchanges = new Map<string, { readonly request: CapturedRequest; readonly status: number }>();
  private ownerBearer: Promise<string> | null = null;
  private blobFixtureOnce: Promise<BlobFixture> | null = null;
  private multiInstanceOnce: Promise<MultiInstanceFixture> | null = null;

  constructor(config: ReferenceAsConfig) {
    this.config = config;
    this.targetId = config.targetId;
    this.targetVersion = config.targetVersion;
    this.roles = config.roles;
    this.capabilities = config.capabilities;
    if (config.expectedAuthorizationServers !== undefined) {
      this.expectedAuthorizationServers = config.expectedAuthorizationServers;
    }
    if (config.reviewIdentity !== undefined) {
      this.reviewIdentity = config.reviewIdentity;
    }
  }

  /** Cases query the resource server; the AS is reached only by this adapter. */
  get baseUrl(): string {
    return this.config.rsUrl;
  }

  get ownerReadParams(): Readonly<Record<string, string>> | undefined {
    return this.config.ownerReadParams;
  }

  get authorizationServerUrl(): string {
    return this.config.asUrl;
  }

  get introspectionCredentials(): { readonly clientId: string; readonly clientSecret: string } | undefined {
    return this.config.introspectionCredentials;
  }

  /** RFC 7591 registration with the initial access token; returns the new client_id. */
  private async registerClient(name: string): Promise<string> {
    const registered = await stepJson<{ client_id?: string }>(`client registration (${name})`, () =>
      postJson(
        `${this.config.asUrl}/oauth/register`,
        { client_name: name, redirect_uris: ["http://127.0.0.1/conformance-callback"] },
        this.config.dcrInitialAccessToken
      )
    );
    if (!registered.client_id) {
      throw new PreconditionFailed(`client registration (${name}) returned no client_id`);
    }
    return registered.client_id;
  }

  async setup(): Promise<{ readonly streams: readonly SeededStream[] }> {
    // Register once per run. A fresh client each run keeps grants from earlier
    // runs from being reused, which would let a stale grant satisfy a case that
    // should have failed to obtain one.
    try {
      this.clientId = await this.registerClient("pdpp-conformance-suite");
    } catch (error) {
      throw new Error(
        `Client registration failed against ${this.config.asUrl}/oauth/register: ${error instanceof Error ? error.message : error}`,
        { cause: error }
      );
    }
    return { streams: this.config.streams };
  }

  async teardown(): Promise<void> {
    // The suite did not create this server and does not tear it down.
    await Promise.resolve();
  }

  /**
   * Obtain an owner token through the RFC 8628 device-code flow the reference
   * AS implements. Core leaves owner-token acquisition out of scope, so this is
   * deployment-specific by design and lives in the adapter rather than a case.
   *
   * The device-flow client is not pre-registered: the AS only knows clients
   * registered with the initial access token, so one is registered lazily per
   * subject and reused for every token this run mints for that subject.
   */
  private async mintOwnerToken(subjectId: string): Promise<string> {
    let pending = this.ownerClients.get(subjectId);
    if (!pending) {
      pending = this.registerClient(`pdpp-conformance-owner-${subjectId}`);
      this.ownerClients.set(subjectId, pending);
    }
    let clientId: string;
    try {
      clientId = await pending;
    } catch (error) {
      // Do not cache a failed registration: the next call retries it.
      this.ownerClients.delete(subjectId);
      throw error;
    }
    const device = await stepJson<{ device_code?: string; user_code?: string }>("owner device authorization", () =>
      postForm(`${this.config.asUrl}/oauth/device_authorization`, { client_id: clientId })
    );
    if (!(device.device_code && device.user_code)) {
      throw new PreconditionFailed("owner device authorization returned no device_code/user_code");
    }
    const userCode = device.user_code;
    await step("owner device approval", () =>
      postForm(`${this.config.asUrl}/device/approve`, { subject_id: subjectId, user_code: userCode })
    );
    const deviceCode = device.device_code;
    const token = await stepJson<{ access_token?: string }>("owner token redemption", () =>
      postForm(`${this.config.asUrl}/oauth/token`, {
        client_id: clientId,
        device_code: deviceCode,
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      })
    );
    if (!token.access_token) {
      throw new PreconditionFailed("owner token redemption returned no access_token");
    }
    return token.access_token;
  }

  /** The RFC 9396 `authorization_details` entry for a grant request. */
  private authorizationDetail(wanted: GrantRequest): Record<string, unknown> {
    return {
      type: DATA_ACCESS_TYPE,
      source: { id: this.config.source.id },
      purpose_code: wanted.purposeCode ?? "https://pdpp.dev/purpose/analytics",
      access_mode: wanted.accessMode ?? "continuous",
      ...(wanted.retention
        ? { retention: { max_duration: wanted.retention.maxDuration, on_expiry: wanted.retention.onExpiry } }
        : {}),
      ...(wanted.clientClaims ? { client_claims: wanted.clientClaims } : {}),
      streams: wanted.streams.map((s) => ({
        name: s.name,
        // Only pin fields when the case asked to narrow the projection;
        // otherwise let the AS resolve the full declared set, which is what
        // Section 9 item 4 requires it to do. A view is requested by name
        // instead of fields (they are mutually exclusive).
        ...selectionTerms(s),
        // The AS resolves the window against the stream's consent_time_field
        // (Core Section 5); the request carries only the bounds.
        ...(wanted.timeConstraint
          ? {
              time_range: {
                ...(wanted.timeConstraint.from ? { since: wanted.timeConstraint.from } : {}),
                ...(wanted.timeConstraint.to ? { until: wanted.timeConstraint.to } : {}),
              },
            }
          : {}),
      })),
    };
  }

  /**
   * Submit a selection request (PAR) and report the AS's answer without
   * approving it. The AS classifies refusals itself; this method only carries
   * the request and reads back the status and OAuth error code.
   */
  submitSelection(request: SelectionRequest): Promise<SelectionOutcome | null> {
    return this.sendSelection(request);
  }

  submitRetentionSelection(request: SelectionRequest, maxDuration: unknown): Promise<SelectionOutcome | null> {
    return this.sendSelection(request, { max_duration: maxDuration, on_expiry: "delete" });
  }

  private async sendSelection(
    request: SelectionRequest,
    retention?: Readonly<Record<string, unknown>>
  ): Promise<SelectionOutcome> {
    if (!this.clientId) {
      throw new PreconditionFailed("submitSelection called before setup() registered a client");
    }
    const detail: Record<string, unknown> = {
      type: DATA_ACCESS_TYPE,
      source: { id: this.config.source.id },
      purpose_code: request.purposeCode ?? "https://pdpp.dev/purpose/analytics",
      ...(request.purposeDescription === undefined ? {} : { purpose_description: request.purposeDescription }),
      ...(request.processingPermissions === undefined
        ? {}
        : { processing_permissions: [...request.processingPermissions] }),
      access_mode: "continuous",
      ...(retention === undefined ? {} : { retention }),
      ...(request.selectionPreset === undefined ? {} : { selection_preset: request.selectionPreset }),
      ...(request.streams === undefined
        ? {}
        : {
            streams: request.streams.map((s) => ({
              name: s.name,
              ...(s.fields === undefined ? {} : { fields: [...s.fields] }),
              ...(s.view === undefined ? {} : { view: s.view }),
              ...(request.timeRange ? { time_range: { ...request.timeRange } } : {}),
            })),
          }),
    };
    let response: Response;
    const sent = {
      method: "POST",
      url: `${this.config.asUrl}/oauth/par`,
      headerNames: ["content-type", "accept"],
    } as const;
    try {
      response = await fetch(sent.url, {
        method: sent.method,
        redirect: "manual",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          client_id: this.clientId,
          client_display: { name: "pdpp-conformance-suite" },
          authorization_details: [detail],
        }),
      });
    } catch (error) {
      throw new PreconditionFailed(
        `selection request could not reach the target: ${error instanceof Error ? error.message : error}`,
        { cause: error }
      );
    }
    const text = await response.text();
    const body = parseJson(text);
    const errorCode = errorCodeOf(body);
    return { status: response.status, body: text, request: sent, ...(errorCode === undefined ? {} : { errorCode }) };
  }

  private refreshableResult(clientId: string, body: Record<string, unknown> | null): RefreshableGrant | null {
    const accessToken = body?.access_token;
    const refreshToken = body?.refresh_token;
    if (typeof accessToken !== "string" || typeof refreshToken !== "string") {
      return null;
    }
    return {
      accessToken,
      refreshToken,
      tokenResponseBody: body,
      refresh: async (token) => {
        const response = await postForm(`${this.config.asUrl}/oauth/token`, {
          client_id: clientId,
          grant_type: "refresh_token",
          refresh_token: token,
        });
        const raw = parseJson(await response.text());
        if (!response.ok) {
          const errorCode = errorCodeOf(raw);
          return { refused: true, status: response.status, ...(errorCode && { errorCode }) };
        }
        // Keep the raw response for AS-32. When no replacement is returned,
        // preserve the presented token so AS-20 can detect a rotation failure.
        const next = this.refreshableResult(clientId, {
          ...raw,
          refresh_token: raw?.refresh_token ?? token,
        });
        return next && { ...next, tokenResponseBody: raw };
      },
    };
  }

  async issueRefreshableGrant(request: GrantRequest): Promise<RefreshableGrant | null> {
    const { clientId } = this;
    if (!(this.capabilities.refreshTokens && clientId)) {
      return null;
    }
    const staged = await this.stageApproval(request);
    const issued = staged ? await staged.approve(staged.reviewRevision) : null;
    const body = issued?.tokenResponseBody;
    return this.refreshableResult(
      clientId,
      body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null
    );
  }

  /**
   * Start an OAuth authorization-code request (RFC 6749 with PKCE) for a grant
   * request. Returns the pending consent, or the AS's refusal. A transport
   * failure is a `PreconditionFailed`, never a refusal.
   */
  private async startOAuthRequest(wanted: GrantRequest): Promise<OAuthStaged | ApprovalRefusal> {
    if (!this.clientId) {
      throw new PreconditionFailed("an OAuth request was started before setup() registered a client");
    }
    const { clientId } = this;
    const verifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: CALLBACK_URI,
      response_type: "code",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      state: randomBytes(8).toString("hex"),
      authorization_details: JSON.stringify([this.authorizationDetail(wanted)]),
    });
    let response: Response;
    try {
      response = await fetch(`${this.config.asUrl}/oauth/authorize?${query}`, { redirect: "manual" });
    } catch (error) {
      throw new PreconditionFailed(
        `OAuth authorization request could not reach the target: ${error instanceof Error ? error.message : error}`,
        { cause: error }
      );
    }
    const location = response.headers.get("location");
    const requestUri = location ? new URL(location, this.config.asUrl).searchParams.get("request_uri") : null;
    if (response.status === 302 && requestUri) {
      return { clientId, requestUri, verifier };
    }
    const errorCode = errorCodeOf(parseJson(await response.text()));
    if (response.status >= 400 && response.status < 500) {
      return { status: response.status, ...(errorCode === undefined ? {} : { errorCode }) };
    }
    throw new PreconditionFailed(`OAuth authorization request answered ${response.status} with no pending consent`);
  }

  /** Finalize the owner's review of a pending consent; the body is the AS's own review artifact. */
  private async reviewPending(
    requestUri: string,
    subjectId: string = this.config.subjectId
  ): Promise<
    | {
        readonly body: Record<string, unknown>;
        readonly revision: string | undefined;
        readonly exchange: { readonly request: CapturedRequest; readonly status: number };
      }
    | ApprovalRefusal
  > {
    const response = await postJson(`${this.config.asUrl}/consent/review`, {
      request_uri: requestUri,
      subject_id: subjectId,
    });
    const body = parseJson(await response.text());
    if (response.status >= 400 && response.status < 500 && response.status !== 429 && body) {
      const errorCode = errorCodeOf(body);
      if (errorCode !== undefined) {
        return { status: response.status, errorCode };
      }
    }
    const artifact = body?.approval_review;
    const review = typeof artifact === "object" && artifact !== null ? (artifact as Record<string, unknown>) : null;
    const client = review?.client;
    const subject = review?.subject;
    const hasReviewArtifact =
      review?.version === "reference.approval-review.v1" &&
      typeof client === "object" &&
      client !== null &&
      typeof (client as Record<string, unknown>).client_id === "string" &&
      (client as Record<string, unknown>).client_id !== "" &&
      typeof subject === "object" &&
      subject !== null &&
      typeof (subject as Record<string, unknown>).id === "string" &&
      (subject as Record<string, unknown>).id !== "" &&
      Array.isArray(review.resolved_streams) &&
      review.resolved_streams.length > 0 &&
      review.resolved_streams.every(
        (stream) =>
          typeof stream === "object" &&
          stream !== null &&
          typeof (stream as Record<string, unknown>).name === "string" &&
          (stream as Record<string, unknown>).name !== ""
      );
    if (!(response.ok && body && typeof body.approval_review_revision === "string" && hasReviewArtifact)) {
      throw new PreconditionFailed(`consent review answered ${response.status} without a decoded decision`);
    }
    const revision = body.approval_review_revision;
    return {
      body,
      revision: typeof revision === "string" ? revision : undefined,
      exchange: {
        request: {
          method: "POST",
          url: `${this.config.asUrl}/consent/review`,
          headerNames: ["content-type", "accept"],
        },
        status: response.status,
      },
    };
  }

  /** Redeem an authorization code at the token endpoint, keeping the whole response. */
  private async redeemCode(
    staged: OAuthStaged,
    code: string
  ): Promise<{
    readonly status: number;
    readonly headers: Record<string, string>;
    readonly body: Record<string, unknown> | null;
  }> {
    const response = await postForm(`${this.config.asUrl}/oauth/token`, {
      grant_type: "authorization_code",
      client_id: staged.clientId,
      code,
      redirect_uri: CALLBACK_URI,
      code_verifier: staged.verifier,
    });
    return {
      status: response.status,
      headers: lowerCaseHeaders(response),
      body: parseJson(await response.text()),
    };
  }

  /**
   * Approve a pending consent and redeem the resulting code. Keep the HTTP 200
   * response even when its body cannot supply a grant for later requests.
   */
  private async approveAndRedeem(
    staged: OAuthStaged,
    revision: string | undefined
  ): Promise<
    { readonly code: string; readonly grant: IssuedGrant | null; readonly tokenResponseBody: unknown } | ApprovalRefusal
  > {
    const response = await postJson(`${this.config.asUrl}/consent/approve`, {
      request_uri: staged.requestUri,
      ...(revision ? { approval_review_revision: revision } : {}),
    });
    const location = response.headers.get("location");
    const code = location ? new URL(location, this.config.asUrl).searchParams.get("code") : null;
    if (response.status !== 302 || !code) {
      const refusal = await approvalRefusalOf(response, {
        method: "POST",
        url: `${this.config.asUrl}/consent/approve`,
        headerNames: ["content-type", "accept"],
      });
      if (refusal) {
        return refusal;
      }
      throw new PreconditionFailed(`consent approval answered ${response.status} without an authorization code`);
    }
    const redeemed = await this.redeemCode(staged, code);
    if (redeemed.status !== 200) {
      const errorCode = errorCodeOf(redeemed.body);
      if (redeemed.status >= 400 && redeemed.status < 500 && errorCode !== undefined) {
        return { status: redeemed.status, errorCode };
      }
      throw new PreconditionFailed(
        `authorization-code redemption answered ${redeemed.status} without a decoded decision`
      );
    }
    if (redeemed.body === null) {
      throw new PreconditionFailed("authorization-code redemption answered 200 without a decoded response");
    }
    const tokenResponseBody = redeemed.body;
    const accessToken = redeemed.body.access_token;
    const details = Array.isArray(redeemed.body.authorization_details) ? redeemed.body.authorization_details : [];
    const [detail] = details as { type?: unknown; grant?: { grant_id?: unknown } }[];
    const resolvedGrant = detail?.type === DATA_ACCESS_TYPE ? detail.grant : undefined;
    // The legacy endpoint's separate grant_id remains usable for arranging
    // unrelated cases. The conformance cases still inspect the actual body.
    const nestedId = resolvedGrant?.grant_id;
    const grantId = typeof nestedId === "string" && nestedId.length > 0 ? nestedId : redeemed.body.grant_id;
    if (typeof accessToken !== "string" || !accessToken || typeof grantId !== "string" || !grantId) {
      return { code, grant: null, tokenResponseBody };
    }
    return {
      code,
      tokenResponseBody,
      grant: {
        grantId,
        accessToken,
        streams: returnedGrantStreams(resolvedGrant, grantId) ?? [],
        tokenResponseBody,
        tokenResponseHeaders: redeemed.headers,
        tokenRequest: {
          method: "POST",
          url: `${this.config.asUrl}/oauth/token`,
          headerNames: ["content-type"],
        },
        tokenResponseStatus: redeemed.status,
      },
    };
  }

  /**
   * Stage an authorization request short of approval. The artifact is the AS's
   * own review response, unreshaped. Returns null when the AS refuses the
   * request itself.
   */
  async stageApproval(request: GrantRequest): Promise<StagedApproval | null> {
    const started = await this.startOAuthRequest(request);
    if ("status" in started) {
      return null;
    }
    const reviewed = await this.reviewPending(started.requestUri);
    if ("status" in reviewed) {
      return null;
    }
    const resolvedStreams = (reviewed.body.approval_review as { resolved_streams?: unknown } | undefined)
      ?.resolved_streams;
    this.reviewedByHandle.set(started.requestUri, Array.isArray(resolvedStreams) ? resolvedStreams : []);
    this.reviewExchanges.set(started.requestUri, reviewed.exchange);

    let lastCode: string | null = null;
    let approvalConsumed = false;
    const approveWithTokenResponse = async (revision?: string) => {
      if (approvalConsumed) {
        return { grant: null };
      }
      approvalConsumed = true;
      const outcome = await this.approveAndRedeem(started, revision);
      if ("status" in outcome) {
        return {
          grant: null,
          ...(outcome.phase === "approval" &&
            outcome.errorCode && {
              approvalRefusal: {
                status: outcome.status,
                code: outcome.errorCode,
                ...(outcome.request && { request: outcome.request }),
                ...(outcome.revisionField && { revisionField: true as const }),
              },
            }),
        };
      }
      if (outcome.grant) {
        lastCode = outcome.code;
      }
      return { grant: outcome.grant, tokenResponseBody: outcome.tokenResponseBody };
    };
    const base = {
      handle: started.requestUri,
      issuanceBinding: "oauth-rar" as const,
      approvalArtifact: () => Promise.resolve(reviewed.body),
      approvalArtifactFormat: "reference-approval-review-v1" as const,
      requestClientId: started.clientId,
      approve: async (revision?: string) => (await approveWithTokenResponse(revision)).grant,
      approveWithTokenResponse,
      replayLastCode: async () => {
        if (lastCode === null) {
          return null;
        }
        const replayed = await this.redeemCode(started, lastCode);
        const errorCode = errorCodeOf(replayed.body);
        const accessToken = replayed.body?.access_token;
        return {
          status: replayed.status,
          ...(errorCode === undefined ? {} : { errorCode }),
          ...(typeof accessToken === "string" ? { accessToken } : {}),
        };
      },
    };
    return reviewed.revision === undefined ? base : { ...base, reviewRevision: reviewed.revision };
  }

  /** The review request this adapter sent for a staged request, and the status that answered it. */
  reviewExchange(handle: string): { readonly request: CapturedRequest; readonly status: number } | undefined {
    return this.reviewExchanges.get(handle);
  }

  /** The streams and fields the AS resolved for a staged request, from its own review. */
  reviewedStreams(handle: string): Promise<readonly { name: string; fields: readonly string[] }[] | null> {
    const resolved = this.reviewedByHandle.get(handle);
    if (!resolved) {
      return Promise.resolve(null);
    }
    return Promise.resolve(
      (resolved as { name?: unknown; fields?: unknown }[]).flatMap((s) =>
        typeof s.name === "string"
          ? [{ name: s.name, fields: Array.isArray(s.fields) ? (s.fields as string[]) : [] }]
          : []
      )
    );
  }

  /**
   * Drive the real consent journey to obtain a grant of the requested shape.
   *
   * PAR stages the selection request, the owner approves it, and the AS returns
   * the resolved grant with a bound token. Every refusal, and every requested
   * term the journey cannot carry or the AS did not resolve, throws
   * `PreconditionFailed`: the case then reports Not verified naming the step, and a
   * grant of a different shape never becomes a silent pass or fail.
   */
  async issueGrant(wanted: GrantRequest): Promise<IssuedGrant | null> {
    if (!this.clientId) {
      throw new PreconditionFailed("issueGrant called before setup() registered a client");
    }
    const { clientId } = this;
    const [stream] = wanted.streams;
    if (!stream) {
      return null;
    }
    const par = await stepJson<{ request_uri?: string }>("PAR (stage selection request)", () =>
      postJson(`${this.config.asUrl}/oauth/par`, {
        client_id: clientId,
        client_display: { name: "pdpp-conformance-suite" },
        authorization_details: [this.authorizationDetail(wanted)],
      })
    );
    if (!par.request_uri) {
      throw new PreconditionFailed("PAR (stage selection request) returned no request_uri");
    }
    const requestUri = par.request_uri;

    // Review binds the exact reviewed facts to a revision; the AS rejects an
    // approval that does not carry it (Section 9 item 15).
    const reviewed = await stepJson<{ approval_review_revision?: string; revision?: string }>("consent review", () =>
      postJson(`${this.config.asUrl}/consent/review`, { request_uri: requestUri, subject_id: this.config.subjectId })
    );
    const revision = reviewed.approval_review_revision ?? reviewed.revision;

    // Approval carries only the reviewed revision, never the selection choices
    // again: Section 9 item 15 binds the decision to the reviewed artifact, and
    // the AS rejects an approval that tries to restate it (including a repeated
    // subject_id, which the review step already fixed).
    const approvalUrl = `${this.config.asUrl}/consent/approve`;
    const approvalResponse = await step("consent approval", () =>
      postJson(approvalUrl, {
        request_uri: requestUri,
        ...(revision ? { approval_review_revision: revision } : {}),
      })
    );
    const approval = await decodeStepJson<{
      token?: string;
      grant_id?: string;
      grant?: { streams?: { name?: string; fields?: string[]; time_constraint?: unknown }[] };
    }>("consent approval", approvalResponse);
    if (!(approval.token && approval.grant_id)) {
      throw new PreconditionFailed("consent approval returned no token/grant_id");
    }
    if (approval.grant === undefined) {
      throw new PreconditionFailed("consent approval returned no resolved grant evidence");
    }

    // Report the fields the AS actually resolved, not the ones requested. A case
    // checking for projection leakage must compare against what was granted, or
    // it would measure its own request and never detect over-granting.
    if (
      wanted.timeConstraint &&
      wanted.streams.some(({ name }) => {
        const format = this.config.streams.find((configured) => configured.name === name)?.consentTimeFieldFormat;
        return (
          format === undefined ||
          !frozenWindowMatches(
            approval.grant,
            approval.grant_id as string,
            name,
            format,
            wanted.timeConstraint as NonNullable<GrantRequest["timeConstraint"]>
          )
        );
      })
    ) {
      throw new PreconditionFailed(
        "Consent approval resolved the grant without the requested time_constraint field, type and bounds."
      );
    }
    return {
      grantId: approval.grant_id,
      accessToken: approval.token,
      streams: returnedGrantStreams(approval.grant, approval.grant_id) ?? [],
      // Passed through only when the approval response carried a grant body.
      rawGrant: approval.grant,
      rawGrantExchange: {
        request: { method: "POST", url: approvalUrl, headerNames: ["content-type", "accept"] },
        status: approvalResponse.status,
      },
      ...(isPlainRequest(wanted) ? await this.tokenEndpointObservation(wanted) : {}),
    };
  }

  /**
   * What the token endpoint returned for a request of this shape.
   *
   * The consent-approval route that carries the grant artifact (`rawGrant`)
   * hands back the token itself, so it never touches the token endpoint. The
   * authorization-code route is the one that does. A single grant cannot take
   * both routes, so this repeats the SAME request down the code route and
   * reports that route's token response. It is evidence about the token
   * endpoint's behavior for this request shape, not about this grant's own
   * token; the grant it creates is discarded. Any step that does not complete
   * yields nothing, and the cases then Not verified rather than judge.
   */
  private async tokenEndpointObservation(
    wanted: GrantRequest
  ): Promise<{ tokenResponseBody?: unknown; tokenResponseHeaders?: Record<string, string> }> {
    try {
      const started = await this.startOAuthRequest(wanted);
      if ("status" in started) {
        return {};
      }
      const reviewed = await this.reviewPending(started.requestUri);
      if ("status" in reviewed) {
        return {};
      }
      const approved = await this.approveAndRedeem(started, reviewed.revision);
      if ("status" in approved || !approved.grant) {
        return {};
      }
      return {
        ...(approved.grant.tokenResponseBody === undefined
          ? {}
          : { tokenResponseBody: approved.grant.tokenResponseBody }),
        ...(approved.grant.tokenResponseHeaders === undefined
          ? {}
          : { tokenResponseHeaders: { ...approved.grant.tokenResponseHeaders } }),
      };
    } catch {
      return {};
    }
  }

  /** One owner bearer for the run's data arrangement (writes and blob staging). */
  private async arrangementToken(): Promise<string> {
    this.ownerBearer ??= this.mintOwnerToken(this.config.subjectId);
    try {
      return await this.ownerBearer;
    } catch (error) {
      this.ownerBearer = null;
      throw error;
    }
  }

  private connectorQuery(extra: Record<string, string> = {}): string {
    return new URLSearchParams({ connector_id: this.config.source.id, ...extra }).toString();
  }

  /** Upsert one record through the owner ingest route. */
  private async ingestRecord(stream: string, key: string, data: Record<string, unknown>): Promise<void> {
    const token = await this.arrangementToken();
    const line = JSON.stringify({ type: "RECORD", stream, key, data, emitted_at: new Date().toISOString() });
    const result = await stepJson<{ records_accepted?: number }>(`ingest of ${stream}/${key}`, () =>
      fetch(`${this.config.rsUrl}/v1/ingest/${encodeURIComponent(stream)}?${this.connectorQuery()}`, {
        method: "POST",
        headers: { "Content-Type": "application/x-ndjson", Authorization: `Bearer ${token}` },
        body: line,
      })
    );
    if (result.records_accepted !== 1) {
      throw new PreconditionFailed(`ingest of ${stream}/${key} accepted ${result.records_accepted ?? 0} records`);
    }
  }

  /**
   * Change one field of one record: read the record with the owner token, then
   * upsert it with that field replaced. Returns false when the target will not
   * take the write, so the dependent cases Not verified.
   */
  async writeRecordField(stream: string, recordId: string, field: string, value: unknown): Promise<boolean> {
    try {
      const token = await this.arrangementToken();
      const current = await requestCore(
        this.config.rsUrl,
        `/v1/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(recordId)}?${this.connectorQuery()}`,
        { token }
      );
      const data = (current.json as { data?: Record<string, unknown> } | undefined)?.data;
      if (current.status !== 200 || !data) {
        return false;
      }
      await this.ingestRecord(stream, recordId, { ...data, [field]: value });
      return true;
    } catch (error) {
      if (error instanceof PreconditionFailed) {
        return false;
      }
      throw error;
    }
  }

  /**
   * Store a blob and the record that references it, over the owner routes.
   * Two blobs are staged in two streams, so a grant over the first stream has a
   * real blob that no record it can read references.
   */
  blobFixture(): Promise<BlobFixture> {
    this.blobFixtureOnce ??= this.stageBlobFixture().catch((error: unknown) => {
      this.blobFixtureOnce = null;
      throw error;
    });
    return this.blobFixtureOnce;
  }

  private async stageBlob(stream: string, recordKey: string, bytes: Uint8Array, mimeType: string): Promise<string> {
    const token = await this.arrangementToken();
    const uploaded = await stepJson<{ blob_id?: string; mime_type?: string; sha256?: string; size_bytes?: number }>(
      `blob upload for ${stream}/${recordKey}`,
      () =>
        fetch(
          `${this.config.rsUrl}/v1/blobs?${this.connectorQuery({ stream, record_key: recordKey, json_path: "/blob_ref", mime_type: mimeType })}`,
          {
            method: "POST",
            headers: { "Content-Type": mimeType, Authorization: `Bearer ${token}` },
            body: Buffer.from(bytes),
          }
        )
    );
    if (!uploaded.blob_id) {
      throw new PreconditionFailed(`blob upload for ${stream}/${recordKey} returned no blob_id`);
    }
    await this.ingestRecord(stream, recordKey, {
      id: recordKey,
      name: recordKey,
      updated_at: "2026-03-01T00:00:00Z",
      blob_ref: {
        blob_id: uploaded.blob_id,
        mime_type: uploaded.mime_type ?? mimeType,
        size_bytes: uploaded.size_bytes ?? bytes.length,
        sha256: uploaded.sha256 ?? "",
      },
    });
    return uploaded.blob_id;
  }

  private async stageBlobFixture(): Promise<BlobFixture> {
    const mimeType = "application/octet-stream";
    const bytes = randomBytes(2048);
    const blobId = await this.stageBlob("conformance_attachments", "att_1", bytes, mimeType);
    const outOfGrantBlobId = await this.stageBlob(
      "conformance_private_attachments",
      "att_private_1",
      randomBytes(1024),
      mimeType
    );
    return {
      blobId,
      outOfGrantBlobId,
      mimeType,
      rawBytes: new Uint8Array(bytes),
      grantRequest: { streams: [{ name: "conformance_attachments", fields: ["id", "name", "blob_ref"] }] },
    };
  }

  reissueAgainstConsumedGrant(): ReturnType<NonNullable<TargetAdapter["reissueAgainstConsumedGrant"]>> {
    // The pinned deployment tests consumption inside issueToken. Its consent
    // HTTP API replays the approval transaction, which may stop before issuance.
    return Promise.resolve({
      kind: "inconclusive",
      detail: "The pinned reference HTTP API cannot isolate another access-token issuance against an existing grant.",
    });
  }

  /**
   * Arrange one grant over two connections of one connector.
   *
   * The reference AS lets the owner open several draft connections for a
   * connector whose declaration carries static-secret setup metadata. The boot
   * script registers such a connector (`conformance-fanin`); this hook opens two
   * drafts, ingests records into each, and asks for one grant whose stream lists
   * both instance handles.
   */
  issueMultiInstanceGrant(): Promise<MultiInstanceFixture> {
    this.multiInstanceOnce ??= this.arrangeMultiInstance().catch((error: unknown) => {
      this.multiInstanceOnce = null;
      throw error;
    });
    return this.multiInstanceOnce;
  }

  private async arrangeMultiInstance(): Promise<MultiInstanceFixture> {
    const connectorId = "conformance-fanin";
    const stream = "conformance_items";
    // A draft connection opened without an owner session belongs to the
    // deployment's open-owner subject, so the whole arrangement runs as it.
    const token = await this.mintOwnerToken(FANIN_OWNER_SUBJECT);
    const first = await this.openDraft(connectorId, token);
    const second = await this.openDraft(connectorId, token);
    const instanceIds = [first, second];
    const seeded = await Promise.all(
      instanceIds.map((instanceId, index) => this.seedFanInInstance(connectorId, stream, instanceId, index, token))
    );
    const grant = await this.approveFanInGrant(connectorId, stream, instanceIds);
    const sortField =
      (grant.rawGrant as { streams?: { name?: string; sort_field?: string }[] } | undefined)?.streams?.find(
        (entry) => entry.name === stream
      )?.sort_field ?? null;
    return { stream, cursorField: "seen_at", sortField, instanceIds, records: seeded.flat(), grant };
  }

  private async openDraft(connectorId: string, token: string): Promise<string> {
    const draft = await stepJson<{ connector_instance_id?: string }>("draft connection", () =>
      postJson(`${this.config.asUrl}/_ref/connectors/${connectorId}/draft-connection`, {}, token)
    );
    if (!draft.connector_instance_id) {
      throw new PreconditionFailed("draft connection returned no connector_instance_id");
    }
    return draft.connector_instance_id;
  }

  /**
   * Ingest 70 records into one instance. Instance 0 steps its cursor by 2
   * minutes and instance 1 by 3, so values interleave and coincide every sixth
   * minute. Every ninth record has no cursor value: null on instance 0, absent
   * on instance 1.
   */
  private async seedFanInInstance(
    connectorId: string,
    stream: string,
    instanceId: string,
    index: number,
    token: string
  ): Promise<{ id: string; instanceId: string; cursor: string | null }[]> {
    const base = Date.parse("2026-03-01T00:00:00Z");
    const records: { id: string; instanceId: string; cursor: string | null }[] = [];
    const lines: string[] = [];
    for (let n = 0; n < 70; n += 1) {
      const id = `${index === 0 ? "a" : "b"}${String(n).padStart(3, "0")}`;
      const cursor = n % 9 === 4 ? null : new Date(base + n * (2 + index) * 60_000).toISOString().replace(".000Z", "Z");
      records.push({ id, instanceId, cursor });
      const data: Record<string, unknown> = { id, name: id };
      if (cursor !== null) {
        data.seen_at = cursor;
      } else if (index === 0) {
        data.seen_at = null;
      }
      lines.push(JSON.stringify({ type: "RECORD", stream, key: id, data, emitted_at: new Date(base).toISOString() }));
    }
    const ingested = await stepJson<{ records_accepted?: number }>(`ingest into ${instanceId}`, () =>
      fetch(
        `${this.config.rsUrl}/v1/ingest/${stream}?${new URLSearchParams({ connector_id: connectorId, connector_instance_id: instanceId })}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/x-ndjson", Authorization: `Bearer ${token}` },
          body: lines.join("\n"),
        }
      )
    );
    if (ingested.records_accepted !== lines.length) {
      throw new PreconditionFailed(
        `ingest into ${instanceId} accepted ${ingested.records_accepted ?? 0} of ${lines.length}`
      );
    }
    return records;
  }

  /** PAR, review and approve one grant whose stream lists every instance handle. */
  private async approveFanInGrant(connectorId: string, stream: string, instanceIds: string[]): Promise<IssuedGrant> {
    const { clientId } = this;
    if (!clientId) {
      throw new PreconditionFailed("issueMultiInstanceGrant called before setup() registered a client");
    }
    const par = await stepJson<{ request_uri?: string }>("PAR (fan-in selection request)", () =>
      postJson(`${this.config.asUrl}/oauth/par`, {
        client_id: clientId,
        client_display: { name: "pdpp-conformance-suite" },
        authorization_details: [
          {
            type: DATA_ACCESS_TYPE,
            source: { id: `https://registry.pdpp.dev/connectors/${connectorId}` },
            purpose_code: "https://pdpp.dev/purpose/analytics",
            access_mode: "continuous",
            streams: [{ name: stream, instance_ids: instanceIds }],
          },
        ],
      })
    );
    if (!par.request_uri) {
      throw new PreconditionFailed("PAR (fan-in selection request) returned no request_uri");
    }
    const requestUri = par.request_uri;
    const reviewed = await this.reviewPending(requestUri, FANIN_OWNER_SUBJECT);
    if ("status" in reviewed) {
      throw new PreconditionFailed(
        `fan-in consent review was refused: HTTP ${reviewed.status} ${reviewed.errorCode ?? ""}`
      );
    }
    const approval = await stepJson<{
      token?: string;
      grant_id?: string;
      grant?: { streams?: { name?: string; fields?: string[]; instance_ids?: string[] }[] };
    }>("fan-in consent approval", () =>
      postJson(`${this.config.asUrl}/consent/approve`, {
        request_uri: requestUri,
        ...(reviewed.revision ? { approval_review_revision: reviewed.revision } : {}),
      })
    );
    if (!(approval.token && approval.grant_id)) {
      throw new PreconditionFailed("fan-in consent approval returned no token/grant_id");
    }
    const granted = approval.grant?.streams?.find((s) => s.name === stream);
    if (!instanceIds.every((id) => granted?.instance_ids?.includes(id))) {
      throw new PreconditionFailed(
        `the grant does not list both instance handles (it lists ${JSON.stringify(granted?.instance_ids ?? [])}), so fan-in cannot be isolated`
      );
    }
    return {
      grantId: approval.grant_id,
      accessToken: approval.token,
      rawGrant: approval.grant,
      streams: [{ name: stream, fields: [...(granted?.fields ?? [])] }],
    };
  }

  /**
   * Offer a source declaration by registering it as a connector manifest
   * (`POST /connectors`), which is the reference AS's only onboarding route.
   * Registration creates no grant and approves nothing.
   *
   * What the manifest language cannot express is not simulated: a
   * `provider_native` source (the manifest has no source kind) and per-field
   * blob `mime_type` values (the manifest declares no media type) return null,
   * so the cases that need them report Not verified naming this hook.
   */
  async submitDeclaration(declaration: SourceDeclarationSubmission): Promise<DeclarationOutcome | null> {
    if (declaration.source.kind !== "connector") {
      return null;
    }
    const connectorKey = `conformance-${createHash("sha256").update(declaration.source.id).digest("hex").slice(0, 16)}`;
    const manifest = {
      protocol_version: "0.1.0",
      connector_id: connectorKey,
      connector_key: connectorKey,
      manifest_uri: declaration.source.id,
      version: declaration.declarationVersion,
      display_name: connectorKey,
      runtime_requirements: { bindings: { network: { required: true } } },
      capabilities: { human_interaction: ["credentials"] },
      streams: declaration.streams.map((stream) => this.manifestStream(stream)),
      ...(declaration.selectionPresets
        ? {
            profiles: declaration.selectionPresets.map((preset) => ({
              id: preset.name,
              label: preset.name,
              streams: preset.streams.map((name) => ({ name, fields: ["*"] })),
            })),
          }
        : {}),
    };
    let response: Response;
    try {
      response = await postJson(`${this.config.asUrl}/connectors`, manifest);
    } catch (error) {
      throw new PreconditionFailed(
        `declaration could not reach the target: ${error instanceof Error ? error.message : error}`,
        { cause: error }
      );
    }
    const text = await response.text();
    const errorCode = errorCodeOf(parseJson(text));
    // A 5xx that names a declaration defect is still the AS's decision about the
    // document; one with no structured code is a broken run, not a refusal.
    if (response.status >= 500 && errorCode === undefined) {
      throw new PreconditionFailed(`declaration registration answered HTTP ${response.status} without a decision`);
    }
    // Read back what the AS holds after the call, refused or not: a refused
    // equivocation must leave the earlier content in place (clause 5.8-4).
    const retained = await this.retainedDeclaration(connectorKey);
    // The reference endpoint's positive registration envelope names the
    // registered connector. Its operator readback only lists stream names and
    // cannot prove that this submitted document was retained.
    const body = parseJson(text);
    const positive = body?.connector_id === connectorKey && body?.connector_key === connectorKey;
    const accepted = response.status === 201 && positive && errorCode === undefined;
    return {
      accepted,
      ...(accepted && { decisionSource: "decoded-admission" as const }),
      status: response.status,
      body: text,
      request: { method: "POST", url: `${this.config.asUrl}/connectors`, headerNames: ["content-type", "accept"] },
      ...(errorCode === undefined ? {} : { errorCode }),
      ...(retained === null ? {} : { retainedContent: retained }),
    };
  }

  /** A declaration stream as a manifest stream: the offered schema, else string fields. */
  private manifestStream(stream: SourceDeclarationStream): Record<string, unknown> {
    const timestamps = new Set([stream.cursorField, stream.consentTimeField]);
    const schema = stream.schema ?? {
      type: "object",
      properties: Object.fromEntries(
        stream.fields.map((f) => [f, timestamps.has(f) ? { type: "string", format: "date-time" } : { type: "string" }])
      ),
      required: stream.primaryKey ? [...stream.primaryKey] : [],
    };
    return {
      name: stream.name,
      description: stream.name,
      semantics: "mutable_state",
      schema,
      primary_key: stream.primaryKey ? [...stream.primaryKey] : ["id"],
      ...(stream.cursorField === undefined ? {} : { cursor_field: stream.cursorField }),
      ...(stream.consentTimeField === undefined ? {} : { consent_time_field: stream.consentTimeField }),
      selection: { fields: true, resources: true },
      coverage_strategy: "full_inventory",
      freshness_strategy: "manual_as_of",
      incremental: true,
    };
  }

  /** The streams and fields the AS now holds for a connector, read back from its detail route. */
  private async retainedDeclaration(connectorKey: string): Promise<SourceDeclarationStream[] | null> {
    try {
      const response = await fetch(`${this.config.asUrl}/connectors/${encodeURIComponent(connectorKey)}`);
      const body = parseJson(await response.text());
      const streams = (body?.streams ?? (body?.manifest as { streams?: unknown } | undefined)?.streams) as
        | { name?: string; schema?: { properties?: Record<string, unknown> } }[]
        | undefined;
      if (!(response.ok && Array.isArray(streams))) {
        return null;
      }
      return streams.flatMap((s) =>
        typeof s.name === "string" ? [{ name: s.name, fields: Object.keys(s.schema?.properties ?? {}) }] : []
      );
    } catch {
      return null;
    }
  }

  /**
   * Revoke with an owner bearer (the route accepts the owner, or the client
   * whose grant it is). A refused revoke throws, so the revocation cases read Not verified
   * instead of judging a grant that was never revoked.
   */
  async revokeGrant(grantId: string): Promise<void> {
    const ownerToken = await this.mintOwnerToken(this.config.subjectId);
    await step(`revoke grant ${grantId}`, () =>
      fetch(`${this.config.asUrl}/grants/${encodeURIComponent(grantId)}/revoke`, {
        method: "POST",
        redirect: "manual",
        headers: { Authorization: `Bearer ${ownerToken}` },
      })
    );
  }

  async ownerToken(): Promise<string | null> {
    return await this.mintOwnerToken(this.config.subjectId);
  }

  foreignSubjectRecordIds(stream: string): Promise<readonly string[] | null> {
    return Promise.resolve(this.config.foreignSubjectRecordIds?.[stream] ?? null);
  }

  async foreignSubjectOwnerToken(): Promise<string | null> {
    if (!this.config.foreignSubjectId) {
      return null;
    }
    return await this.mintOwnerToken(this.config.foreignSubjectId);
  }
}
