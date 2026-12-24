// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PdppResponse } from "./http.ts";
import type { LifecycleDisposition, LifecycleFixture, LifecycleGrantFixture } from "./lifecycle-deployment.ts";
import type { OwnerViewDeclaration } from "./owner-view-decoder.ts";
import type { LifecycleProcessingProfile } from "./processing-lifecycle.ts";

export type OwnerEndingScope = { readonly grantId: string } | { readonly clientId: string };
/**
 * `unrequested` is the owner's display of the grants the owner has, read after an ending the owner did not ask for (the
 * ended grant, why, and whether the choice is offered). `offer` is the owner's review of what a disposition would record
 * for one named grant (the choices it shows and whether any is preselected).
 */
export type OwnerHistoryView = "ending" | "erasure" | "security" | "decommission" | "unrequested" | "offer";

/**
 * Target-owned JSON capture contracts for the disposable namespace. These fields are a suite
 * projection, not Core wire fields. Supply an actual target surface that exposes them directly,
 * using the harness HTTP request function. A hook that reconstructs JSON from settings, a protocol
 * reply, or the expected answer cannot serve as owner display or storage evidence.
 */
export interface OwnerLifecycleCapture {
  /** Largest measurement error of the controlled AS clock and timestamp resolution, in ms. */
  readonly clockUncertaintyMs?: number;
  /** Deployment inventory of every reachable ending interface, including MCP and APIs. */
  endingInventory?: () => Promise<PdppResponse>;
  /** Exact URLs without query strings. The configured deployment is the source of this binding. */
  readonly endpoints: Readonly<
    Partial<
      Record<
        | "inventory"
        | "instruction"
        | "historyCurrency"
        | "issuance"
        | "introspection"
        | "securityEnd"
        | "unrequestedEnd"
        | "read"
        | Exclude<OwnerHistoryView, "ending">,
        string
      >
    >
  >;
  /**
   * Declared decoders (data, not code) for owner-view, ending and stored-history answers whose body is
   * not the built-in { grants: [{ grantId, … }] } / { reports: […] } shape. See owner-view-decoder.ts.
   * Without a matching declaration such an answer is Not run, naming `ownerLifecycleView`.
   */
  readonly ownerLifecycleView?: readonly OwnerViewDeclaration[];
  /** Names the actual failure domains exercised by failNextInstructionWrite and reopenInstructions. */
  readonly instructionFailureDomains?: readonly string[];
  /** Target's deployment claim, registration, or metadata supporting profile applicability. */
  readonly processing?: { readonly supported: boolean; readonly source: string };
}

/**
 * The owner review/view JSON is { grants: OwnerLifecycleRow[] }. Missing fields remain omitted.
 * Labels for Core stages can use either these canonical words or those used in §7.15. Text is
 * the complete content the owner saw for the sampled grant, including the applicable notice.
 */
export interface OwnerLifecycleRow {
  readonly choices?: readonly string[];
  readonly delete?: Readonly<Record<string, string | readonly string[]>>;
  readonly deletionDate?: string;
  readonly deliveryWarning?: string;
  readonly effect?: "end-grant" | "record-disposition";
  readonly grantId: string;
  readonly keep?: {
    readonly purpose?: string;
    readonly allowsNewUse?: boolean;
    readonly independentRecipientDisclosure?: boolean;
    readonly ordinarySurvivingUse?: string;
    readonly retention?: unknown;
  };
  readonly processingStopsBy?: string;
  readonly readState?: string;
  readonly reason?: string;
  /** Free text shown for why the grant ended, when the product keeps it apart from a reason code carried in `reason`. */
  readonly reasonDetail?: string;
  readonly receipt?: string;
  readonly retainedUntil?: string;
  readonly selected?: string | null;
  readonly stage?: string;
}

export interface OwnerEndingSurface {
  readonly endpoint?: string;
  /** Endpoint the submit action is sent to when it differs from the review endpoint. Defaults to `endpoint`. */
  readonly submitEndpoint?: string;
  /** Identity and endpoint matching { interfaces: [{ id, kind }] } in the deployed inventory. */
  readonly id?: string;
  readonly kind: "interactive" | "programmatic";
  /** Exact declared review address for this evaluated scope, including identifying query members. */
  readonly reviewEndpointFor?: (scope: OwnerEndingScope) => string | undefined;
  /** Read the actual owner review. The target resolves the affected set from the scope. */
  review?: (scope: OwnerEndingScope) => Promise<PdppResponse>;
  /** Capture the actual confirmation view after the owner selects a disposition. */
  reviewDisposition?: (scope: OwnerEndingScope, choice: LifecycleDisposition) => Promise<PdppResponse>;
  /**
   * Submit exact per-grant choices, including absence and malformed values during negative tests.
   * The actual owner action exposes { complete, grants: [{ grantId, stage }] } when available.
   * Here complete means all requested effects are durable. A pending action is not complete.
   */
  submit: (scope: OwnerEndingScope, choices: Readonly<Record<string, LifecycleDisposition>>) => Promise<PdppResponse>;
}

