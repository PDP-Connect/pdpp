// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PdppResponse } from "./http.ts";
import type { LifecycleDisposition, LifecycleFixture, LifecycleGrantFixture } from "./lifecycle-deployment.ts";
import type { LifecycleProcessingProfile } from "./processing-lifecycle.ts";

export type OwnerEndingScope = { readonly grantId: string } | { readonly clientId: string };
export type OwnerHistoryView = "ending" | "erasure" | "security" | "decommission";

/** Source path, or a field in the unique returned row whose key equals the requested grant ID. */
export type OwnerCaptureField = string | { readonly list: string; readonly key: string; readonly field: string };

/**
 * Destination-to-source paths. Paths are dot-delimited property names; destination .0 can
 * place a selected row in a single-row array. No defaults, conversions, or executable values.
 */
export type OwnerCaptureProjection = Readonly<Record<string, OwnerCaptureField>>;

export type OwnerCaptureView = "inventory" | "instruction" | "securityEnd" | "review" | "submit" | OwnerHistoryView;
export type OwnerCaptureShape = "text" | "nullable-text" | "flag" | "text-list" | "object" | "rows" | "json";

function ownerRowDestinations(
  fields: Readonly<Record<string, OwnerCaptureShape>>
): Readonly<Record<string, OwnerCaptureShape>> {
  return {
    grants: "rows",
    "grants.0.grantId": "text",
    ...Object.fromEntries(Object.entries(fields).map(([field, shape]) => [`grants.0.${field}`, shape])),
  };
}

// Destination names are the canonical fields these suite views actually inspect, not arbitrary aliases.
export const OWNER_CAPTURE_DESTINATIONS: Readonly<
  Record<OwnerCaptureView, Readonly<Record<string, OwnerCaptureShape>>>
> = {
  inventory: { interfaces: "rows", "interfaces.0.id": "text", "interfaces.0.kind": "text" },
  instruction: {
    grantId: "text",
    instruction: "object",
    "instruction.instruction_id": "text",
    "instruction.accepted_at": "text",
    "instruction.effective_at": "text",
    "instruction.stop_use_by": "text",
    firstReturnedAt: "text",
    reports: "rows",
    "reports.0.report": "text",
    "reports.0.reported_at": "text",
    "reports.0.recorded_at": "text",
    "reports.0.retained_until": "text",
    "reports.0.retention_basis": "text",
    "reports.0.retention_scope": "text",
  },
  // The security action is checked by status; there is no bound history capture called "ending".
  securityEnd: {},
  ending: {},
  erasure: ownerRowDestinations({
    stage: "text",
    receipt: "nullable-text",
    deletionDate: "nullable-text",
    processingStopsBy: "text",
    retainedUntil: "text",
  }),
  security: ownerRowDestinations({
    choices: "text-list",
    selected: "nullable-text",
    stage: "text",
    readState: "text",
    reason: "text",
  }),
  decommission: ownerRowDestinations({
    choices: "text-list",
    selected: "nullable-text",
    stage: "text",
    deliveryWarning: "text",
  }),
  review: {
    grantId: "text",
    ...ownerRowDestinations({
      choices: "text-list",
      selected: "nullable-text",
      effect: "text",
      readState: "text",
      keep: "object",
      "keep.purpose": "text",
      "keep.allowsNewUse": "flag",
      "keep.independentRecipientDisclosure": "flag",
      "keep.ordinarySurvivingUse": "text",
      "keep.retention": "json",
      delete: "object",
    }),
  },
  submit: { grantId: "text", complete: "flag", ...ownerRowDestinations({ stage: "text" }) },
};

/**
 * Target-owned capture contracts for the disposable namespace. These fields are a suite projection,
 * not Core wire fields. Undeclared projections use the observed body unchanged. The suite applies a
 * declared projection only to its own captured wire response, never to a kit-projected reply.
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
        | "issuance"
        | "introspection"
        | "securityEnd"
        | "read"
        | Exclude<OwnerHistoryView, "ending">,
        string
      >
    >
  >;
  /** Names the actual failure domains exercised by failNextInstructionWrite and reopenInstructions. */
  readonly instructionFailureDomains?: readonly string[];
  /** Target's deployment claim, registration, or metadata supporting profile applicability. */
  readonly processing?: { readonly supported: boolean; readonly source: string };
  readonly projections?: Readonly<
    Partial<Record<Exclude<OwnerCaptureView, "review" | "submit">, OwnerCaptureProjection>>
  >;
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
  readonly receipt?: string;
  readonly retainedUntil?: string;
  readonly selected?: string | null;
  readonly stage?: string;
}

export interface OwnerEndingSurface {
  readonly endpoint?: string;
  /** Identity and endpoint matching { interfaces: [{ id, kind }] } in the deployed inventory. */
  readonly id?: string;
  readonly kind: "interactive" | "programmatic";
  readonly projections?: Readonly<Partial<Record<"review" | "submit", OwnerCaptureProjection>>>;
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

export interface OwnerLifecycleHistory {
  /** Leave absent if the suite cannot capture and bind the deployed surface. */
  readonly captures?: OwnerLifecycleCapture;
  /** Two separately registered clients at this issuer, both available through ordinary issue(). */
  readonly clients?: readonly [string, string];
  /** Exercise the issuer's lifecycle-only compromise control on an issued credential. */
  disableLifecycle?: (token: string) => Promise<void>;
  /** Enable a disposable lifecycle query quota and exercise its actual HTTP 429 responses. */
  enableQueryLimit?: () => Promise<void>;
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
  /** An unissued credential using the same syntax as the issuer’s ordinary tokens. */
  unknownToken?: () => Promise<string>;
  /** Capture actual owner-visible content after independently performing the action. */
  view: (view: Exclude<OwnerHistoryView, "ending">) => Promise<PdppResponse>;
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

export type OwnerLifecycleFixture = Omit<LifecycleFixture, "issue"> & {
  readonly issue: (options: Parameters<LifecycleFixture["issue"]>[0]) => Promise<OwnerLifecycleGrant | null>;
  readonly ownerHistory?: OwnerLifecycleHistory;
  /** Open the independently registered profile for an advertised permission in this disposable namespace. */
  readonly openProcessingProfile?: (permission: string) => Promise<LifecycleProcessingProfile | null>;
  readonly now: () => number;
  /** Captured OAuth token exchange after ordinary owner approval of the recovery detail. */
  readonly recoverWithCapture?: (clientId: string, grants: readonly string[]) => Promise<PdppResponse | null>;
};

export type OwnerHistoryFixture = OwnerLifecycleFixture & { readonly ownerHistory: OwnerLifecycleHistory };
