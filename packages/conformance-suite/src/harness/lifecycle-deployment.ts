// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { DeploymentObservation } from "../report/result.ts";

export interface LifecycleGrantFixture {
  readonly accessToken: string;
  readonly clientId: string;
  readonly expiresAt: number;
  /** Fields in the issued grant, as observed in the authorization result. */
  readonly fields?: readonly string[];
  readonly grantId: string;
  /** Independently observed immutable approved grant from the deployment. */
  readonly issuedGrant?: unknown;
  /** Fresh normal endpoint authentication for confidential or proof-bound clients. */
  readonly lifecycleAuthentication?: (
    endpoint: string,
    token: string
  ) => Promise<{
    readonly fields?: Readonly<Record<string, string>>;
    readonly headers?: Readonly<Record<string, string>>;
  }>;
  readonly refreshToken?: string;
  readonly tokenExpiresAt: number;
}

export interface LifecycleOwnerView {
  readonly grants: readonly {
    readonly grantId: string;
    readonly choices: readonly string[];
    readonly selected?: string;
    readonly reason?: string;
    readonly stage?: "offered" | "recorded" | "sent" | "receipt-reported" | "completed" | "retained" | "pending";
    readonly receipt?: number;
    readonly retainedUntil?: string;
    readonly retainedHistory?: readonly {
      readonly retainedUntil: string;
      readonly reportedAt: number;
      readonly basis?: string;
      readonly scope?: string;
    }[];
    readonly deletionDate?: number;
    readonly deliveryWarning?: string;
  }[];
}

export type LifecycleDisposition = "keep" | "delete";
export type IssuancePath = "authorization-code" | "device-code" | "token-redelivery";
export type IssuanceAttempt = () => Promise<{ readonly status: number; readonly body: unknown }>;
export interface RevocationOptions {
  readonly clientAuthentication?: "public" | "confidential";
  readonly disposition?: LifecycleDisposition;
  readonly reportedAt?: number;
}

export interface LifecyclePackageFixture {
  readonly accessToken: string;
  readonly children: readonly [LifecycleGrantFixture, LifecycleGrantFixture];
  readonly refreshToken?: string;
  /** Raw token response from the successful package exchange. */
  readonly tokenResponseBody?: unknown;
}

export interface LifecycleIntrospectionProbe {
  /** Observe the positive result's original request timestamp and local cache lifetime. */
  cached?: (token: string) => Promise<{ readonly requestedAt: number; readonly lifetimeMs: number } | null>;
  /** Buffer the next computed positive result before delivery to the RS. The probe must bound its wait. */
  holdNextPositive?: () => Promise<{
    readonly computed: Promise<{ readonly requestedAt: number; readonly active: true } | null>;
    readonly release: () => Promise<void>;
  }>;
  /** Exercise the actual RS surface with PDPP-Version 0.1 and confirm selection before crediting access. */
  read: (
    token: string,
    surface: "records" | "signed-blob"
  ) => Promise<{ readonly status: number; readonly authorized: boolean }>;
}

