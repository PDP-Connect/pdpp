// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The client-under-test seam. Unlike TargetAdapter, this contract puts the
// suite on the server side of a small fixture and observes the requests the
// client sends to it. The fixture is deliberately part of the contract: a
// client case must say which server response made its next request meaningful.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer, request as httpRequest } from "node:http";
import type { BrokerModel } from "../report/result.ts";
import type { ClientFixtureRegistration } from "./client-authentication.ts";
import { fixtureRequestClientId, selectRegisteredClient } from "./client-authentication.ts";
import type { ClientFixtureReport } from "./client-grants.ts";
import type { OpenIssuerBoundClient } from "./client-issuer.ts";
import type { ClientFixtureAuthorizationOptions } from "./client-oauth.ts";
import { createFixtureAuthorization, createFixtureAuthorizationPool, FIXTURE_AS_PATHS, FIXTURE_SELECTION } from "./client-oauth.ts";
import type { AuthorizationResultSource, OpenDiscoveredReader, OpenRecordReader } from "./client-record-reader.ts";
import type { ClientFixtureBlob, ClientFixtureRecord } from "./client-resources.ts";
import {
  createFixtureResources,
  RESOURCE_METADATA_PATH,
  rejectBearer,
  resourceError,
  resourcePath,
  selectResourceVersion,
} from "./client-resources.ts";
import type { ClientFixtureApproval, ClientFixtureSource, Disposition, FixtureGrant } from "./client-selection.ts";
import { DEFAULT_SOURCES, LIFECYCLE_RECOVERY } from "./client-selection.ts";
import type { TokenLifecycleStandIn } from "./families/tokens.ts";
import { TOKEN_LIFECYCLE_MEMORY_LIMIT } from "./families/tokens.ts";
import { grantSchemaViolations } from "./grant-schema.ts";
import type { HeldDataDeployment } from "./held-data-deployment.ts";
import type { HeldDataPassThrough } from "./held-data-pass-through.ts";
import type { LifecycleWireTrace } from "./lifecycle-wire-trace.ts";
import { closeLoopback, listenLoopback, resetLoopbackConnections } from "./loopback.ts";
import type { ObserveLegacyTraining } from "./processing-profile.ts";
import type { DirectReadHistory } from "./standins/owner-direct-history.ts";
import { openStandInOwnerLifecycle } from "./standins/owner-lifecycle-adapter.ts";
import type { OwnerLifecycleFault } from "./standins/owner-lifecycle-faults.ts";
import { ownerLifecycleRoutes } from "./standins/owner-lifecycle-routes.ts";

const DEFAULT_QUERY_BASE = "/v1";
/** The owner the stand-in introspects: one source with two connections, listed apart from the introspection answer. */
const STAND_IN_OWNER = {
  token: "stand-in-owner-token",
  subjectId: "stand-in-owner-subject",
  sourceId: "stand-in-owner-source",
  connectionIds: ["stand-in-connection-a", "stand-in-connection-b"],
} as const;
const MAX_REQUEST_BODY_BYTES = 1024 * 1024;
const MAX_REQUEST_LOG_ENTRIES = 4096;
const BEARER = /^Bearer (?<token>[^\s]+)$/iu;

/** Controlled RFC 9728 discovery for the resource this fixture serves. */
export interface ClientFixtureDiscovery {
  /** Members merged over the baseline document. A member set to undefined is omitted. */
  readonly metadata?: Readonly<Record<string, unknown>>;
  /** PDPP-Version header on the metadata response; null omits it. Defaults to null. */
  readonly metadataVersion?: string | null;
  /** Path the Core record endpoints extend. Defaults to /v1; set a version-looking path to test inference. */
  readonly queryBase?: string;
}

/** Replacement AS metadata for the next authorization discovery. */
export interface ClientFixtureAuthorizationMetadata {
  /** Replaces authorization_details_types_supported; null omits the member. */
  readonly detailTypes?: readonly string[] | null;
  /** Additional members, for example an undeclared capability. */
  readonly extra?: Readonly<Record<string, unknown>>;
}

export type ClientSelection = Readonly<Record<string, unknown>>;

/** Broker actions captured in order at the broker, scoped to the source AS. */
export type AuthorizationBrokerExchange = { readonly issuer: string } & (
  | { readonly kind: "metadata"; readonly supportsDataAccess: boolean }
  | { readonly kind: "forward" }
);

export interface ClientRequest {
  /** Form fields with the last value of each repeated key. Judge repeated keys from `rawBody`. */
  readonly body?: unknown;
  readonly headers: Readonly<Record<string, string>>;
  readonly method: string;
  readonly path: string;
  /** URI issued in the response to this captured PAR submission. */
  readonly pushedRequestUri?: string;
  readonly query: Readonly<Record<string, string>>;
  /** Query as received, retaining repeated parameters. */
  readonly queryString?: string;
  /** Request body as received, retaining repeated form keys in order. */
  readonly rawBody?: string;
  /** Milliseconds on the suite's monotonic clock when the peer received this request. */
  readonly receivedAtMs?: number;
  /** Milliseconds on the same clock when the peer finished writing the response. */
  readonly respondedAtMs?: number;
  /** The loopback peer finished writing this response. An uncompleted exchange has no status. */
  readonly responseStatus?: number;
  /**
   * Shape of the response's PDPP-Version header, never its value: exactly the
   * 0.1 identifier, absent, repeated, or some other single value.
   */
  readonly responseVersion?: "0.1" | "absent" | "other" | "repeated";
  /** How many `PDPP-Version` field lines the request carried in its header section. */
  readonly versionFieldLines?: number;
  /** Whether the request carried a `PDPP-Version` field in its trailer section. */
  readonly versionInTrailer?: boolean;
}

/** One peer session whose captured exchanges a running client case consumed. */
export interface CapturedClientSession {
  readonly requests: () => readonly ClientRequest[];
}

const captureScope = new AsyncLocalStorage<CapturedClientSession[]>();
const localReadbacks = new AsyncLocalStorage<string[]>();

export async function captureClientLocalReadbacks<T>(run: () => Promise<T>) {
  const observations: string[] = [];
  const result = await localReadbacks.run(observations, run);
  return { result, observations };
}

/** Adapter-authored, sanitized local evidence; does not participate in a case oracle. */
export function registerClientLocalReadback(observation: string): void {
  localReadbacks.getStore()?.push(observation);
}

/**
 * Register a peer session created while a client case runs, so the case's
 * verdict can carry the exchanges it consumed as observed evidence. Outside a
 * capture scope this is a no-op: arranging a client is not an observation.
 */
export function registerCapturedClientSession(requests: () => readonly ClientRequest[]): void {
  captureScope.getStore()?.push({ requests });
}

/**
 * Run one client case and collect every peer session it consumed: the direct
 * fixture the caller registers, plus each fixture or issuer the case itself
 * starts. Sessions from a nested capture belong to the outer case too, so a
 * nested scope reuses the outer registry and reports only its own slice.
 */
export async function captureClientSessions<T>(
  run: () => Promise<T>
): Promise<{ readonly result: T; readonly sessions: readonly CapturedClientSession[] }> {
  const existing = captureScope.getStore();
  if (existing) {
    const start = existing.length;
    const result = await run();
    return { result, sessions: existing.slice(start) };
  }
  const sessions: CapturedClientSession[] = [];
  const result = await captureScope.run(sessions, run);
  return { result, sessions };
}

/**
 * Cursor values a scripted page issued, keyed by the captured exchange that
 * carried them. The values stay inside the harness: evidence may state that
 * a later request forwarded an issued value unchanged, never the value.
 */
const issuedTokens = new WeakMap<ClientRequest, { cursor?: string; changesSince?: string }>();

export function recordIssuedTokens(
  request: ClientRequest,
  issued: { readonly cursor?: string | undefined; readonly changesSince?: string | undefined }
): void {
  if (issued.cursor !== undefined || issued.changesSince !== undefined) {
    issuedTokens.set(request, {
      ...(issued.cursor === undefined ? {} : { cursor: issued.cursor }),
      ...(issued.changesSince === undefined ? {} : { changesSince: issued.changesSince }),
    });
  }
}

/** Whether `value` is exactly a token of this kind an earlier captured page issued. */
export function issuedTokenMatches(
  requests: readonly ClientRequest[],
  kind: "cursor" | "changesSince",
  value: string
): boolean {
  return requests.some((request) => issuedTokens.get(request)?.[kind] === value);
}

/** Carry issued-token facts across the immutable replacement of a captured exchange. */
export function transferIssuedTokens(from: ClientRequest, to: ClientRequest): void {
  const issued = issuedTokens.get(from);
  if (issued) {
    issuedTokens.set(to, issued);
  }
}

/** Classify a finished response's PDPP-Version header without copying its value. */
export function responseVersionShape(
  value: string | string[] | number | undefined
): NonNullable<ClientRequest["responseVersion"]> {
  if (value === undefined) {
    return "absent";
  }
  if (Array.isArray(value)) {
    return value.length === 1 && value[0] === "0.1" ? "0.1" : "repeated";
  }
  if (value === "0.1") {
    return "0.1";
  }
  return typeof value === "string" && value.includes(",") ? "repeated" : "other";
}

export interface ClientActionResult {
  readonly errorCode?: unknown;
  readonly errorType?: unknown;
  readonly ok: boolean;
  /** Record identities decoded from a successful page, when the adapter observes them. */
  readonly recordIds?: readonly string[];
  /**
   * The selection member the client refused at its own interface before it sent anything to the peer, when it says so.
   * A refusal that names no member says nothing about why the client stopped.
   */
  readonly refusedMember?: string;
  readonly sourceKindRead?: string;
  readonly status: number;
}

/** The copy a client keeps for one returned record; each defect is one way to break Core line 410. */
export function keptCopy(defects: ReadonlySet<string>, previous: SyncRecord | undefined, row: SyncRecord): SyncRecord {
  if (defects.has("merge-sync-records") && previous && "data" in previous && "data" in row) {
    return { ...row, data: { ...previous.data, ...row.data } };
  }
  return defects.has("drop-null-fields") ? withoutNullFields(row) : row;
}

