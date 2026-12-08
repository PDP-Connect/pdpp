// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PdppResponse } from "./http.ts";
import type { LifecycleDisposition, LifecycleFixture, LifecycleGrantFixture } from "./lifecycle-deployment.ts";

export type OwnerEndingScope = { readonly grantId: string } | { readonly clientId: string };
export type OwnerHistoryView = "ending" | "erasure" | "security" | "decommission";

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
        "inventory" | "instruction" | "issuance" | "securityEnd" | "read" | Exclude<OwnerHistoryView, "ending">,
        string
      >
    >
  >;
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
  /** Read the actual owner review. The target resolves the affected set from the scope. */
  review?: (scope: OwnerEndingScope) => Promise<PdppResponse>;
  /**
   * Submit exact per-grant choices, including absence and malformed values during negative tests.
   * The actual owner action exposes { complete, grants: [{ grantId, stage }] } when available.
   * Here complete means all requested effects are durable. A pending action is not complete.
   */
  submit: (scope: OwnerEndingScope, choices: Readonly<Record<string, LifecycleDisposition>>) => Promise<PdppResponse>;
}

export interface OwnerLifecycleHistory {
  /** Leave absent if the suite cannot capture and bind the deployed surface. */
  readonly captures?: OwnerLifecycleCapture;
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
  /**
   * Arrange a distinct grant for the same client and data under an implemented profile. The
   * returned handle and proposed stop time are fixture inputs. A verdict also needs an
   * independent issued-authority capture and a registered profile's cessation rule.
   */
  issueProcessingControl?: (readingGrant: LifecycleGrantFixture) => Promise<{
    readonly grantId: string;
    readonly stopUseBy: string;
  } | null>;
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
  /** Capture actual owner-visible content after independently performing the action. */
  view: (view: Exclude<OwnerHistoryView, "ending">) => Promise<PdppResponse>;
}

/**
 * Open a disposable owner/client namespace against the deployed issuer. Drive real OAuth,
 * ordinary reads and owner operations, with a controllable test clock. Supply independent
 * owner and history readbacks. Populate replies from observed exchanges or captured owner
 * content and preserve missing or unexpected fields. Use PreconditionFailed for unavailable inputs.
 */
export type OwnerLifecycleGrant = LifecycleGrantFixture & {
  /** Captured ordinary OAuth token response carrying the immutable issued grant. */
  readonly issuanceCapture?: PdppResponse;
};

export type OwnerLifecycleFixture = Omit<LifecycleFixture, "issue"> & {
  readonly issue: (options: Parameters<LifecycleFixture["issue"]>[0]) => Promise<OwnerLifecycleGrant | null>;
  readonly ownerHistory?: OwnerLifecycleHistory;
  readonly now: () => number;
};

export type OwnerHistoryFixture = OwnerLifecycleFixture & { readonly ownerHistory: OwnerLifecycleHistory };