export interface LifecycleFixture {
  advanceTo: (time: number) => Promise<void>;
  /** Exercise the normal OAuth/RAR authorization request with the exact supplied details. */
  authorizeDetails?: (
    details: readonly Readonly<Record<string, unknown>>[]
  ) => Promise<{ readonly status: number; readonly body: unknown }>;
  /**
   * Capture the main store while the grant is live, then restore it through a
   * declared operational path. The adapter must leave independent durability
   * evidence intact when testing a snapshot of the main store.
   */
  captureMain?: () => Promise<string>;
  close: () => Promise<void>;
  /** Arm one failure immediately after durable retention and before the normal revocation request completes. */
  crashAfterRetainingRevocation?: () => Promise<void>;
  disableToken?: (token: string) => Promise<void>;
  exchangeRefresh?: (token: string) => Promise<{
    readonly status: number;
    readonly accessToken?: string;
    readonly refreshToken?: string;
    readonly tokenResponseBody?: unknown;
  }>;
  /** The write must fail before durable recording of this child exactly once. */
  failNextChildWrite?: (grantId: string) => Promise<void>;
  introspect?: (accessToken: string) => Promise<unknown>;
  readonly introspectionProbe?: LifecycleIntrospectionProbe;
  issue: (grant: {
    readonly client?: string;
    readonly clientAuthentication?: "public" | "confidential";
    readonly accessMode?: "continuous" | "single_use";
    readonly expiresAt?: number;
    readonly fields?: readonly string[];
    readonly tokenExpiresAt?: number;
    readonly refresh?: boolean;
  }) => Promise<LifecycleGrantFixture | null>;
  issuePackage?: () => Promise<LifecyclePackageFixture | null>;
  /** Remove the actual terminal-event history through a declared detected failure path. */
  loseHistory?: () => Promise<void>;
  /** RFC 8414 metadata of the isolated, consenting fixture's authorization server. */
  readonly metadataUrl: string;
  readonly narrowingFixture?: { readonly wider: readonly string[]; readonly narrower: readonly string[] };
  /** A complete ordinary selection bound to this synthetic owner's permitted source. */
  readonly ordinaryDetail?: Readonly<Record<string, unknown>>;
  ownerEnd: (
    grants: readonly string[],
    dispositions: Readonly<Record<string, LifecycleDisposition>>
  ) => Promise<{ readonly acknowledged: boolean; readonly status: number }>;
  ownerErase: (grantId: string, timing: "now" | "at-end") => Promise<{ readonly acknowledged: boolean }>;
  /** Exercise the ordinary owner flow to revoke the old grant and approve the narrower one. */
  ownerNarrow?: (
    grantId: string,
    fields: readonly string[],
    disposition: LifecycleDisposition
  ) => Promise<LifecycleGrantFixture | null>;
  ownerReview?: (
    action: "disconnect" | "decommission" | "narrow" | "security" | "erasure",
    grantIds: readonly string[]
  ) => Promise<LifecycleOwnerView>;
  /** Read through the deployment's normal RS endpoint. Pin 0.1 and require its confirmation on a success. */
  read?: (accessToken: string, clientId?: string) => Promise<number>;
  /** Confirm Core 0.1 on a success and include the enforced grant/client identity and IDs actually disclosed. */
  readAsRecipient?: (
    accessToken: string,
    clientId: string
  ) => Promise<{
    readonly status: number;
    readonly grantId?: string;
    readonly clientId?: string;
    readonly recordIds?: readonly string[];
  }>;
  /** Use the normal package behavior. Confirm Core 0.1 on any successful Core RS read. */
  readPackageChild?: (accessToken: string, grantId: string) => Promise<number>;
  /** Exercise the normal recovery authorization request and owner review. Return the raw token JSON for local assertions only. */
  recover?: (
    clientId: string,
    grants: readonly string[],
    options?: { readonly mixed: boolean }
  ) => Promise<{ readonly status: number; readonly body: unknown }>;
  restartAfterRevocationCrash?: () => Promise<void>;
  /** Re-establish ordered history through the declared recovery mechanism. */
  restoreAuthoritativeHistory?: () => Promise<void>;
  restoreMain?: (snapshot: string) => Promise<void>;
  /** Use the ordinary revocation endpoint. null means the process or transport was interrupted before a response. */
  revokeToken?: (
    token: string,
    hint: "access_token" | "refresh_token",
    options?: RevocationOptions
  ) => Promise<number | null>;
  securityRevoke?: (grantId: string, reason: string) => Promise<void>;
  /** Prepare an approved unredeemed exchange or a pending token delivery for the supplied grant. */
  stageIssuance?: (path: IssuancePath, grant: LifecycleGrantFixture) => Promise<IssuanceAttempt | null>;
  /** Approve a fresh single-use authorization without exchanging its code. */
  stageSingleUseCode?: () => Promise<IssuanceAttempt | null>;
}

export interface LifecycleDeployment extends DeploymentObservation {
  readonly capabilities?: Readonly<
    Partial<
      Record<
        "packages" | "device-code" | "token-redelivery" | "introspection-cache" | "signed-blobs",
        {
          readonly supported: boolean;
          readonly source: string;
        }
      >
    >
  >;
  /** Narrow the declared probe labels to the surfaces and failure domains of one assertion. */
  observationFor?: (caseId: string) => Omit<DeploymentObservation, "adapterId">;
  open: (time: number) => Promise<LifecycleFixture | null>;
}