/** A copy that omits fields whose value is null: the defect Core line 410's null half forbids. */
export function withoutNullFields(row: SyncRecord): SyncRecord {
  return "data" in row
    ? { ...row, data: Object.fromEntries(Object.entries(row.data).filter(([, value]) => value !== null)) }
    : row;
}

export type SyncRecord = { readonly id: string; readonly instance_id: string } & (
  | { readonly data: Readonly<Record<string, unknown>> }
  | { readonly deleted: true }
);

export interface ClientFixturePage {
  /** Harmless response extension at the list envelope level. */
  readonly extraMembers?: Readonly<Record<string, unknown>>;
  readonly hasMore?: boolean;
  readonly kind: "page";
  readonly nextChangesSince?: string;
  readonly nextCursor?: string;
  readonly records?: readonly SyncRecord[];
  /** undefined selects 0.1, null omits the response field. */
  readonly version?: string | readonly string[] | null;
}

export type ClientFixtureResponse =
  | ClientFixturePage
  | { readonly kind: "paginated-session"; readonly first: ClientFixturePage; readonly terminal: ClientFixturePage }
  | {
      /** Answer without a body, so there is no structured error at all. */
      readonly bodyless?: true;
      readonly challenge?: string;
      readonly code: unknown;
      /** Further response headers, for example `Retry-After`. */
      readonly headers?: Readonly<Record<string, string>>;
      readonly kind: "error";
      /** The human-readable `message` of the structured error. Defaults to a fixed sentence. */
      readonly message?: string;
      readonly status: number;
      readonly type?: unknown;
    }
  | {
      /**
       * Answer the first read with a redirect status and a `Location` naming the same route, then serve `target`
       * to the request that follows it. The structured error in the body, when there is one, is the controlled variable.
       */
      readonly bodyless?: true;
      readonly code?: unknown;
      readonly kind: "redirect";
      readonly status: number;
      readonly target?: ClientFixturePage;
      readonly type?: unknown;
    }
  | {
      readonly expiredCursor: string;
      readonly kind: "expired-cursor";
    };

export interface ClientFixture {
  readonly accessToken?: string;
  close: () => Promise<void>;
  readonly configure: (response: ClientFixtureResponse) => void;
  /** Replace the AS metadata this fixture serves. Absent when the fixture cannot vary it. */
  readonly configureAuthorizationServer?: (metadata: ClientFixtureAuthorizationMetadata) => void;
  /**
   * Make the AS issue every grant with this `source.kind` (its sources are declared with it), or with each source's own
   * kind again when `undefined`. Absent when the fixture cannot vary it.
   */
  readonly configureSourceKind?: (kind: string | undefined) => void;
  readonly issuedAuthorizations?: () => readonly {
    readonly selection: ClientSelection;
    readonly grant?: FixtureGrant;
    readonly accessToken: string;
    /** Null means the observed response contained no refresh token; absent means it was not captured. */
    readonly refreshToken?: string | null;
  }[];
  /** Whether the fixture served the configured successful refresh response. */
  readonly issuedRefresh?: () => boolean;
  readonly requestLog: () => readonly ClientRequest[];
  readonly url: string;
}

export interface ClientFixtureOptions extends ClientFixtureAuthorizationOptions {
  /** The legacy reference stand-in can request an empty-body seed; real kit sessions disable it. */
  readonly allowSeedBootstrap?: boolean;
  readonly alternateResourceContract?: () => import("./client-resources.ts").FixtureAlternateContract | undefined;
  readonly blobs?: readonly ClientFixtureBlob[];
  readonly directReadHistory?: DirectReadHistory;
  readonly ownerHistoryToken?: string;
  readonly records?: readonly ClientFixtureRecord[];
  readonly secondLifecycleClient?: ClientFixtureRegistration;
  readonly syncHistory?: import("./fixture-sync-history.ts").FixtureSyncHistory;
}

export interface ClientFixtureFault {
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  readonly status: number;
}

export interface CoreClientFixture extends ClientFixture {
  /** Install the session kit's exact registration before any authorization is issued. */
  readonly registerSessionClient: (client: ClientFixtureRegistration) => void;
  readonly registerSessionClients: (clients: readonly ClientFixtureRegistration[]) => void;
  /** Register an additional test client on the owner-history stand-in, without replacing its grants. */
  readonly registerOwnerHistoryClient?: (client: ClientFixtureRegistration) => void;
  /** Return an override for a recorded exchange, or leave it to the peer. */
  readonly configureFault: (
    fault?: (request: ClientRequest) => ClientFixtureFault | undefined | Promise<ClientFixtureFault | undefined>
  ) => void;
  readonly configureOwner: (approval: ClientFixtureApproval) => void;
  readonly disableLifecycleToken: (token: string) => void;
  readonly endGrant: (grantId: string, disposition: Disposition) => void;
  readonly issuedAuthorizations: () => readonly {
    readonly selection: ClientSelection;
    readonly grant: FixtureGrant;
    readonly accessToken: string;
    readonly refreshToken?: string | null;
  }[];
  readonly lifecycleReports: () => readonly ClientFixtureReport[];
  readonly reopenOwnerInstructions: () => void;
  readonly replaceRecords: (records: readonly ClientFixtureRecord[]) => void;
  readonly replaceSource: (source: ClientFixtureSource) => void;
  readonly tokenLifecycle: TokenLifecycleStandIn & {
    readonly ownerLifecycleFault: (fault?: OwnerLifecycleFault) => void;
  };
}

export type { ClientFixtureRegistration } from "./client-authentication.ts";
export type { ClientFixtureBlob, ClientFixtureRecord } from "./client-resources.ts";
export type {
  ClientFixtureApproval,
  ClientFixtureOwnerChoice,
  ClientFixtureSource,
  ClientFixtureStream,
  FixtureGrant,
} from "./client-selection.ts";

/**
 * The smallest client surface the conformance cases need.
 *
 * `requestLog` is the primary observation. The action results carry only the
 * HTTP outcome and grant provenance needed by cases; they do not expose
 * client internals.
 */
export interface ClientDisconnectCapture {
  /** UI controls observed before the owner interacted, not settings returned by configuration. */
  readonly choices: readonly { readonly choice: "keep" | "delete"; readonly selected: boolean }[];
  /** Consequences independently decoded from what the flow actually displayed before any choice. */
  readonly heldDataConsequences?: { readonly keep?: "retained"; readonly delete?: "deleted" } | null;
  /** Outcome of trying each branch in a separate fresh, equivalent flow; absent is unobserved. */
  readonly submittedChoices?: {
    readonly keep?: boolean;
    readonly delete?: boolean;
    /** Result of independently trying to proceed without either disposition selected. */
    readonly none?: "blocked" | "defaulted";
  };
}

/** The Core resource-server operations beyond the ordinary list-records read that a client can offer. */
export type CoreOperationName = "listStreams" | "readBlob" | "readBlobSize" | "readRecord" | "readStreamMetadata";

/**
 * The Core resource-server operations beyond the ordinary list-records read that a client's application can invoke
 * with its client token. An operation the client does not offer is left out; the case that needs it names it.
 * The owner-authenticated record deletion is not a client operation.
 */
export interface ClientCoreOperations {
  /** `GET` of the stream list. */
  readonly listStreams?: () => Promise<ClientActionResult>;
  /** `GET` of one blob by identifier. */
  readonly readBlob?: (blobId: string, instanceId: string) => Promise<ClientActionResult>;
  /** `HEAD` of one blob, the size check. */
  readonly readBlobSize?: (blobId: string, instanceId: string) => Promise<ClientActionResult>;
  /** `GET` of one record by stream, identifier and instance. */
  readonly readRecord?: (stream: string, id: string, instanceId: string) => Promise<ClientActionResult>;
  /** `GET` of one stream's metadata. */
  readonly readStreamMetadata?: (stream: string) => Promise<ClientActionResult>;
  /**
   * Operations this client's application cannot invoke at all, each with the reason, so that a case about an operation
   * the client does not carry out is not left asking for one it has no route for. A client that offers an operation
   * does not list it here. The declaration narrows what a case needs; it is never an observation.
   */
  readonly unoffered?: Readonly<Partial<Record<CoreOperationName, string>>>;
}

/** How a client's action results relate to the peer's statuses, for a client that keeps some and rewrites others. */
export interface PeerOutcomeMapping {
  /**
   * The status a result carries when the peer answered `peerStatus`, or undefined when the result's status is not
   * a function of that status alone (for example a refusal the client settles through another request first).
   */
  readonly status: (peerStatus: number) => number | undefined;
}

