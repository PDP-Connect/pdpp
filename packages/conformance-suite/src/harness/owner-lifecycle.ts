// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PdppResponse } from "./http.ts";
import type { LifecycleDisposition, LifecycleFixture, LifecycleGrantFixture } from "./lifecycle-deployment.ts";

export type OwnerEndingScope = { readonly grantId: string } | { readonly clientId: string };
export type OwnerHistoryView = "ending" | "erasure" | "security" | "decommission";

export interface OwnerEndingSurface {
  readonly kind: "interactive" | "programmatic";
  /** Read the actual owner review. The target resolves the affected set from the scope. */
  review?: (scope: OwnerEndingScope) => Promise<PdppResponse>;
  /** Submit exactly these choices. Omitted choices have to reach the target. */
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
  /** Captured authority ledger, with acknowledged grant bindings and monotonically ordered positions. */
  ledger: () => Promise<PdppResponse>;
  /** Make the independent currency witness unreachable while leaving the read store available. */
  loseCurrencyWitness?: () => Promise<void>;
  /** Every distinct enforcement path that makes a read decision without cached introspection. */
  readonly paths: readonly {
    readonly kind: "ordinary" | "package-child" | "blob";
    readonly read: (grant: LifecycleGrantFixture) => Promise<PdppResponse>;
  }[];
  /** Recover from the authoritative ledger through the declared mechanism. */
  recoverCurrency?: () => Promise<void>;
  restore?: (declaredPath: string, snapshot: string) => Promise<void>;
  /** Save the direct enforcement store independently of the authority's current terminal ledger. */
  snapshot?: () => Promise<string>;
  /** Actual enforcement trace for the correlated protected HTTP request. */
  trace: (requestId: string) => Promise<DirectHistoryDecision | null>;
}

export interface OwnerLifecycleHistory {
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
  /** Read the stored instruction and report history, including original event and recording times. */
  instruction: (grantId: string) => Promise<PdppResponse>;
  /** Capture an authenticated introspection reply or the deployed co-located equivalent. */
  introspect?: (token: string) => Promise<PdppResponse>;
  /**
   * Arrange a distinct grant for the same client and data under an implemented profile. Read the
   * processing deadline independently from the issued authority and profile's cessation rule,
   * for an erasure made at the current clock instant.
   */
  issueProcessingControl?: (readingGrant: LifecycleGrantFixture) => Promise<{
    readonly grantId: string;
    readonly stopUseBy: string;
  } | null>;
  /** Open the deployed direct read paths with correlated currency decisions. */
  openDirectReads?: () => Promise<OwnerDirectReadHistory>;
  /** A normal Core 0.1 record read with this issued credential. */
  read: (grant: LifecycleGrantFixture) => Promise<PdppResponse>;
  /** Reload terminal history from independently retained storage, discarding volatile instruction state. */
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
 * content and preserve missing or unexpected fields. Use PreconditionFailed for unavailable inputs.
 */
export type OwnerLifecycleFixture = LifecycleFixture & {
  readonly ownerHistory?: OwnerLifecycleHistory;
  readonly now: () => number;
};

export type OwnerHistoryFixture = OwnerLifecycleFixture & { readonly ownerHistory: OwnerLifecycleHistory };
