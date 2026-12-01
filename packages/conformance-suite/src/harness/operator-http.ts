// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ApprovedGrantTerms } from "./approved-grant-terms.ts";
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
  /**
   * Ordinary Core grants the AS froze while one optional extension or companion profile was enabled, each
   * beside the owner-approved terms retained outside the AS (the synthetic owner's consent record, not a read
   * of the issued grant). Leave unset when the deployment enables no extension. The case judges only these grants.
   */
  readonly extensionIssuance?: {
    /** Independently configured name of the enabled extension. It must not be a Core detail type. */
    readonly extension: string;
    readonly grants: readonly { readonly approved: ApprovedGrantTerms; readonly issuedGrant: unknown }[];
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
  /** Ordinary client record lists for the same stream and grant, with no intervening collection or interval change. */
  readonly freshnessPageCoverage?: {
    /** Independently read from the frozen grant for this stream, before inspecting either response. */
    readonly instances: readonly string[];
    /** Established by the fixture's committed collection history, independently of the responses. */
    readonly collectedInstance: string;
    /** Established by the fixture's instance provisioning and collection history. */
    readonly neverCollectedInstance: string;
    /** Contains a record from the collected instance and none from the never-collected instance. */
    readonly populated: OperatorRead;
    /** Contains no records, for example an ordinary sync read from a current checkpoint. */
    readonly empty: OperatorRead;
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