export interface DirectHistoryDecision {
  readonly currency: "current" | "unknown" | "unchecked";
  /** Ordered local store positions seen while establishing currency. */
  readonly observedPositions: readonly number[];
  /** The protected reply's Request-Id. */
  readonly requestId: string;
  readonly startedAt: number;
  /** Ordered positions actually used by the decision, compared locally with the owner ledger. */
  readonly usedPositions: readonly number[];
}

export interface OwnerDirectReadHistory {
  /** Mechanism and declared paths captured from the deployment's durability statement. */
  durability?: () => Promise<PdppResponse>;
  /** Bound HTTP surfaces for the enforcement inventory, durable ledger, and actual decision trace. */
  readonly endpoints: Readonly<Record<"inventory" | "ledger" | "trace", string> & { durability?: string }>;
  /** Target-owned inventory: { paths: [{ id, kind, endpoint }] }. */
  inventory: () => Promise<PdppResponse>;
  /** Captured authority ledger, with acknowledged grant bindings and monotonically ordered positions. */
  ledger: () => Promise<PdppResponse>;
  /** Make the independent currency witness unreachable while leaving the read store available. */
  loseCurrencyWitness?: () => Promise<void>;
  /** Every distinct enforcement path that makes a read decision without cached introspection. */
  readonly paths: readonly {
    readonly endpoint: string;
    readonly id: string;
    readonly kind: "ordinary" | "package-child" | "blob";
    readonly read: (grant: LifecycleGrantFixture) => Promise<PdppResponse>;
  }[];
  /** Recover from the authoritative ledger through the declared mechanism. */
  recoverCurrency?: () => Promise<void>;
  restore?: (declaredPath: string, snapshot: string) => Promise<void>;
  /** Save the direct enforcement store independently of the authority's current terminal ledger. */
  snapshot?: () => Promise<string>;
  /** Captured DirectHistoryDecision JSON from the enforcement trace for the protected HTTP request. */
  trace: (requestId: string) => Promise<PdppResponse>;
}

/** The restore a deployment declares its mechanism detects when only the authorization database is put back (Core 1814). */
export const DATABASE_ONLY_RESTORE = "database-only" as const;

/**
 * What one stop-copy-start step recorded. The digests are sha256 hex of whole files; `bootAnswer` is the server's own
 * reply to the owner's history read after the restart. Times are the wall clock when the server stopped and when it
 * answered again. Nothing in it is edited.
 */
export interface DatabaseOnlyStep {
  readonly action: "snapshot" | "restore";
  /** The run-scoped copy this step made (snapshot) or put back (restore). */
  readonly backup: string;
  readonly bootAnswer: PdppResponse;
  readonly digests: Readonly<Record<string, string>>;
  readonly startedAt: number;
  readonly stoppedAt: number;
}

/**
 * A plain declared restore of the authorization database alone, taken as the operator would: a file copy of the
 * stopped server, put back over the live database while the history anchor file stays as it is. The suite never
 * changes the copy, holds the product at an internal step or moves a clock.
 */
export interface DatabaseOnlyRestore {
  /** The declared restore name. A case requires it by name. */
  readonly name: typeof DATABASE_ONLY_RESTORE;
  /** Where the deployment states that the mechanism detects this path. */
  readonly declaredBy: string;
  /** The owner's history read: GET /owner/lifecycle/history. */
  history: () => Promise<PdppResponse>;
  /** Put a copy (the latest when none is named) back over the live database, leaving the anchor untouched, and start the server. */
  restore: (backup?: string) => Promise<DatabaseOnlyStep>;
  /** Stop, copy the database to a run-scoped backup, start. */
  snapshot: () => Promise<DatabaseOnlyStep>;
}