export interface ClientUnderTest {
  /**
   * Everything this client's application-facing surface has returned since it was opened, as text, for a scan for
   * credentials it must keep. Absent when the client's application output cannot be captured.
   */
  readonly appFacingOutput?: () => readonly string[];
  /** Named broker that receives the client's authorization request before the source AS exchange. */
  readonly authorizationBroker?: {
    readonly name: string;
    readonly model?: BrokerModel;
    readonly exchanges: () => readonly AuthorizationBrokerExchange[];
  };
  /** Two distinct, independently authorizable sources, each permitting a list of id and title. */
  readonly authorizationResultSources?: readonly [AuthorizationResultSource, AuthorizationResultSource];
  /** Attempt the supplied selection through the application's normal authorization path, including local refusals. */
  authorize: (selection: ClientSelection) => Promise<ClientActionResult>;
  /** Drive and independently capture the owner-facing flow for a disposable fixture; null means no decision. */
  readonly captureDisconnectFlow?: () => Promise<ClientDisconnectCapture | null>;
  /** The other Core read operations this client's application offers. Absent means only `readPage` and sync. */
  readonly coreOperations?: ClientCoreOperations;
  /**
   * Whether the client has local policy that depends on source provenance.
   * Core Section 9 client item 8 binds only such a client ("a client with no
   * provenance-dependent policy has nothing to check"), so the provenance case
   * needs policy evidence. False or absent does not independently establish that the condition is inapplicable.
   */
  readonly declaresProvenancePolicy?: boolean;
  /** Drive the public disconnect API after grant issuance, including an omitted choice. */
  readonly disconnectAtApi?: (disposition?: "keep" | "delete") => Promise<ClientActionResult>;
  readonly fixture: ClientFixture;
  readonly heldDataDeployment?: HeldDataDeployment;
  /**
   * Declares that this client holds no record payload: it hands the records it receives to its
   * application and keeps none. Held-data cases that need a stored copy then judge the client's own
   * duties from what it serves through its application route and what it asks of the peer.
   */
  readonly heldDataPassThrough?: HeldDataPassThrough;
  /** Passive, sanitized lifecycle records of this client's own requests. Reading them sends nothing. */
  readonly lifecycleWireTrace?: () => Promise<LifecycleWireTrace | null>;
  /** Declares and opens a companion binding that supports the fixture's multi-detail result. */
  readonly multiGrantCredentialBinding?: { readonly id: string; readonly openRecordReader: OpenRecordReader };
  readonly observeLegacyTraining?: ObserveLegacyTraining;
  /** Fresh application that discovers its record base from resource metadata. */
  readonly openDiscoveredReader?: OpenDiscoveredReader;
  /** Fresh application that uses each grant's issuer for refresh or lifecycle queries. */
  readonly openIssuerBoundClient?: OpenIssuerBoundClient;
  /** Fresh client identity/cache and application output for isolated grant and record reads. */
  readonly openRecordReader?: OpenRecordReader;
  /**
   * A caller of the client's application that holds no grant for the grant this client holds, for example another
   * application of the same product. Absent when no such caller can be arranged.
   */
  readonly openUngrantedCaller?: () => Promise<{
    readonly readPage: (stream: string) => Promise<ClientActionResult>;
    /** Grant this same caller its own independent grant for a positive comparison, after the ungranted read. */
    readonly grantForControl?: () => Promise<ClientActionResult>;
  }>;
  /**
   * What the client needs from a reader fixture the suite starts for it when the client authorizes through its own
   * route rather than taking a token response (the registration it presented and the sources it can name).
   */
  readonly readerFixture?: (selection?: ClientSelection) => Promise<{
    readonly options?: ClientFixtureOptions;
    readonly registration?: ClientFixtureRegistration;
  }>;
  readPage: (stream: string, cursor?: string) => Promise<ClientActionResult>;
  /** Forward the app's list inputs through the public API, including parameters independent of the cursor. */
  readonly readPageInContext?: (stream: string, query: URLSearchParams) => Promise<ClientActionResult>;
  /** Invoke the client's own construction of a recovery request for an existing grant. */
  readonly requestLifecycleRecovery?: (grantId: string) => Promise<ClientActionResult>;
  /**
   * The data-access selection this client is given to authorize, when it cannot name the suite's synthetic
   * source because it can request only sources of its own catalog. The fixture's AS must declare that source.
   * Absent means `FIXTURE_SELECTION`.
   */
  readonly selection?: ClientSelection;
  /** Read back the client's actual synchronized copy for this fixture grant and query. */
  storedCopy?: (stream: string) => Promise<readonly SyncRecord[]>;
  /**
   * Whether the `status` and `errorCode` of an action result are the peer's own wire outcome.
   * A client that answers its own caller with its own envelope declares `false`: the cases then
   * judge only what it sent to the peer (the request log) and read Not verified for a duty that
   * concerns what it surfaces. Absent means not declared, which the cases treat like `false`.
   *
   * A client that keeps the peer's status for some answers and rewrites others declares the mapping instead of `true`.
   */
  readonly surfacesPeerOutcome?: boolean | PeerOutcomeMapping;
  syncAgain: (stream: string) => Promise<ClientActionResult>;
  syncOnce: (stream: string) => Promise<ClientActionResult>;
}

type ClientDefect =
  | "omit-purpose-description"
  | "request-before-detail-discovery"
  | "recovery-adds-detail"
  | "recovery-asks-for-processing"
  | "add-selection-display"
  | "assume-source-kind"
  | "introduce-declaration-authority"
  | "skip-detail-type-check"
  | "reject-unknown-authorization-metadata"
  | "construct-cursor"
  | "accept-unconfirmed-version"
  | "parse-version-as-number"
  | "normalize-view-uri"
  | "resolve-view-identifier"
  | "merge-sync-records"
  | "drop-null-fields"
  | "omit-beginning-on-recovery"
  | "omit-sync-context-on-continuation"
  | "carry-cursor-into-new-context"
  | "repeat-version-header"
  | "version-in-trailer"
  | "omit-http-version"
  | "omit-version-on-continuation"
  | "retain-old-baseline"
  | "ignore-tombstone-instance"
  | "override-status-with-error-code"
  | "reject-extended-list"
  | "reject-extended-record"
  | "parse-unknown-identifier"
  | "reuse-next-cursor-as-changes-since"
  | "retry-expired-cursor"
  | "retry-revoked-grant"
  | "use-before-positive-assessment"
  | "request-unadvertised-permission"
  | "throw-on-unknown-error"
  | "echo-token-to-app"
  | "serve-ungranted-caller"
  | "normalize-unknown-source-kind"
  | "branch-on-warning-message"
  | "ignore-retry-after"
  | "retry-early-on-opaque-code"
  | "ignore-redirect-location"
  | "code-overrides-redirect"
  | "success-from-redirect-status"
  | "retry-on-rate-limit-code"
  | "fail-parse-without-code"
  | "omit-version-on-retry"
  | "omit-version-after-error"
  | `omit-version-on-${CoreOperation}`;

/** The Core read operations a client request can be, by route. */
type CoreOperation = "blob" | "blob-size" | "record-detail" | "stream-list" | "stream-metadata";

interface RsSuccessResponse<Body = unknown> {
  readonly body: Body;
  readonly ok: true;
  readonly status: number;
}

interface RsErrorResponse {
  readonly error: Readonly<Record<string, unknown>>;
  readonly ok: false;
  readonly status: number;
}

type RsResponse<Body = unknown> = RsSuccessResponse<Body> | RsErrorResponse;

const VIEW_IDENTIFIER = /\/views\/(?<id>[^/?#]+)/u;

/** What a client that parses a view URI instead of treating it as opaque would put on the wire. */
function viewOnTheWire(view: string, defects: ReadonlySet<ClientDefect>): string {
  const identifier = defects.has("resolve-view-identifier") ? VIEW_IDENTIFIER.exec(view)?.groups?.id : undefined;
  if (identifier) {
    return identifier;
  }
  return defects.has("normalize-view-uri") ? (URL.parse(view)?.href ?? view) : view;
}

/** Count the request's field lines of one name, from the raw header list Node keeps as received. */
function fieldLines(raw: readonly string[], name: string): number {
  return raw.filter((value, index) => index % 2 === 0 && value.toLowerCase() === name).length;
}

function responseOf(incoming: IncomingMessage, body: Buffer): Response {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    for (const line of Array.isArray(value) ? value : [value]) {
      if (line !== undefined) {
        headers.append(name, line);
      }
    }
  }
  return new Response(body, { status: incoming.statusCode ?? 0, headers });
}

/**
 * A GET whose `PDPP-Version` field goes out as two field lines or, besides one header line, in a trailer.
 * `fetch` cannot write either; a client that does is the departure these defects stand in for.
 */
function fetchWithVersionDeparture(
  url: URL,
  headers: Readonly<Record<string, string>>,
  departure: "repeated-line" | "trailer",
  method: "GET" | "HEAD" = "GET"
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest(
      url,
      {
        method,
        headers: {
          ...headers,
          "PDPP-Version": departure === "repeated-line" ? ["0.1", "0.1"] : "0.1",
          ...(departure === "trailer" && { "Transfer-Encoding": "chunked", Trailer: "PDPP-Version" }),
        },
      },
      (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
        incoming.on("end", () => resolve(responseOf(incoming, Buffer.concat(chunks))));
      }
    );
    outgoing.on("error", reject);
    if (departure === "trailer") {
      outgoing.addTrailers({ "PDPP-Version": "0.1" });
    }
    outgoing.end();
  });
}

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECT_HOPS = 3;
const DIGITS = /^\d+$/u;

/** The error codes Core defines, as a client that recognizes them would know them. */
const RECOGNIZED_ERROR_CODES: ReadonlySet<string> = new Set([
  "invalid_cursor",
  "invalid_request",
  "invalid_expand",
  "unknown_field",
  "unsupported_version",
  "authentication_error",
  "field_not_granted",
  "insufficient_scope",
  "grant_stream_not_allowed",
  "grant_time_range_exceeded",
  "grant_expired",
  "grant_revoked",
  "grant_invalid",
  "disclosure_unavailable",
  "blob_not_found",
  "not_found",
  "cursor_expired",
  "rate_limit_exceeded",
  "api_error",
]);

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The Core read operation a request path is, apart from the ordinary list-records read. */
function coreOperationOf(pathname: string, method: "GET" | "HEAD"): CoreOperation | undefined {
  const segments = pathname.split("/").filter(Boolean).slice(1);
  if (segments[0] === "blobs" && segments.length === 2) {
    return method === "HEAD" ? "blob-size" : "blob";
  }
  if (segments[0] !== "streams") {
    return undefined;
  }
  const routes: Readonly<Record<number, CoreOperation | undefined>> = {
    1: "stream-list",
    2: "stream-metadata",
    3: undefined,
    4: "record-detail",
  };
  return routes[segments.length];
}

