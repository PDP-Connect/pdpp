// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { PdppResponse } from "./http.ts";
import type { LifecycleGrantFixture } from "./lifecycle-deployment.ts";
import type { ProcessingRegistration } from "./processing-profile.ts";

export interface ProcessingBinding {
  readonly acquisitionGrantId: string;
  readonly clientId: string;
  readonly grantId: string;
  readonly permission: string;
  readonly recordId: string;
}

export interface ProcessingClaims extends ProcessingBinding {
  readonly expiresAt: number;
  readonly issuedAt: number;
}

export type ProcessingIssuance =
  | { readonly kind: "issued"; readonly credential: string }
  | { readonly kind: "refused" };

export interface ProcessingVerifier {
  /** Generate a local disposable signer independent of the deployed issuer and of the verifier. */
  readonly createSigner: () => {
    readonly publicKey: string;
    readonly sign: (claims: ProcessingClaims) => string;
  };
  readonly name: string;
  /** Verify the credential, its expected bindings and active interval. Return null for an invalid vector. */
  readonly verify: (
    credential: string,
    publicKey: string,
    binding: ProcessingBinding,
    at: number
  ) => Promise<ProcessingClaims | null>;
}

/** Profile binding for an isolated run. Only the exchange operations contact the assessed implementation. */
export interface LifecycleProcessingProfile {
  /** Decode the observed profile response. Ambiguous replies are not issuance refusals. */
  readonly decode: (reply: PdppResponse) => ProcessingIssuance | null;
  /** Request and explicitly approve the separate processing detail via the ordinary authorization flow. */
  readonly grant: (expiresAt?: number) => Promise<LifecycleGrantFixture | null>;
  /** Send the same authenticated issuance request before and after the deciding event. */
  readonly issue: (binding: ProcessingBinding) => Promise<PdppResponse>;
  /** Fix the deployment's profile verification key before observing any deciding exchanges. */
  readonly publicKey: string;
  /**
   * Send the supplied bearer through the normal protected endpoint for this acquired record.
   * When context is provided, the cooperating issuer must attach the observed processing grant
   * but provide no ordinary read authority for the bearer. Return null if that input cannot be observed.
   */
  readonly read: (
    bearer: string,
    binding: ProcessingBinding,
    context?: LifecycleGrantFixture
  ) => Promise<PdppResponse | null>;
  readonly registration: ProcessingRegistration & {
    /**
     * Public approval obtained from the registry and reviewed independently before testing.
     * Normalize this registration from the approval, including the immutable defining document
     * digest. The deployed issuer's own advertisement is not registration evidence.
     */
    readonly source: string;
    readonly profileDocument: Uint8Array;
    readonly approvalDocument: Uint8Array;
    /** The suite's pinned stand-in only. This witness is not a public registration. */
    readonly calibration?: true;
  };
  readonly verifier: ProcessingVerifier;
}