export interface OwnerLifecycleHistory {
  /** Leave absent if the suite cannot capture and bind the deployed surface. */
  readonly captures?: OwnerLifecycleCapture;
  /** The declared database-only restore, for a deployment whose mechanism detects it. */
  readonly databaseOnlyRestore?: DatabaseOnlyRestore;
  /** Two separately registered clients at this issuer, both available through ordinary issue(). */
  readonly clients?: readonly [string, string];
  /** Exercise the issuer's lifecycle-only compromise control on an issued credential. */
  disableLifecycle?: (token: string) => Promise<void>;
  /** Enable a disposable lifecycle query quota and exercise its actual HTTP 429 responses. */
  enableQueryLimit?: () => Promise<void>;
  /** The product's own statement that it does not rate-limit lifecycle queries (`absentCapabilities.lifecycle-query-limit`). */
  queryLimitAbsent?: string;
  /** Every reachable owner-ending surface for the fixture scope. */
  readonly endingSurfaces: readonly OwnerEndingSurface[];
  /** Exercise a real failed instruction write at the storage boundary before acknowledgement. */
  failNextInstructionWrite?: () => Promise<void>;
  /**
   * Read the stored record independently of the client response: { grantId, instruction?, firstReturnedAt?,
   * reports }. Instruction and report members use Core's names. An absent instruction/return time
   * stays absent. Preserve event and recording times and report ordering.
   */
  instruction: (grantId: string) => Promise<PdppResponse>;
  /** Capture an authenticated introspection reply or the deployed co-located equivalent. */
  introspect?: (token: string) => Promise<PdppResponse>;
  /**
   * Arrange a distinct grant for the same client and data under an implemented profile. The
   * returned handle and proposed stop time are fixture inputs. A verdict also needs an
   * independent issued-authority capture and a registered profile's cessation rule.
   */
  issueProcessingControl?: (readingGrant: LifecycleGrantFixture) => Promise<{
    readonly grantId: string;
    readonly stopUseBy: string;
  } | null>;
  /** Open the deployed direct read paths with correlated currency decisions. */
  openDirectReads?: () => Promise<OwnerDirectReadHistory>;
  /** Read the owner's actual status endpoint, which says whether history is current. */
  historyCurrency?: () => Promise<PdppResponse>;
  /** A normal Core 0.1 record read with this issued credential. */
  read: (grant: LifecycleGrantFixture) => Promise<PdppResponse>;
  /**
   * Reload instructions and their terminal grant effects from the declared durable history, after
   * discarding the corresponding volatile state. This hook does not cover report history,
   * credentials, or other stores unless the deployment explicitly exercises those domains.
   */
  reopenInstructions?: () => Promise<void>;
  /** Exercise a security ending with the supplied operator reason. */
  securityEnd: (grantId: string, reason: string) => Promise<PdppResponse>;
  /**
   * End a grant the owner did not ask to end (Core 1572), through the ordinary route the deployment offers for it: the
   * grant's own client revokes its credential, with no disposition and no owner direction. Absent when the deployment
   * has no such route. The suite then stops with this control named; nothing answers in the product's place.
   */
  unrequestedEnd?: (grant: LifecycleGrantFixture) => Promise<PdppResponse>;
  /** An unissued credential using the same syntax as the issuer’s ordinary tokens. */
  unknownToken?: () => Promise<string>;
  /** Capture actual owner-visible content after independently performing the action. */
  view: (view: Exclude<OwnerHistoryView, "ending">, grantId?: string) => Promise<PdppResponse>;
}

/**
 * Open a disposable owner/client namespace against the deployed issuer. Drive real OAuth,
 * ordinary reads and owner operations, with a controllable test clock. Supply independent
 * owner and history readbacks. Populate replies from observed exchanges or captured owner
 * content and preserve missing or unexpected fields. Throw `stop.control` or `stop.fixture` for unavailable inputs.
 */
export type OwnerLifecycleGrant = LifecycleGrantFixture & {
  /** Captured ordinary OAuth token response carrying the immutable issued grant. */
  readonly issuanceCapture?: PdppResponse;
};

/** Optional per-attempt diagnostic; absence of evidence still yields the same fixture stop. */
export type OwnerIssueDiagnostic = {
  readonly stage: "fixture-client" | "authorization" | "redeem" | "issued-grant";
  readonly status: number | undefined;
  readonly error: unknown;
};

export type OwnerLifecycleFixture = Omit<LifecycleFixture, "issue"> & {
  readonly issue: (
    options: Parameters<LifecycleFixture["issue"]>[0],
    diagnostic?: (failure: OwnerIssueDiagnostic) => void
  ) => Promise<OwnerLifecycleGrant | null>;
  readonly ownerHistory?: OwnerLifecycleHistory;
  /** Open the independently registered profile for an advertised permission in this disposable namespace. */
  readonly openProcessingProfile?: (permission: string) => Promise<LifecycleProcessingProfile | null>;
  readonly now: () => number;
  /** Captured OAuth token exchange after ordinary owner approval of the recovery detail. */
  readonly recoverWithCapture?: (clientId: string, grants: readonly string[]) => Promise<PdppResponse | null>;
};

export type OwnerHistoryFixture = OwnerLifecycleFixture & { readonly ownerHistory: OwnerLifecycleHistory };