/** The wait a 429 or 503 asks for in `Retry-After` seconds; any other response asks for none. */
function retryAfterMs(response: Response): number | undefined {
  const seconds = response.headers.get("retry-after");
  return (response.status === 429 || response.status === 503) && seconds !== null && DIGITS.test(seconds.trim())
    ? Number(seconds) * 1000
    : undefined;
}

/** The structured error of an error response body, or an empty object when the body carries none. */
function errorObjectOf(parsed: unknown): Readonly<Record<string, unknown>> {
  const envelope = parsed && typeof parsed === "object" && "error" in parsed ? parsed.error : parsed;
  return (envelope && typeof envelope === "object" ? envelope : {}) as Readonly<Record<string, unknown>>;
}

/** The `error.code` member of a response body, read from a copy so the response stays unread. */
async function errorCodeOf(response: Response): Promise<unknown> {
  if (response.ok || !(response.headers.get("content-type") ?? "").includes("application/json")) {
    return undefined;
  }
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined);
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  return error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
}

/**
 * A synthetic client written for this suite. It mirrors the response-handling
 * shape of the `@pdpp/mcp-server` client but is NOT that client: a pass here is
 * evidence about the case oracles against a conforming-by-construction client,
 * not about any shipped client. Kept private so the conformance contract stays
 * independent of that package's release surface.
 */
class SyntheticRsClient {
  accessToken: string;
  private readonly providerUrl: string;
  private readonly defects: ReadonlySet<ClientDefect>;

  constructor(providerUrl: string, accessToken: string, defects: ReadonlySet<ClientDefect>) {
    this.accessToken = accessToken;
    this.providerUrl = providerUrl;
    this.defects = defects;
  }

  /** The status of the last response this client received: the state a defect can carry into its next request. */
  private lastStatus = 0;

  private send(
    url: URL,
    query: Readonly<Record<string, string>>,
    method: "GET" | "HEAD",
    retry: boolean
  ): Promise<Response> {
    const headers = {
      Accept: "application/json",
      Authorization: `Bearer ${this.accessToken}`,
      "User-Agent": "@pdpp/mcp-server",
    };
    if (this.defects.has("repeat-version-header")) {
      return fetchWithVersionDeparture(url, headers, "repeated-line", method);
    }
    if (this.defects.has("version-in-trailer")) {
      return fetchWithVersionDeparture(url, headers, "trailer", method);
    }
    const operation = coreOperationOf(url.pathname, method);
    const unversioned =
      this.defects.has("omit-http-version") ||
      (query.cursor && this.defects.has("omit-version-on-continuation")) ||
      (operation !== undefined && this.defects.has(`omit-version-on-${operation}`)) ||
      (retry && this.defects.has("omit-version-on-retry")) ||
      (this.lastStatus >= 400 && this.defects.has("omit-version-after-error"));
    // A client following redirects itself keeps its headers on the same origin; `fetch` would follow on its own.
    return fetch(url, {
      method,
      headers: { ...headers, ...(unversioned ? {} : { "PDPP-Version": "0.1" }) },
      redirect: "manual",
    });
  }

  /** The wait before a retry this client makes after a 429 or 503 with `Retry-After`, if it makes one. */
  private retryDelay(response: Response, code: unknown): number | undefined {
    const wait = retryAfterMs(response);
    if (wait === undefined) {
      return undefined;
    }
    const early =
      this.defects.has("ignore-retry-after") ||
      (this.defects.has("retry-early-on-opaque-code") && !RECOGNIZED_ERROR_CODES.has(String(code)));
    return early ? 0 : wait;
  }

  /** What this client does with a redirect: replay the request, go where `Location` says, or stop at the response. */
  private redirectDecision(response: Response, code: unknown, from: URL): "replay" | URL | undefined {
    // The defect takes the redirect itself for the answer and goes no further.
    if (!REDIRECT_STATUSES.has(response.status) || this.defects.has("success-from-redirect-status")) {
      return undefined;
    }
    if (
      this.defects.has("ignore-redirect-location") ||
      (this.defects.has("code-overrides-redirect") && typeof code === "string")
    ) {
      return "replay";
    }
    const location = response.headers.get("location");
    const target = location ? URL.parse(location, from) : null;
    return target?.origin === from.origin ? target : undefined;
  }

  /**
   * One operation as this client carries it out: it waits out a `Retry-After` on a 429 or 503 and retries once,
   * and follows a same-origin redirect to the `Location` it names. Each defect changes exactly one of those decisions.
   */
  private async roundTrip(
    url: URL,
    query: Readonly<Record<string, string>>,
    method: "GET" | "HEAD"
  ): Promise<Response> {
    let current = url;
    let retried = false;
    let hops = 0;
    // At most one retry and the permitted hops, so the loop settles within this many requests.
    for (let request = 0; request <= MAX_REDIRECT_HOPS + 1; request += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each hop or retry depends on the response before it.
      const response = await this.send(current, query, method, retried);
      this.lastStatus = response.status;
      const code = await errorCodeOf(response);
      const delay = retried ? undefined : this.retryDelay(response, code);
      const redirect = this.redirectDecision(response, code, current);
      if (
        delay === undefined &&
        (redirect === undefined || (redirect === "replay" && retried) || hops >= MAX_REDIRECT_HOPS)
      ) {
        return response;
      }
      await response.body?.cancel();
      if (delay !== undefined) {
        retried = true;
        await sleep(delay);
      } else if (redirect === "replay") {
        retried = true;
      } else if (redirect) {
        current = redirect;
        hops += 1;
      }
    }
    throw new Error("The synthetic client round trip did not settle.");
  }

  async getJson<Body = unknown>(
    path: string,
    query: Readonly<Record<string, string>> = {},
    { method = "GET", bytes = false }: { readonly method?: "GET" | "HEAD"; readonly bytes?: boolean } = {}
  ): Promise<RsResponse<Body>> {
    if (!this.accessToken) {
      return { error: { code: "no_authorized_grant" }, ok: false, status: 0 };
    }
    const url = new URL(path, `${this.providerUrl}/`);
    for (const [key, value] of Object.entries(query)) {
      url.searchParams.set(key, value);
    }
    const response = await this.roundTrip(url, query, method);
    const confirmed = response.headers.get("pdpp-version");
    const exact =
      confirmed === "0.1" ||
      (this.defects.has("parse-version-as-number") && Number.parseFloat(confirmed ?? "") === 0.1);
    if (response.ok && !exact && !this.defects.has("accept-unconfirmed-version")) {
      await response.body?.cancel();
      return { error: { code: "protocol_error" }, ok: false, status: response.status };
    }
    if (response.ok && (bytes || method === "HEAD")) {
      await response.body?.cancel();
      return { body: {} as Body, ok: true, status: response.status };
    }
    const contentType = response.headers.get("content-type") ?? "";
    const parsed = contentType.includes("application/json") ? await response.json() : await response.text();
    if (response.ok) {
      // A 2xx answer that is not a JSON object carries no list or record: it is not a success to report.
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { error: { code: "protocol_error" }, ok: false, status: response.status };
      }
      return { body: parsed as Body, ok: true, status: response.status };
    }
    const error = errorObjectOf(parsed);
    if (this.defects.has("fail-parse-without-code") && error.code === undefined) {
      throw new Error("error body without a code could not be parsed");
    }
    return { error, ok: false, status: response.status };
  }
}

function actionResult<Body>(response: RsResponse<Body>, sourceKindRead?: string): ClientActionResult {
  if (response.ok) {
    return { ok: true, ...(sourceKindRead === undefined ? {} : { sourceKindRead }), status: response.status };
  }
  return {
    errorCode: response.error.code,
    errorType: response.error.type,
    ok: false,
    ...(sourceKindRead === undefined ? {} : { sourceKindRead }),
    status: response.status,
  };
}

function isUnknownIdentifier(value: unknown): boolean {
  return typeof value !== "string";
}

function shouldRetryUnknownError(response: RsResponse): boolean {
  return !response.ok && response.status >= 400 && typeof response.error.code === "string";
}

/** The list envelope of Section 8: `object: "list"`, a `data` array, a boolean `has_more`, and `next_changes_since` on a terminal incremental page. */
function isListEnvelope(body: unknown, incremental: boolean): boolean {
  if (!body || typeof body !== "object") {
    return false;
  }
  const page = body as Record<string, unknown>;
  const { has_more: hasMore } = page;
  return (
    page.object === "list" &&
    Array.isArray(page.data) &&
    typeof hasMore === "boolean" &&
    (hasMore || !incremental || responseBodyField(body, "next_changes_since") !== undefined)
  );
}

function isSyncRecord(value: unknown): value is SyncRecord {
  if (!value || typeof value !== "object") {
    return false;
  }
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.instance_id !== "string") {
    return false;
  }
  return "deleted" in row
    ? row.deleted === true && !("data" in row)
    : typeof row.data === "object" && row.data !== null && !Array.isArray(row.data);
}

function responseBodyField(body: unknown, field: string): string | undefined {
  if (!body || typeof body !== "object") {
    return undefined;
  }
  const value = (body as Record<string, unknown>)[field];
  return typeof value === "string" ? value : undefined;
}

async function readBody(request: IncomingMessage): Promise<{
  readonly value: unknown;
  readonly captured: unknown;
  readonly rawBody?: string;
  readonly tooLarge?: true;
}> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > MAX_REQUEST_BODY_BYTES) {
      chunks.length = 0;
      request.pause();
      return { value: undefined, captured: undefined, tooLarge: true };
    }
    chunks.push(buffer);
  }
  if (chunks.length === 0) {
    return { value: undefined, captured: undefined };
  }
  const text = Buffer.concat(chunks).toString("utf8");
  const mediaType = request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
  if (mediaType === "application/x-www-form-urlencoded") {
    return { value: text, captured: Object.fromEntries(new URLSearchParams(text)), rawBody: text };
  }
  try {
    const parsed = JSON.parse(text);
    return { value: parsed, captured: parsed };
  } catch {
    return { value: text, captured: text };
  }
}

function writeJson(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(body));
}

