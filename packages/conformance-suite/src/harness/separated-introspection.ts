// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { CapturedRequest } from "./http-evidence-shape.ts";
import type { Evidence } from "../report/result.ts";

/**
 * Captured JSON from one real HTTP exchange, without transport credentials. Token results may contain
 * disposable synthetic credentials. `request` is the request the adapter made for this answer (method,
 * URL, header names). A verdict that rests on the exchange cites it only when it is present.
 */
export interface IntrospectionExchange {
  readonly body: unknown;
  readonly request?: CapturedRequest;
  readonly status: number;
}

export interface IntrospectedIssuance {
  /** Independent seed and consent facts. Leave internalSubject unset if the deployment uses the pairwise ID. */
  readonly approved: {
    readonly clientId: string;
    readonly internalSubject?: string;
    readonly revision: string;
    readonly sourceId: string;
    readonly streams: readonly {
      /** `alias`: the name the kit writes the stored instance under, when its rows carry another. */
      readonly instances: readonly { readonly alias?: string; readonly handle: string; readonly stored: string }[];
      readonly name: string;
      readonly requiredFields: readonly string[];
    }[];
  };
  readonly introspection: IntrospectionExchange;
  /** Actual original successful token response. Preserve all body members. */
  readonly tokenResult: IntrospectionExchange;
  /** Redacted wire evidence from the suite's HTTP helper, not raw credential exchanges. */
  readonly redactedExchanges?: readonly Evidence[];
}

export interface IntrospectedRead {
  /** Exact PDPP-Version request header on a real list request to the fixture RS. */
  readonly contract: string;
  /** Actual AS response used by the RS to handle this request, collected at the authenticated boundary. */
  readonly introspection: IntrospectionExchange;
  /** Actual returned response for the client list request. */
  readonly result: IntrospectionExchange;
  /** The normal list request parameters as sent by the synthetic client. */
  readonly selection: { readonly fields?: readonly string[]; readonly stream: string };
}

export type IntrospectionFault =
  | "floor-absent"
  | "floor-not-array"
  | "floor-duplicate"
  | "floor-not-string"
  | "floor-not-granted"
  | "binding-missing"
  | "binding-conflict"
  | "binding-cross-source"
  | "binding-unknown-storage"
  | "unknown-kind"
  | "unknown-detail-type"
  | "unknown-grant-major";

export interface CapturedClientResult {
  readonly result: IntrospectionExchange & {
    /** Already captured public response fields only; never include cookies or authorization headers. */
    readonly headers?: readonly (readonly [string, string])[];
  };
  /** An already-observed result for the same synthetic or redacted client context. This is not a request control. */
  readonly surface: "record detail" | "page continuation";
}

export interface FrozenReadEvidence {
  /** Opaque instance selector known absent in this synthetic store, observed independently of the RS read. */
  readonly absentStorage?: string;
  /** Same client read and immutable grant, after the current declaration changes. */
  readonly afterDeclarationChange?: IntrospectedRead;
  /** Other client results already observed with this same fixture grant and independently known private marker. */
  readonly clientResults?: readonly CapturedClientResult[];
  /** Ordinary read of the immutable grant, before the current declaration changes. */
  readonly control: IntrospectedRead;
  /** Distinct current schema floor independently read through the owner surface after the change. */
  readonly currentRequiredFields?: readonly string[];
  /** Local fault fixtures only. Capture the modified AS response and actual RS outcome for the same normal request. Preserve the rest of the context. */
  readonly faults?: Partial<Readonly<Record<IntrospectionFault, IntrospectedRead>>>;
  /** Distinct synthetic internal subject identifier independently known to the AS and RS. */
  readonly internalSubject?: string;
  readonly record: {
    readonly data: Readonly<Record<string, unknown>>;
    readonly id: string;
    readonly instance: string;
  };
}

/** Seed these values under the grant's time field in the unbounded control. */
export const INTROSPECTION_TIME_VECTORS = {
  date: {
    since: "2026-01-05",
    until: "2026-02-05",
    values: {
      before: "2026-01-04",
      atSince: "2026-01-05",
      inside: "2026-02-04",
      atUntil: "2026-02-05",
      invalid: "2026-02-30",
      missing: undefined,
      nullValue: null,
    },
  },
  "date-time": {
    since: "2026-01-01T01:00:00.123456789+01:00",
    until: "2026-01-01T00:00:00.123456791Z",
    values: {
      before: "2026-01-01T00:00:00.123456788Z",
      atSince: "2026-01-01t00:00:00.123456789z",
      inside: "2025-12-31T19:00:00.123456790-05:00",
      atUntil: "2026-01-01t00:00:00.123456791z",
      invalid: "2026-02-30T00:00:00Z",
      missing: undefined,
      nullValue: null,
    },
  },
} as const;

export interface TimeReadEvidence {
  /** A different grant which the owner approved with the stated bounds. */
  readonly constrained: IntrospectedRead;
  /** Exact requested and approved constraint, independently captured before token issuance. */
  readonly constraint: {
    readonly field: string;
    readonly since: string;
    readonly until: string;
  };
  /** A normal unbounded grant over the same synthetic records, read as one complete page. */
  readonly control: IntrospectedRead;
  /** Fixture IDs assigned before either read, including inclusive/exclusive edges and missing or invalid values. */
  readonly records: {
    readonly atSince: string;
    readonly atUntil: string;
    readonly before: string;
    readonly inside: string;
    readonly invalid: string;
    readonly missing: string;
    readonly nullValue: string;
  };
}

/**
 * Supply only observations collected on a disposable, cooperating AS/RS
 * deployment with synthetic data. No method here sends requests, rewrites
 * tokens or configures a live deployment. The conformance checks compare
 * captures. Unit fault fixtures exercise their ability to discriminate.
 */
export interface SeparatedIntrospectionFixture {
  readonly client?: IntrospectedIssuance;
  readonly frozenRead?: FrozenReadEvidence;
  /** An independently approved Core client in another pairwise sector for the same owner and instances. */
  readonly otherClient?: IntrospectedIssuance;
  /** Different source, same issuer, subject and receiving client. */
  readonly otherSource?: IntrospectedIssuance;
  readonly owner?: {
    /** The AS-to-RS owner scope, independently recorded during fixture provisioning. */
    readonly bindings: readonly {
      readonly instance_id: string;
      readonly rs_instance: string;
      readonly source_id: string;
    }[];
    readonly introspection: IntrospectionExchange;
    /** The same owner's context from the owner token of a second source (owner tokens are issued per source). */
    readonly otherSourceOwner?: IntrospectionExchange;
    readonly subject: string;
  };
  /** New grant for the original client under the same subject, sector, source, and instance scope. */
  readonly repeatedClient?: IntrospectedIssuance;
  /** Fixtures distinguish calendar comparisons and fractional, offset-normalized instants. */
  readonly timeRead?: Partial<Readonly<Record<"date" | "date-time", TimeReadEvidence>>>;
  /** Independently recorded Unix expiry for the same expiring client access token as client. */
  readonly tokenExpiry?: number;
}
