// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ApprovedGrantTerms } from "./approved-grant-terms.ts";
import type { CapturedRequest } from "./http-evidence-shape.ts";
import type { IntrospectedRead } from "./separated-introspection.ts";

interface ClientRecordScope {
  readonly grantId: string;
  readonly stream: string;
}

/** Verify the actual header section separately from trailers on a captured exchange. */
export interface OperatorRead {
  /** From the request's record endpoint and the grant bound to its client credential. */
  readonly clientRecordScope?: ClientRecordScope;
  readonly query?: Readonly<Record<string, string>>;
  /** The request the adapter actually made for this read: method, URL and header names, never values. */
  readonly request?: CapturedRequest;
  readonly requestedVersion?: string;
  readonly response: {
    readonly body: unknown;
    readonly headers: readonly (readonly [string, string])[];
    readonly status: number;
    readonly trailers?: readonly (readonly [string, string])[];
  };
}

/** Seed one record per value on a stable synthetic stream. */
export const RECORD_LIST_TIME_WINDOW = {
  since: "2026-01-01T01:00:00.123456789+01:00",
  until: "2025-12-31T19:00:00.123456791-05:00",
  before: "2026-01-01T00:00:00.123456788Z",
  atSince: "2026-01-01T00:00:00.123456789Z",
  inside: "2026-01-01T00:00:00.123456790Z",
  atUntil: "2026-01-01T00:00:00.123456791Z",
} as const;

interface RecordListCapture {
  /** The actual Core grant issued for the client token used on this read. */
  readonly grant: unknown;
  /** Include the observed clientRecordScope and query. Use an empty object for a request without query parameters. */
  readonly read: OperatorRead;
}

/** Seed these six records across two instances. Declare id as the key and both sort fields as dates, with current_at nullable and optional. */
export const OWNER_LIST_SORT_WITNESSES = {
  a: { instance: 1, prior_at: "2026-01-05", current_at: "2026-02-02" },
  b: { instance: 0, prior_at: "2026-01-01", current_at: "2026-02-02" },
  c: { instance: 0, prior_at: "2026-01-04", current_at: "2026-02-02" },
  d: { instance: 1, prior_at: "2026-01-06", current_at: "2026-02-01" },
  e: { instance: 0, prior_at: "2026-01-03", current_at: null },
  f: { instance: 1, prior_at: "2026-01-02" },
} as const;

interface OwnerSortRead extends OperatorRead {
  /** Stream from the request path. */
  readonly stream: string;
}

interface OwnerSortClientRead {
  /** The original issued grant for the credential used by this captured read. */
  readonly grant: unknown;
  readonly asc: OwnerSortRead;
}

interface OwnerListSortCapture {
  /**
   * The historical client control: one grant over both instances, or, for a deployment whose authorization server
   * issues no grant over more than one instance of a stream, one grant per instance (`grants[i]` covers `instances[i]`).
   */
  readonly client:
    | {
        /** The original issued grant for the credential used by this captured read. */
        readonly grant: unknown;
        readonly asc: OwnerSortRead;
      }
    | {
        readonly grants: readonly [OwnerSortClientRead, OwnerSortClientRead];
      };
  /** Current accepted declaration facts, obtained from serving configuration independently of the lists. */
  readonly currentDeclaration: {
    readonly sourceId: string;
    readonly version: string;
    readonly stream: string;
    readonly cursorField: string;
    readonly primaryKey: readonly string[];
  };
  /** Independently provisioned handle pairs for instances 0 and 1, ordered by owner handle. */
  readonly instances: readonly [
    { readonly owner: string; readonly client: string },
    { readonly owner: string; readonly client: string },
  ];
  readonly owner: {
    /** Effective scope of the owner credential used in both captures, from provisioning or authorization evidence. */
    readonly scope: { readonly sourceId: string; readonly stream: string; readonly instanceIds: readonly string[] };
    readonly asc: OwnerSortRead;
    readonly desc: OwnerSortRead;
  };
  /** Prior accepted declaration of the same source and stream, from before the cursor field changed. */
  readonly priorDeclaration: {
    readonly sourceId: string;
    readonly version: string;
    readonly stream: string;
    readonly cursorField: string;
  };
  /** Order-independent inventory from seed or storage evidence, with canonical keys a through f. */
  readonly seededRecords: unknown;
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
  /**
   * A deployment that serves exactly one HTTP contract (Core 0.1). Reads of one client scope, all with explicit
   * `PDPP-Version: 0.1` except the `unserved*` ones, which name an identifier the deployment does not serve:
   * `first` is a one-record page with a `next_cursor`; `original` is the continuation of that cursor; `unserved` is the
   * same continuation under the unserved identifier; `list` is the whole seeded list; `unservedList` is that same list
   * read under the unserved identifier; `rows` is the seeded list from the fixture's own records, in served order.
   */
  readonly oneContract?: {
    readonly first: OperatorRead;
    readonly list: OperatorRead;
    readonly original: OperatorRead;
    readonly rows: readonly unknown[];
    readonly unserved: OperatorRead;
    readonly unservedList: OperatorRead;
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
    /** Fixture scheduling assumption. Read the target's declaration from protectedMetadata when scoring. */
    readonly granularity: number;
    /** Frozen instance handles for the client grant and stream used by these captures. */
    readonly instances: readonly string[];
    readonly observedAt: string;
    readonly protectedMetadata: OperatorRead["response"] & Pick<OperatorRead, "request">;
    readonly updatedInstance: string;
  };
  /** Client record lists opened in the same freshness interval, with no intervening collection. */
  readonly freshnessPageCoverage?: {
    /** Identity of the frozen grant and the stream from which the fixture took its inventory. */
    readonly scope?: ClientRecordScope;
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
  /** Three passive Core list captures of the same six synthetic records after the declaration changed, with no intervening writes. */
  readonly ownerListSort?: OwnerListSortCapture;
  readonly ownerListSortMissing?: string;
  /** Both reads use the same ordinary grant and projection. Expected rows are from independent seed and approval records. */
  readonly projection?: {
    readonly explicit: OperatorRead;
    readonly implicit: OperatorRead;
    readonly rows: readonly unknown[];
  };
  /** Unfiltered ordinary client lists of RECORD_LIST_TIME_WINDOW's four records, with no intervening writes. */
  readonly recordListTimeWindow?: {
    /** Use grants with identical frozen terms apart from the tested window, grant ID and issuance time. */
    readonly bounded: RecordListCapture;
    readonly unbounded: RecordListCapture;
    /** The declared date-time consent field, independently recorded during fixture provisioning. */
    readonly field: string;
    /** The client-visible record IDs and stored times from seed or storage evidence independent of both lists. */
    readonly seededRecords?: Readonly<
      Record<"before" | "atSince" | "inside" | "atUntil", { readonly id: string; readonly time: string }>
    >;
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