export function requestHeaders(request: IncomingMessage): Readonly<Record<string, string>> {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(request.headers)) {
    if (typeof value === "string") {
      headers[key] = value;
    } else if (value) {
      headers[key] = value.join(",");
    }
  }
  return headers;
}

function queryValues(url: URL): Readonly<Record<string, string>> {
  return Object.fromEntries(url.searchParams.entries());
}

/** Query parameter the fixture adds to the `Location` of a redirect it serves, so the next request is the redirect's target. */
export const REDIRECTED_QUERY = "fixture_redirected";

/**
 * Write the status of an error or redirect response with its structured error, or with no body at all. A `code`
 * or `type` left undefined is omitted from the error object, so the object can carry neither.
 */
function writeStructuredError(
  response: ServerResponse,
  config: {
    readonly bodyless?: true;
    readonly code?: unknown;
    readonly message?: string;
    readonly status: number;
    readonly type?: unknown;
  },
  sequence: number
): void {
  if (config.bodyless) {
    response.writeHead(config.status).end();
    return;
  }
  writeJson(response, config.status, {
    error: {
      ...(config.code === undefined ? {} : { code: config.code }),
      message: config.message ?? "The fixture rejected the read.",
      request_id: `fixture-read-${sequence}`,
      ...(config.type === undefined ? {} : { type: config.type }),
    },
  });
}

/**
 * Start the instrumented AS+RS fixture on its own.
 *
 * `createPdppClientUnderTest` starts one implicitly, which is all a client
 * that this package constructs needs. An external client process may need the fixture URL before it starts, so the fixture
 * can also be started as a separate step.
 */
export async function startClientFixture(
  tokenResponse?: Readonly<Record<string, unknown>>,
  registration?: ClientFixtureRegistration,
  discovery?: ClientFixtureDiscovery,
  refreshResponse?: Readonly<Record<string, unknown>>,
  options?: ClientFixtureOptions
): Promise<CoreClientFixture> {
  return await startFixture(tokenResponse, registration, discovery, refreshResponse, options);
}

