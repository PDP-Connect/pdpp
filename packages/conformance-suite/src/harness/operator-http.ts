// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { IntrospectedRead } from "./separated-introspection.ts";

/** Verify the actual header section separately from trailers on a captured exchange. */
export interface OperatorRead {
  readonly query?: Readonly<Record<string, string>>;
  readonly requestedVersion?: string;
  readonly response: {
    readonly body: unknown;
    readonly headers: readonly (readonly [string, string])[];
    readonly status: number;
    readonly trailers?: readonly (readonly [string, string])[];
  };
}

export interface OperatorHttpFixture {
  /**
   * A supported public browser origin, chosen from the fixture configuration.
   * Both origins must be loopback. Use a regular client grant with Authorization.
   */
  readonly browser?: {
    readonly credentialed: boolean;
    readonly origin: string;
    readonly policyAllowsAnyOrigin: boolean;
  };
  /** Two normal cache-eligible representations of the same read, with independently supported contracts. */
  readonly cache?: { readonly first: OperatorRead; readonly other: OperatorRead };
  /** A real Core cursor and its captured ordinary continuation at each independently supported contract. */
  readonly cursor?: {
    readonly first: OperatorRead;
    readonly original: OperatorRead;
    readonly otherContractControl: OperatorRead;
    readonly otherContractContinuation: OperatorRead;
  };
  /** Same ordinary read with and without one harmless, unknown top-level member. */
  readonly extension?: {
    readonly approvedRows: readonly unknown[];
    readonly control: OperatorRead;
    readonly extended: OperatorRead;
    readonly member: string;
  };
  /** Same client scope, before and after identified synthetic collection operations. */
  readonly freshness?: {
    readonly afterExcluded: OperatorRead;
    readonly afterIncluded: OperatorRead;
    readonly before: OperatorRead;
    readonly completion: string;
    readonly granularity: number;
    readonly instances: readonly string[];
    readonly observedAt: string;
    readonly protectedMetadata: OperatorRead["response"];
    readonly updatedInstance: string;
  };
  /** Captures of a paged sync plus a fresh session after a committed synthetic collection. */
  readonly freshnessSnapshot?: {
    readonly continuation: OperatorRead;
    readonly first: OperatorRead;
    readonly newSession: OperatorRead;
  };
  /** Same seeded list operation under Core and a deliberately incompatible registered deployment contract.
   * Supply its independent version identifier and expected non-Core body from that contract's fixture. */
  readonly incompatibleList?: {
    readonly core: OperatorRead;
    readonly other: OperatorRead;
    readonly otherVersion: string;
    readonly otherBody: unknown;
    readonly coreRows: readonly unknown[];
  };
  /** Both reads use the same ordinary grant and projection. Expected rows are from independent seed and approval records. */
  readonly projection?: {
    readonly explicit: OperatorRead;
    readonly implicit: OperatorRead;
    readonly rows: readonly unknown[];
  };
  /** Independently configured resource identifier (including any identifier path) on the disposable loopback server. */
  readonly resourceId?: string;
  /** Ordinary current and retained grant observations for the same scope. */
  readonly retainedGrant?: {
    readonly currentDeclarationRevision: string;
    readonly issuedGrant: unknown;
    readonly read: OperatorRead;
    readonly resolvedGrant: unknown;
    readonly rows: readonly unknown[];
  };
  /** Captures from one ordinary uncached RS read and an independently instrumented full AS call trace. */
  readonly separatedRead?: {
    readonly calls: readonly {
      readonly authenticatedAsResourceServer: boolean;
      readonly operation: string;
      readonly status: number;
    }[];
    readonly read: IntrospectedRead;
  };
}
