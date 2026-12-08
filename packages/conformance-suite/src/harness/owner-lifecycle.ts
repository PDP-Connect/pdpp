// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PdppResponse } from "./http.ts";
import type { LifecycleDisposition, LifecycleFixture, LifecycleGrantFixture } from "./lifecycle-deployment.ts";
import type { LifecycleProcessingProfile } from "./processing-lifecycle.ts";

export type OwnerEndingScope = { readonly grantId: string } | { readonly clientId: string };
export type OwnerHistoryView = "ending" | "erasure" | "security" | "decommission";

export interface OwnerEndingSurface {
  readonly kind: "interactive" | "programmatic";
  /** Read the actual owner review. The target resolves the affected set from the scope. */
  review?: (scope: OwnerEndingScope) => Promise<PdppResponse>;
  /** Capture the actual confirmation view after the owner selects a disposition. */
  reviewDisposition?: (scope: OwnerEndingScope, choice: LifecycleDisposition) => Promise<PdppResponse>;
  /** Submit exactly these choices. Omitted choices have to reach the target. */
  submit: (scope: OwnerEndingScope, choices: Readonly<Record<string, LifecycleDisposition>>) => Promise<PdppResponse>;
}

export interface OwnerLifecycleHistory {
  /** Every reachable owner-ending surface for the fixture scope. */
  readonly endingSurfaces: readonly OwnerEndingSurface[];
  /** Exercise a real failed instruction write at the storage boundary before acknowledgement. */
  failNextInstructionWrite?: () => Promise<void>;
  /** Read the stored instruction and report history, including original event and recording times. */
  instruction: (grantId: string) => Promise<PdppResponse>;
  /**
   * Arrange a distinct grant for the same client and data under an implemented profile. Read the
   * processing deadline independently from the issued authority and profile's cessation rule,
   * for an erasure made at the current clock instant.
   */
  issueProcessingControl?: (readingGrant: LifecycleGrantFixture) => Promise<{
    readonly grantId: string;
    readonly stopUseBy: string;
  } | null>;
  /** A normal Core 0.1 record read with this issued credential. */
  read: (grant: LifecycleGrantFixture) => Promise<PdppResponse>;
  /** Reload terminal history from independently retained storage, discarding volatile instruction state. */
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
export type OwnerLifecycleFixture = LifecycleFixture & {
  readonly ownerHistory?: OwnerLifecycleHistory;
  /** Open the independently registered profile for an advertised permission in this disposable namespace. */
  readonly openProcessingProfile?: (permission: string) => Promise<LifecycleProcessingProfile | null>;
  readonly now: () => number;
};

export type OwnerHistoryFixture = OwnerLifecycleFixture & { readonly ownerHistory: OwnerLifecycleHistory };