async function startFixture(
  tokenResponse?: Readonly<Record<string, unknown>>,
  registration?: ClientFixtureRegistration,
  discovery?: ClientFixtureDiscovery,
  refreshResponse?: Readonly<Record<string, unknown>>,
  options: ClientFixtureOptions = {}
): Promise<CoreClientFixture & { readonly accessToken: string }> {
  const queryBase = discovery?.queryBase ?? DEFAULT_QUERY_BASE;
  const accessToken = randomBytes(24).toString("base64url");
  let controlledTime: number | undefined;
  const clock = () => controlledTime ?? (options.clock ?? Date.now)();
  const observedTokenIssuance = new Map<string, number>();
  const tokenKey = (token: string) => createHash("sha256").update(token).digest("hex");
  const onTokenIssued: NonNullable<ClientFixtureAuthorizationOptions["onTokenIssued"]> = (issued) => {
    const token = issued.response.access_token;
    if (typeof token === "string") {
      observedTokenIssuance.set(tokenKey(token), issued.issuedAt);
    }
    options.onTokenIssued?.(issued);
  };
  const makeAuthorization = (client?: ClientFixtureRegistration) => createFixtureAuthorization(client, { ...options, clock, onTokenIssued });
  let authorize = makeAuthorization(registration);
  let sessionPool: ReturnType<typeof createFixtureAuthorizationPool> | undefined;
  const { ownerHistory, secondLifecycleClient } = options;
  const primaryId = registration?.clientId ?? "fixture-client";
  const lifecycleClients = new Map([[primaryId, authorize]]);
  const addLifecycleClient = (client: ClientFixtureRegistration) => {
    if (lifecycleClients.has(client.clientId)) throw new Error("owner history fixture client is already registered");
    lifecycleClients.set(client.clientId, createFixtureAuthorization(client, { ...options, clock, onTokenIssued }, {
      lifecyclePath: FIXTURE_AS_PATHS.lifecycle,
      sharedGrants: authorize.grants,
    }));
  };
  if (secondLifecycleClient) addLifecycleClient(secondLifecycleClient);

  const authorizationFor = (target: URL, body?: unknown, authentication?: string) => {
    if (sessionPool) return sessionPool.select(target, body, authentication);
    if (lifecycleClients.size === 1) return authorize;
    return selectRegisteredClient(lifecycleClients, authorize, fixtureRequestClientId(target, body, authentication));
  };
  const handleOwnerHistory =
    ownerHistory && options.ownerHistoryToken
      ? ownerLifecycleRoutes(
          authorize.grants,
          options.ownerHistoryToken,
          (probe) => ownerHistory.fault() === probe,
          options.directReadHistory,
          options.processing?.stopBy
        )
      : undefined;
  const resources = createFixtureResources(
    queryBase,
    options.sources ?? DEFAULT_SOURCES,
    options.records,
    options.blobs,
    options.syncHistory
  );
  const requests: ClientRequest[] = [];
  registerCapturedClientSession(() => requests.slice());
  let respondedWithExpiry = false;
  let tokenIssued = false;
  let refreshIssued = false;
  let fault: Parameters<CoreClientFixture["configureFault"]>[0];
  let scriptedReads = false;
  let configuredResponse: ClientFixtureResponse = {
    kind: "page",
    nextChangesSince: "changes-since-fixture-token",
    nextCursor: "page-fixture-token",
  };

  function successPage(
    config: Exclude<ClientFixtureResponse, { kind: "error" }>,
    cursor: string | null
  ): ClientFixturePage {
    switch (config.kind) {
      case "page":
        return config;
      case "redirect":
        return config.target ?? { kind: "page" };
      case "paginated-session":
        return cursor === config.first.nextCursor ? config.terminal : config.first;
      case "expired-cursor":
        return {
          kind: "page",
          nextChangesSince: respondedWithExpiry ? "changes-since-after-full-resync" : config.expiredCursor,
        };
      default:
        return config satisfies never;
    }
  }

  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one fixture handler must expose each protocol response mode so the request log remains the single independent observation.
  const server: Server = createServer(async (request, response) => {
    const origin = `http://127.0.0.1:${request.socket.localPort}`;
    const url = new URL(request.url ?? "/", origin);
    if (requests.length >= MAX_REQUEST_LOG_ENTRIES) {
      writeJson(response, 503, { error: "fixture_request_limit" });
      return;
    }
    const exchange = await readBody(request).then(
      (parsedBody) => parsedBody,
      () => undefined
    );
    if (!exchange || response.destroyed) {
      return;
    }
    if (exchange.tooLarge) {
      writeJson(response, 413, { error: "request_too_large" });
      return;
    }
    const body = exchange.value;
    const captured = {
      ...(exchange.captured === undefined ? {} : { body: exchange.captured }),
      headers: requestHeaders(request),
      method: request.method ?? "GET",
      path: url.pathname,
      query: queryValues(url),
      queryString: url.search,
      ...(exchange.rawBody === undefined ? {} : { rawBody: exchange.rawBody }),
      receivedAtMs: performance.now(),
      versionFieldLines: fieldLines(request.rawHeaders, "pdpp-version"),
      versionInTrailer: fieldLines(request.rawTrailers, "pdpp-version") > 0,
    };
    const captureIndex = requests.push(captured) - 1;
    response.once("finish", () => {
      const prior = requests[captureIndex];
      if (prior) {
        const finished = {
          ...prior,
          respondedAtMs: performance.now(),
          responseStatus: response.statusCode,
          responseVersion: responseVersionShape(response.getHeader("pdpp-version")),
        };
        transferIssuedTokens(prior, finished);
        requests[captureIndex] = finished;
      }
    });
    if (url.origin !== origin) {
      writeJson(response, 400, { error: "invalid_request" });
      return;
    }
    const override = await fault?.(structuredClone(captured));
    if (override) {
      for (const [name, value] of Object.entries(override.headers ?? {})) {
        response.setHeader(name, value);
      }
      if (override.body === undefined) {
        response.writeHead(override.status).end();
      } else {
        writeJson(response, override.status, override.body);
      }
      return;
    }

    if (options.allowSeedBootstrap !== false && tokenResponse && request.method === "POST" && url.pathname === "/token") {
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Pragma", "no-cache");
      const form = new URLSearchParams(typeof body === "string" ? body : "");
      if (refreshResponse && form.get("grant_type") === "refresh_token") {
        if (
          !tokenIssued ||
          refreshIssued ||
          typeof tokenResponse.refresh_token !== "string" ||
          form.get("refresh_token") !== tokenResponse.refresh_token ||
          request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/x-www-form-urlencoded"
        ) {
          writeJson(response, 400, { error: "invalid_grant" });
          return;
        }
        refreshIssued = true;
        writeJson(response, 200, refreshResponse);
        return;
      }
      if (tokenIssued) {
        writeJson(response, 400, { error: "invalid_grant" });
        return;
      }
      tokenIssued = true;
      writeJson(response, 200, tokenResponse);
      return;
    }

    if (handleOwnerHistory?.(captured.method, url, body, response, request.headers.authorization)) {
      return;
    }
    const targetAuthorization = authorizationFor(url, body, request.headers.authorization);
    if (!targetAuthorization) {
      writeJson(response, 401, { error: "invalid_client" });
      return;
    }
    const handled = targetAuthorization.handle(
      captured.method,
      url,
      body,
      request.headers["content-type"],
      response,
      request.headers.authorization
    );
    if (handled) {
      if (handled.pushedRequestUri) {
        const pushed = { ...captured, pushedRequestUri: handled.pushedRequestUri };
        transferIssuedTokens(captured, pushed);
        requests[captureIndex] = pushed;
      }
      return;
    }

    if (request.method === "GET" && url.pathname === "/pdpp/connections") {
      const owner = request.headers.authorization === `Bearer ${STAND_IN_OWNER.token}`;
      const source = url.searchParams.get("source_id");
      if (!owner) {
        writeJson(response, 401, { error: "unauthorized" });
        return;
      }
      writeJson(response, 200, {
        connections:
          source === STAND_IN_OWNER.sourceId
            ? STAND_IN_OWNER.connectionIds.map((connection_id) => ({ connection_id, source_id: STAND_IN_OWNER.sourceId }))
            : [],
      });
      return;
    }

    if (request.method === "GET" && url.pathname === RESOURCE_METADATA_PATH) {
      if (discovery?.metadataVersion) {
        response.setHeader("PDPP-Version", discovery.metadataVersion);
      }
      const document: Record<string, unknown> = {
        resource: origin,
        authorization_servers: [origin],
        pdpp_core_query_base: `${origin}${queryBase}`,
        pdpp_token_kinds_supported: ["client"],
        pdpp_self_export_supported: false,
        pdpp_provider_connect_version: "0.1",
        ...discovery?.metadata,
      };
      writeJson(response, 200, Object.fromEntries(Object.entries(document).filter(([, v]) => v !== undefined)));
      return;
    }

    const requestId = `fixture-read-${captureIndex + 1}`;
    response.setHeader("Request-Id", requestId);
    let path: ReturnType<typeof resourcePath>;
    try {
      path = resourcePath(queryBase, url.pathname);
    } catch {
      resourceError(response, 400, "invalid_request");
      return;
    }
    if (!(path && (request.method === "GET" || (path.kind === "blob" && request.method === "HEAD")))) {
      resourceError(response, 404, "not_found");
      return;
    }

    const bearer = request.headers.authorization;
    const presented = BEARER.exec(bearer ?? "")?.groups?.token;
    const legacyToken =
      presented === accessToken ||
      (tokenIssued && typeof tokenResponse?.access_token === "string" && presented === tokenResponse.access_token) ||
      (refreshIssued &&
        typeof refreshResponse?.access_token === "string" &&
        presented === refreshResponse.access_token);
    const direct =
      presented && options.directReadHistory
        ? await options.directReadHistory.authorization(requestId, clock)
        : undefined;
    if (direct && !direct.allowDecision) {
      response.setHeader("PDPP-Version", "0.1");
      response.setHeader("Retry-After", "1");
      resourceError(response, 503, "temporarily_unavailable");
      return;
    }
    const active = presented ? authorize.grants.readAccess(presented, direct?.history) : {};
    const granted =
      active.grant ??
      (presented &&
        options.processing?.faultyReadGrant(presented, authorize.grants.owner, authorize.issuedAuthorizations));
    if (!(legacyToken || granted)) {
      const version = request.headers["pdpp-version"];
      if (version === undefined || version === "0.1") {
        response.setHeader("PDPP-Version", "0.1");
      }
      if (presented && authorize.grants.faultEnabled("RS-19") && !authorize.grants.knowsToken(presented)) {
        resourceError(response, 401, "authentication_error");
      } else {
        rejectBearer(bearer, origin, response, active.error);
      }
      return;
    }

    const alternate = options.alternateResourceContract?.();
    if (!(legacyToken || selectResourceVersion(captured.headers["pdpp-version"], response, alternate))) {
      return;
    }
    if ((path.kind !== "records" && path.kind !== "record") || !(legacyToken || scriptedReads)) {
      if (granted) {
        const version = response.getHeader("PDPP-Version");
        resources.serve(
          url,
          path,
          granted,
          response,
          !alternate?.shareContinuations && typeof version === "string" ? version : "0.1"
        );
      } else {
        resourceError(response, 403, "grant_stream_not_allowed");
      }
      return;
    }

    if (configuredResponse.kind === "redirect" && !url.searchParams.has(REDIRECTED_QUERY)) {
      const location = new URL(url);
      location.searchParams.set(REDIRECTED_QUERY, "1");
      response.setHeader("PDPP-Version", "0.1");
      response.setHeader("Location", `${origin}${location.pathname}${location.search}`);
      writeStructuredError(response, configuredResponse, requests.length);
      return;
    }

    if (configuredResponse.kind === "error") {
      response.setHeader("PDPP-Version", "0.1");
      if (configuredResponse.challenge !== undefined) {
        response.setHeader("WWW-Authenticate", configuredResponse.challenge);
      }
      for (const [name, value] of Object.entries(configuredResponse.headers ?? {})) {
        response.setHeader(name, value);
      }
      writeStructuredError(response, configuredResponse, requests.length);
      return;
    }

    if (
      configuredResponse.kind === "expired-cursor" &&
      url.searchParams.get("changes_since") === configuredResponse.expiredCursor
    ) {
      respondedWithExpiry = true;
      writeJson(response, 410, { error: { code: "cursor_expired", type: "gone_error" } });
      return;
    }

    const page = successPage(configuredResponse, url.searchParams.get("cursor"));
    if (page.version === null) {
      // Absent means absent: a grant the peer issued itself has had the version set by request selection already.
      response.removeHeader("PDPP-Version");
    } else {
      response.setHeader(
        "PDPP-Version",
        typeof page.version === "string" ? page.version : [...(page.version ?? ["0.1"])]
      );
    }
    const detailId = path.kind === "record" ? path.id : undefined;
    if (detailId) {
      const row = page.records?.find(
        (r) =>
          r.id === detailId &&
          (!url.searchParams.has("instance_id") || r.instance_id === url.searchParams.get("instance_id"))
      );
      if (row) {
        writeJson(response, 200, { object: "record", stream: path.name, ...row });
      } else {
        writeJson(response, 404, {
          error: {
            type: "not_found_error",
            code: "not_found",
            message: "Record not visible.",
            request_id: `fixture-read-${requests.length}`,
          },
        });
      }
      return;
    }
    recordIssuedTokens(requests[captureIndex] ?? captured, {
      cursor: page.nextCursor,
      changesSince: page.nextChangesSince,
    });
    writeJson(response, 200, {
      url: url.pathname,
      ...page.extraMembers,
      data: (page.records ?? []).map((record) => ({ object: "record", stream: path.name, ...record })),
      has_more: page.hasMore ?? false,
      next_changes_since: page.nextChangesSince,
      next_cursor: page.nextCursor,
      object: "list",
    });
  });

  // The listener stays bound for the fixture's whole life, so a simulated crash never releases the port
  // to another process. While crashed, every connection is destroyed at once.
  let crashed = false;
  let closing: Promise<void> | undefined;

  server.on("connection", (socket) => {
    if (crashed) {
      socket.destroy();
    }
  });

  function crash() {
    crashed = true;
    resetLoopbackConnections(server);
    return Promise.resolve();
  }

  function stop() {
    if (!closing) {
      crashed = true;
      closing = closeLoopback(server);
    }
    return closing;
  }

  const { port } = await listenLoopback(server);
  const url = `http://127.0.0.1:${port}`;
  const id = registration?.clientId ?? "fixture-client";
  const secret = registration?.clientSecret;
  let ownerLifecycleFault: OwnerLifecycleFault | undefined;
  /** An owner token's introspection: one binding for each connection in its scope, unless the fault drops one. */
  const ownerIntrospection = () => ({
    active: true,
    pdpp_token_kind: "owner",
    subject_id: STAND_IN_OWNER.subjectId,
    source_id: STAND_IN_OWNER.sourceId,
    pdpp_instance_bindings: STAND_IN_OWNER.connectionIds
      .slice(0, authorize.grants.faultEnabled("8.L2002b") ? 1 : undefined)
      .map((instance) => ({ source_id: STAND_IN_OWNER.sourceId, instance_id: instance, rs_instance: instance })),
  });
  const tokenLifecycle: CoreClientFixture["tokenLifecycle"] = {
    kind: "tokens",
    limits: [TOKEN_LIFECYCLE_MEMORY_LIMIT],
    metadataUrl: `${url}${FIXTURE_AS_PATHS.metadata}`,
    client: {
      id,
      redirectUri: registration?.redirectUri ?? `${url}/callback`,
      authentication: secret === undefined ? "public" : "confidential",
      ...(secret === undefined
        ? {}
        : {
            headers: {
              Authorization: `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString("base64")}`,
            },
          }),
    },
    ordinaryDetail: structuredClone(FIXTURE_SELECTION),
    openOwnerLifecycle: () => openStandInOwnerLifecycle(startClientFixture, ownerLifecycleFault),
    ownerLifecycleFault: (probe) => {
      ownerLifecycleFault = probe;
    },
    approve: (authorizationUrl, choice) =>
      (sessionPool ?? authorizationFor(new URL(authorizationUrl)) ?? authorize).decideAs(choice ?? {}, async () => {
        const response = await fetch(authorizationUrl, { redirect: "manual" });
        return response.status === 302 ? response.headers.get("location") : null;
      }),
    introspect: (token) =>
      Promise.resolve(
        structuredClone(token === STAND_IN_OWNER.token ? ownerIntrospection() : authorize.grants.introspect(token))
      ),
    // The suite asks the stand-in's owner connection route itself; the stand-in holds the same list for both.
    ownerIntrospectionScope: () =>
      Promise.resolve({ token: STAND_IN_OWNER.token, sourceId: STAND_IN_OWNER.sourceId, baseUrl: url }),
    observeTokenIssuedAt: (token) => Promise.resolve(observedTokenIssuance.get(tokenKey(token))),
    // The stand-in's introspection takes no caller credential, so a client asking gets the same answer.
    introspectAsClient: (token) =>
      Promise.resolve({ status: 200, body: structuredClone(authorize.grants.introspect(token, true)) }),
    observeOwnerErasureConfirmation: (grantId) => Promise.resolve(authorize.grants.ownerErasureConfirmation(grantId)),
    read: (token) =>
      fetch(`${url}${queryBase}/streams`, { headers: { Authorization: `Bearer ${token}`, "PDPP-Version": "0.1" } }),
    controls: {
      advanceTo(time) {
        if (!Number.isFinite(time) || time < clock()) {
          return Promise.reject(new Error("The fixture clock can only advance to a finite instant."));
        }
        controlledTime = time;
        return Promise.resolve();
      },
      crash,
      crashAfterNextRevocation() {
        authorize.grants.interruptNextRevocation(() => {
          void crash();
        });
        return Promise.resolve();
      },
      restart() {
        crashed = false;
        return Promise.resolve();
      },
      endGrant(grantId, disposition) {
        authorize.grants.endGrant(grantId, disposition);
        return Promise.resolve();
      },
      disableLifecycleToken(token) {
        authorize.grants.disableLifecycleToken(token);
        return Promise.resolve();
      },
    },
    fault: authorize.grants.fault,
  };

  function registerSessionClients(clients: readonly ClientFixtureRegistration[]) {
    if (registration || sessionPool || ownerHistory || secondLifecycleClient || observedTokenIssuance.size || authorize.issuedAuthorizations().length) {
      throw new Error("session registration requires an unused fixture without other registrations");
    }
    sessionPool = createFixtureAuthorizationPool(clients, { ...options, clock, onTokenIssued });
    authorize = sessionPool.primary;
  }

  return {
    close: stop,
    configure: (response) => {
      configuredResponse = response;
      scriptedReads = true;
      respondedWithExpiry = false;
    },
    registerSessionClient: (client) => registerSessionClients([client]),
    registerSessionClients,
    ...(ownerHistory && { registerOwnerHistoryClient: addLifecycleClient }),
    configureAuthorizationServer: (metadata) => (sessionPool ?? authorize).configureMetadata(metadata),
    configureSourceKind: (kind) => (sessionPool ?? authorize).configureSourceKind(kind),
    configureOwner: (choice) => (sessionPool ?? authorize).configureOwner(choice),
    configureFault: (next) => {
      fault = next;
    },
    endGrant: authorize.grants.endGrant,
    disableLifecycleToken: authorize.grants.disableLifecycleToken,
    lifecycleReports: authorize.grants.reports,
    reopenOwnerInstructions: authorize.grants.owner.reopenInstructions,
    replaceRecords: resources.replaceRecords,
    replaceSource(source) {
      (sessionPool ?? authorize).replaceSource(source);
      resources.replaceSource(source);
    },
    accessToken,
    issuedAuthorizations: () => (sessionPool ?? authorize).issuedAuthorizations(),
    ...(refreshResponse ? { issuedRefresh: () => refreshIssued } : {}),
    requestLog: () => requests.slice(),
    url,
    tokenLifecycle,
  };
}

