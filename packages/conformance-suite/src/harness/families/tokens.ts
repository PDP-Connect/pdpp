// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";

export interface TokenLifecycleControls extends FamilyControls {
  /** Interrupt the next accepted RFC 7009 request after applying it and before responding. */
  crashAfterNextRevocation: () => Promise<void>;
  /** Arrange an owner ending for a synthetic grant. */
  endGrant: (grantId: string, disposition: "keep" | "delete") => Promise<void>;
}

/** What the owner decides when approving a token case's authorization request. */
export interface TokenOwnerChoice {
  /** The grant expiry the owner sets at review, as an ISO 8601 date-time. */
  readonly expiresAt?: string;
}

export interface TokenLifecycleFamily extends ConformanceFamily<"tokens", TokenLifecycleControls> {
  /**
   * The owner's approval of a pending authorization request. It receives the authorization URL
   * the client would send the owner to and returns the callback URL the AS redirects to after the
   * owner approves, or null when the owner interaction was not reachable. A target that approves
   * without an interactive owner omits it; a case that needs an owner choice then reads Not
   * verified, naming this input.
   */
  readonly approve?: (authorizationUrl: string, choice?: TokenOwnerChoice) => Promise<string | null>;
  readonly client: {
    readonly id: string;
    readonly redirectUri: string;
    readonly authentication: "public" | "confidential";
    readonly headers?: Readonly<Record<string, string>>;
  };
  /** RFC 7662 result or the actual co-located equivalent used by the RS. */
  introspect: (token: string) => Promise<unknown>;
  readonly metadataUrl: string;
  /** A synthetic selection the adapter can arrange through normal OAuth. */
  readonly ordinaryDetail: Readonly<Record<string, unknown>>;
  /** Ordinary read with the token under the selected 0.1 contract. */
  read: (token: string) => Promise<Response>;
}

export type TokenLifecycleFault =
  | "AS-8"
  | "AS-9"
  | "AS-10"
  | "AS-20"
  | "AS-25"
  | "AS-32"
  | "AS-35"
  | "AS-39"
  | "AS-40"
  | "AS-47"
  | "AS-44c"
  | "AS-44i"
  | "RS-19";
export type TokenLifecycleStandIn = StandInFamily<TokenLifecycleFamily, TokenLifecycleControls, TokenLifecycleFault>;

export const TOKEN_LIFECYCLE_FAULTS = [
  "AS-8",
  "AS-9",
  "AS-10",
  "AS-20",
  "AS-25",
  "AS-32",
  "AS-35",
  "AS-39",
  "AS-40",
  "AS-47",
  "AS-44c",
  "AS-44i",
  "RS-19",
] as const satisfies readonly TokenLifecycleFault[];

export const TOKEN_LIFECYCLE_MEMORY_LIMIT =
  "Grant state lives in memory. Listener restart and response interruption preserve it only within the same process. No durable-storage, process-crash, restore, or failover evidence.";