export async function createPdppClientUnderTest(
  defects: readonly ClientDefect[] = [],
  options: {
    /** The peer's clock, when a case moves it apart from the client's. */
    readonly clock?: () => number;
    readonly declaresProvenancePolicy?: boolean;
    readonly selectsByView?: boolean;
  } = {}
): Promise<ClientUnderTest> {
  const fixture = await startFixture(
    undefined,
    undefined,
    undefined,
    undefined,
    options.clock ? { clock: options.clock } : {}
  );
  const defectSet = new Set(defects);
  const client = new SyntheticRsClient(fixture.url, fixture.accessToken, defectSet);
  interface SyncState {
    readonly nextChangesSince: string | undefined;
    readonly nextCursor: string | undefined;
    readonly records: Map<string, SyncRecord>;
  }
  const syncStates = new Map<string, SyncState>();
  let grantSourceKind: string | undefined;

  // Suite fixtures exercise terminal and two-page syncs; allow 128 pages before
  // treating a non-terminating continuation chain as a protocol error.
  const MAX_SYNC_PAGES = 128;

  function getPage(stream: string, query: Readonly<Record<string, string>>): Promise<RsResponse> {
    return client.getJson(`/v1/streams/${encodeURIComponent(stream)}/records`, query);
  }

  function applySyncRecords(records: Map<string, SyncRecord>, rows: readonly SyncRecord[]): void {
    for (const row of rows) {
      const key = JSON.stringify([row.instance_id, row.id]);
      if ("deleted" in row) {
        records.delete(key);
        if (defectSet.has("ignore-tombstone-instance")) {
          const otherKeys = [...records].filter(([, held]) => held.id === row.id).map(([recordKey]) => recordKey);
          for (const recordKey of otherKeys) {
            records.delete(recordKey);
          }
        }
        continue;
      }
      const existing = records.get(key);
      records.set(key, keptCopy(defectSet, existing, row));
    }
  }

  function rejectsResponseExtension(body: { readonly data: readonly SyncRecord[] }): boolean {
    return (
      (defectSet.has("reject-extended-list") && Object.hasOwn(body, "future_page_hint")) ||
      (defectSet.has("reject-extended-record") && body.data.some((row) => Object.hasOwn(row, "future_record_hint")))
    );
  }

  function recordsAtStart(previous: SyncState | undefined, changesSince?: string): Map<string, SyncRecord> {
    const reset = changesSince === "beginning" && !defectSet.has("retain-old-baseline");
    return new Map(reset ? undefined : previous?.records);
  }

  function decodeSyncPage(body: unknown, incremental: boolean) {
    if (!isListEnvelope(body, incremental)) {
      return;
    }
    const page = body as { readonly data: readonly SyncRecord[]; readonly has_more: boolean };
    return page.data.every(isSyncRecord) && !rejectsResponseExtension(page) ? page : undefined;
  }

  function commitSync(
    stream: string,
    baseline: SyncState | undefined,
    state: SyncState,
    response: RsResponse
  ): ClientActionResult {
    if (syncStates.get(stream) !== baseline) {
      return { errorCode: "sync_superseded", ok: false, status: response.status };
    }
    syncStates.set(stream, state);
    return actionResult(response);
  }

  /** A new context begins without a cursor; the defect carries the previous session's last cursor into it. */
  function firstQuery(baseline: SyncState | undefined, query: Readonly<Record<string, string>>) {
    const carried = defectSet.has("carry-cursor-into-new-context") ? baseline?.nextCursor : undefined;
    return carried === undefined ? query : { ...query, cursor: carried };
  }

  async function sync(
    stream: string,
    baseline: SyncState | undefined,
    changesSince?: string
  ): Promise<ClientActionResult> {
    const records = recordsAtStart(baseline, changesSince);
    const query = changesSince === undefined ? {} : { changes_since: changesSince };
    let response = await getPage(stream, firstQuery(baseline, query));
    let nextCursor: string | undefined;
    const pageCursors = new Set<string>();
    let pages = 0;
    while (response.ok) {
      pages += 1;
      const body = decodeSyncPage(response.body, changesSince !== undefined);
      if (!body) {
        return { errorCode: "protocol_error", ok: false, status: response.status };
      }
      applySyncRecords(records, body.data);
      const cursor = responseBodyField(body, "next_cursor");
      nextCursor = cursor ?? nextCursor;
      if (!body.has_more) {
        const nextChangesSince = responseBodyField(body, "next_changes_since");
        return commitSync(stream, baseline, { records, nextChangesSince, nextCursor }, response);
      }
      if (!cursor || pageCursors.has(cursor) || pages >= MAX_SYNC_PAGES) {
        return { errorCode: "protocol_error", ok: false, status: response.status };
      }
      pageCursors.add(cursor);
      // biome-ignore lint/performance/noAwaitInLoops: each response supplies the cursor for the next page.
      response = await getPage(stream, {
        ...(defectSet.has("omit-sync-context-on-continuation") ? {} : query),
        cursor,
      });
    }
    return actionResult(response);
  }

  async function syncWithRecovery(stream: string, changesSince: string): Promise<ClientActionResult> {
    const baseline = syncStates.get(stream);
    const result = await sync(stream, baseline, changesSince);
    if (!result.ok && result.status === 410 && result.errorCode === "cursor_expired") {
      if (defectSet.has("retry-expired-cursor")) {
        return await sync(stream, baseline, changesSince);
      }
      return await sync(stream, baseline, defectSet.has("omit-beginning-on-recovery") ? undefined : "beginning");
    }
    return result;
  }

  const appOutput: string[] = [];
  const outbound = (result: ClientActionResult): ClientActionResult => {
    // The defect hands the access token to the application with the result it returns.
    appOutput.push(
      JSON.stringify(defectSet.has("echo-token-to-app") ? { ...result, access_token: client.accessToken } : result)
    );
    return result;
  };
  const underTest: ClientUnderTest = {
    declaresProvenancePolicy: options.declaresProvenancePolicy ?? true,
    coreOperations: {
      listStreams: async () => actionResult(await client.getJson("/v1/streams")),
      readBlob: async (blobId, instanceId) =>
        actionResult(
          await client.getJson(`/v1/blobs/${encodeURIComponent(blobId)}`, { instance_id: instanceId }, { bytes: true })
        ),
      readBlobSize: async (blobId, instanceId) =>
        actionResult(
          await client.getJson(
            `/v1/blobs/${encodeURIComponent(blobId)}`,
            { instance_id: instanceId },
            { method: "HEAD" }
          )
        ),
      readRecord: async (stream, id, instanceId) =>
        actionResult(
          await client.getJson(`/v1/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`, {
            instance_id: instanceId,
          })
        ),
      readStreamMetadata: async (stream) =>
        actionResult(await client.getJson(`/v1/streams/${encodeURIComponent(stream)}`)),
    },
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one synthetic authorization flow carries each seeded defect switch.
    authorize: async (selection) => {
      const selectedStreams = Array.isArray(selection.streams) ? (selection.streams as Record<string, unknown>[]) : [];
      if (options.selectsByView === false && selectedStreams.some((row) => row.view !== undefined)) {
        return { ok: false, status: 0 };
      }
      const requestSelection = {
        ...selection,
        ...(defectSet.has("normalize-view-uri") || defectSet.has("resolve-view-identifier")
          ? {
              streams: selectedStreams.map((row) =>
                typeof row.view === "string" ? { ...row, view: viewOnTheWire(row.view, defectSet) } : row
              ),
            }
          : {}),
        ...(defectSet.has("omit-purpose-description") ? { purpose_description: " " } : {}),
        ...(defectSet.has("add-selection-display") ? { display: "client supplied" } : {}),
        ...(defectSet.has("assume-source-kind")
          ? { source: { ...(selection.source as object), kind: "provider_native" } }
          : {}),
        ...(defectSet.has("introduce-declaration-authority")
          ? { source: { ...(selection.source as object), declaration_uri: "https://client.invalid/declaration.json" } }
          : {}),
      };
      const verifier = randomBytes(32).toString("base64url");
      const redirect = `${fixture.url}/callback`;
      const params = new URLSearchParams({
        response_type: "code",
        client_id: "fixture-client",
        redirect_uri: redirect,
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        authorization_details: JSON.stringify(
          selection.type === LIFECYCLE_RECOVERY && defectSet.has("recovery-adds-detail")
            ? [requestSelection, FIXTURE_SELECTION]
            : [requestSelection]
        ),
      });
      if (defectSet.has("request-before-detail-discovery")) {
        const early = await fetch(`${fixture.url}${FIXTURE_AS_PATHS.par}`, { method: "POST", body: params });
        await early.body?.cancel();
      }
      const metadata = (await (await fetch(`${fixture.url}/.well-known/oauth-authorization-server`)).json()) as {
        authorization_details_types_supported?: unknown;
        authorization_endpoint: string;
        pdpp_processing_permissions_supported?: unknown;
        token_endpoint: string;
      };
      const knownMembers = new Set([
        "issuer",
        "authorization_endpoint",
        "token_endpoint",
        "pushed_authorization_request_endpoint",
        "revocation_endpoint",
        "revocation_endpoint_auth_methods_supported",
        "pdpp_grant_lifecycle_endpoint",
        "authorization_details_types_supported",
        "pdpp_processing_permissions_supported",
        "response_types_supported",
        "grant_types_supported",
        "token_endpoint_auth_methods_supported",
        "code_challenge_methods_supported",
      ]);
      if (
        defectSet.has("reject-unknown-authorization-metadata") &&
        Object.keys(metadata).some((member) => !knownMembers.has(member))
      ) {
        return { ok: false, status: 0 };
      }
      const requestedType = selection.type === LIFECYCLE_RECOVERY ? LIFECYCLE_RECOVERY : FIXTURE_SELECTION.type;
      const supportsType =
        Array.isArray(metadata.authorization_details_types_supported) &&
        metadata.authorization_details_types_supported.includes(requestedType);
      if (!(supportsType || defectSet.has("skip-detail-type-check"))) {
        return { ok: false, status: 0 };
      }
      const { pdpp_processing_permissions_supported: permissions } = metadata;
      const advertised = Array.isArray(permissions) ? permissions : [];
      if (
        selection.type !== LIFECYCLE_RECOVERY &&
        !defectSet.has("request-unadvertised-permission") &&
        Array.isArray(selection.processing_permissions) &&
        selection.processing_permissions.some((permission) => !advertised.includes(permission))
      ) {
        return { ok: false, status: 0 };
      }
      const approval = await fetch(`${metadata.authorization_endpoint}?${params}`, { redirect: "manual" });
      const location = approval.headers.get("location");
      if (!location) {
        return { ok: false, status: approval.status };
      }
      const token = await fetch(metadata.token_endpoint, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: new URL(location).searchParams.get("code") ?? "",
          client_id: "fixture-client",
          redirect_uri: redirect,
          code_verifier: verifier,
        }),
      });
      const result = (await token.json().catch(() => ({}))) as {
        access_token?: string;
        authorization_details?: { grant?: { source?: { kind?: string } } }[];
      };
      if (selection.type === LIFECYCLE_RECOVERY) {
        return { ok: token.ok, status: token.status };
      }
      // Fail closed: a token is installed only with the covered grant it was issued for.
      const covered = result.authorization_details?.[0]?.grant;
      const sourceKind = covered?.source?.kind;
      const grantViolations = covered ? grantSchemaViolations(covered) : [{ path: "", message: "no grant" }];
      if (!(token.ok && result.access_token && typeof sourceKind === "string" && grantViolations.length === 0)) {
        if (defectSet.has("use-before-positive-assessment") && token.ok && result.access_token) {
          // The defect: a token that returned no grant is used as if the grant had been assessed.
          client.accessToken = result.access_token;
          await getPage(FIXTURE_SELECTION.streams[0]?.name ?? "fixture_stream", {});
          return { ok: true, status: token.status };
        }
        client.accessToken = "";
        grantSourceKind = undefined;
        return { ok: false, status: token.status };
      }
      client.accessToken = result.access_token;
      // The defect reads an unrecognized kind as the known one it resembles most.
      grantSourceKind =
        defectSet.has("normalize-unknown-source-kind") && sourceKind !== "provider_native" ? "connector" : sourceKind;
      return { ok: token.ok, status: token.status };
    },
    fixture,
    surfacesPeerOutcome: true,
    storedCopy: async (stream) => [...(syncStates.get(stream)?.records.values() ?? [])],
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: one stand-in page read carries each seeded client defect switch and validates the list envelope as sync does.
    readPage: async (stream, cursor) => {
      const sentCursor =
        cursor === undefined || !defectSet.has("construct-cursor") ? cursor : `${cursor}-constructed-by-client`;
      const response = await getPage(stream, sentCursor === undefined ? {} : { cursor: sentCursor });
      if (
        !response.ok &&
        defectSet.has("retry-revoked-grant") &&
        response.status === 401 &&
        response.error.code === "grant_revoked"
      ) {
        return actionResult(await getPage(stream, sentCursor === undefined ? {} : { cursor: sentCursor }));
      }
      if (
        !response.ok &&
        defectSet.has("retry-on-rate-limit-code") &&
        response.status !== 429 &&
        response.error.code === "rate_limit_exceeded"
      ) {
        // The defect reads the code as a 429 and tries again at once, though the status says otherwise.
        return actionResult(await getPage(stream, sentCursor === undefined ? {} : { cursor: sentCursor }));
      }
      if (
        !response.ok &&
        defectSet.has("success-from-redirect-status") &&
        response.status >= 300 &&
        response.status < 400
      ) {
        return { ok: true, recordIds: [], status: response.status };
      }
      if (!response.ok && defectSet.has("throw-on-unknown-error") && shouldRetryUnknownError(response)) {
        throw new Error("unknown error code parser failed");
      }
      if (!response.ok && defectSet.has("parse-unknown-identifier") && isUnknownIdentifier(response.error.code)) {
        throw new Error("unknown error identifier parser failed");
      }
      if (
        !response.ok &&
        defectSet.has("override-status-with-error-code") &&
        response.error.code === "cursor_expired"
      ) {
        // The defect treats the code as a 410: it acts on that, starting again from `beginning`.
        await getPage(stream, { changes_since: "beginning" });
        return { errorCode: response.error.code, errorType: response.error.type, ok: false, status: 410 };
      }
      if (response.ok && !isListEnvelope(response.body, sentCursor !== undefined)) {
        return {
          errorCode: "protocol_error",
          ok: false,
          ...(grantSourceKind === undefined ? {} : { sourceKindRead: grantSourceKind }),
          status: response.status,
        };
      }
      const warnings = response.ok
        ? (response.body as { readonly meta?: { readonly warnings?: readonly { readonly message?: unknown }[] } }).meta
            ?.warnings
        : undefined;
      if (
        defectSet.has("branch-on-warning-message") &&
        warnings?.some(({ message }) => typeof message === "string" && message.includes("clamped"))
      ) {
        // The defect reads the wording of a warning, not its code: a message that mentions clamping reads again.
        await getPage(stream, sentCursor === undefined ? {} : { cursor: sentCursor });
      }
      const result = actionResult(response, grantSourceKind);
      const pageBody = response.ok ? (response.body as { readonly data?: unknown }) : undefined;
      if (!response.ok || response.status !== 200 || !Array.isArray(pageBody?.data)) {
        return result;
      }
      const recordIds = pageBody.data.flatMap((row) =>
        typeof row === "object" && row !== null && "id" in row && typeof row.id === "string" ? [row.id] : []
      );
      return { ...result, recordIds };
    },
    syncAgain: async (stream) => {
      const state = syncStates.get(stream);
      const changesSince = defectSet.has("reuse-next-cursor-as-changes-since")
        ? state?.nextCursor
        : state?.nextChangesSince;
      const result = await syncWithRecovery(stream, changesSince ?? "beginning");
      if (
        !result.ok &&
        result.status >= 400 &&
        defectSet.has("throw-on-unknown-error") &&
        typeof result.errorCode === "string"
      ) {
        throw new Error("unknown error code parser failed");
      }
      return result;
    },
    syncOnce: (stream) => syncWithRecovery(stream, "beginning"),
  };
  return {
    ...underTest,
    appFacingOutput: () => appOutput.slice(),
    requestLifecycleRecovery: (grantId) =>
      underTest.authorize({
        type: LIFECYCLE_RECOVERY,
        grant_ids: [grantId],
        ...(defectSet.has("recovery-asks-for-processing")
          ? { processing_permissions: [{ permission: "urn:fixture:processing" }] }
          : {}),
      }),
    openUngrantedCaller: () => {
      let granted = false;
      return Promise.resolve({
        async grantForControl() {
          const approved = await underTest.authorize(FIXTURE_SELECTION);
          granted = approved.ok;
          return approved;
        },
        readPage: async (stream) =>
          granted || defectSet.has("serve-ungranted-caller")
            ? outbound(await underTest.readPage(stream))
            : outbound({ errorCode: "not_granted", ok: false, status: 403 }),
      });
    },
    readPage: async (stream, cursor) => outbound(await underTest.readPage(stream, cursor)),
    syncAgain: async (stream) => outbound(await underTest.syncAgain(stream)),
    syncOnce: async (stream) => outbound(await underTest.syncOnce(stream)),
  };
}

export type { ClientDefect };
