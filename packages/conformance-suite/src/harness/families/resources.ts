// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";
import type { PdppResponse } from "../http.ts";

const METHODS = new Set(["DELETE", "GET", "HEAD", "OPTIONS", "PATCH", "POST", "PUT"]);

const METADATA_ROUTE = /\/\.well-known\/oauth-protected-resource(?:\/|$)/u;
const RECORD_ROUTE = /\/streams\/[^/]+\/records\/[^/]+$/u;
const RECORDS_ROUTE = /\/streams\/[^/]+\/records$/u;
const STREAM_ROUTE = /\/streams\/[^/]+$/u;
const BLOB_ROUTE = /\/blobs\/[^/]+$/u;

function routeShape(path: string): string {
  if (METADATA_ROUTE.test(path)) {
    return "/.well-known/oauth-protected-resource";
  }
  if (RECORD_ROUTE.test(path)) {
    return "/(query-base)/streams/(stream)/records/(record)";
  }
  if (RECORDS_ROUTE.test(path)) {
    return "/(query-base)/streams/(stream)/records";
  }
  if (STREAM_ROUTE.test(path)) {
    return "/(query-base)/streams/(stream)";
  }
  if (path.endsWith("/streams")) {
    return "/(query-base)/streams";
  }
  return BLOB_ROUTE.test(path) ? "/(query-base)/blobs/(blob)" : "/(resource)";
}

/** Project the received exchange onto fields safe to carry in a conformance report. */
export function describeResourceExchange(response: PdppResponse): string {
  const { request: sent } = response.evidence;
  const url = URL.parse(sent.url);
  const method = METHODS.has(sent.method) ? sent.method : "(other method)";
  const bearer = Object.hasOwn(sent.headers, "authorization");
  const location = response.headers.has("location");
  const body =
    typeof response.json === "object" && response.json !== null && !Array.isArray(response.json) ? response.json : {};
  return `${method} ${routeShape(url?.pathname ?? "")} → HTTP ${response.status}; authorization present: ${bearer}; redirect location present: ${location}; instance selector present: ${url?.searchParams.has("instance_id") ?? false}; cursor present: ${url?.searchParams.has("cursor") ?? false}; sync token parameter present: ${url?.searchParams.has("changes_since") ?? false}; next cursor present: ${Object.hasOwn(body, "next_cursor")}; next sync token present: ${Object.hasOwn(body, "next_changes_since")}`;
}

/** One stream of an ordinary client selection. The adapter arranges it through normal OAuth review. */
export interface ResourceStreamSelection {
  readonly fields: readonly string[];
  /** Instance handles the owner grants. A grant with `resources` names one. */
  readonly instanceIds: readonly string[];
  readonly name: string;
  readonly resources?: readonly string[];
  readonly timeRange?: { readonly since?: string; readonly until?: string };
}

export interface ResourceGrant {
  readonly grantId: string;
  /** Bearer for exactly this grant. */
  readonly token: string;
}

/** One synthetic stream the adapter serves, so a case can name records it knows exist. */
export interface ResourceStreamFixture {
  /** Time field and format the stream declares for consent. */
  readonly consentTime?: { readonly field: string; readonly type: "date" | "date-time" };
  readonly fields: readonly string[];
  readonly instanceIds: readonly string[];
  readonly name: string;
  /** Fields whose values are Core `resource_ref` objects, with the stream they point at. */
  readonly references?: Readonly<Record<string, string>>;
  readonly requiredFields: readonly string[];
}

/** A write the adapter performs on its own store, as its operator would. */
export type ResourceWrite =
  | {
      readonly kind: "upsert";
      readonly stream: string;
      readonly instanceId: string;
      readonly id: string;
      readonly data: Readonly<Record<string, unknown>>;
    }
  | {
      readonly kind: "patch";
      readonly stream: string;
      readonly instanceId: string;
      readonly id: string;
      readonly data: Readonly<Record<string, unknown>>;
    }
  | { readonly kind: "remove"; readonly stream: string; readonly instanceId: string; readonly id: string };

/** A time-bounded read of one stream: the grant's range and the record ids it must disclose. */
export interface ResourceTimeProbe {
  readonly expected: readonly string[];
  readonly field: string;
  readonly label: string;
  readonly range: { readonly since: string; readonly until: string };
  readonly stream: string;
}

/** A stream under a wide time range: records with a valid time read; each invalid one must read as not found. */
export interface ResourceTimeConstraint {
  readonly field: string;
  readonly invalid: readonly { readonly id: string; readonly why: string }[];
  readonly range: { readonly since: string; readonly until: string };
  readonly stream: string;
  /** Ids an incremental sync under the range must return, when the case checks sync for this stream. */
  readonly synced?: readonly string[];
  readonly valid: string;
}

/**
 * The names the cases use for what the store holds. The adapter declares its own; the cases
 * read every stream, instance, record id and expected order from here, never from a literal.
 * The primary stream has fields `id`, `title`, `body`, `created_at`, `blob_ref` and `folder`,
 * where `created_at` is its consent time and sort field and `folder` references the related stream.
 */
export interface ResourceCast {
  readonly instances: {
    /** An instance no test grant covers. */
    readonly absent: string;
    readonly first: string;
    readonly second: string;
  };
  /** Expected list order of the primary stream across both instances, as `instance/id` handles. */
  readonly orders: {
    /** Descending key order, used when the cursor field is not granted. */
    readonly key: readonly string[];
    /** Descending by `created_at`, invalid and absent values last. */
    readonly time: readonly string[];
  };
  readonly records: {
    /** A key no instance holds. */
    readonly absent: string;
    /** A primary-stream key the writes may add to the first instance. */
    readonly added: string;
    /** In the first instance only; its `blob_ref` points at the fixture blob. */
    readonly blobbed: string;
    /** In the first instance only; the cases delete it. */
    readonly deletable: string;
    /** In the first instance only; `created_at` is a string that is no date-time. */
    readonly invalidTime: string;
    /** In the first instance only; `created_at` is null. */
    readonly nullTime: string;
    /** In the second instance only. */
    readonly secondOnly: string;
    /** Held by both instances under the same key, with different titles (see `titles`). */
    readonly shared: string;
  };
  readonly streams: {
    /** Has two instances, the fields listed above and a consent time. */
    readonly primary: string;
    readonly related: string;
    /** A stream the narrow test grants leave out. */
    readonly unrelated: string;
  };
  readonly time: {
    readonly constrained: readonly ResourceTimeConstraint[];
    readonly probes: readonly ResourceTimeProbe[];
  };
  readonly titles: {
    /** Title of the shared record in the first instance. */
    readonly sharedFirst: string;
    /** Title of the shared record in the second instance. */
    readonly sharedSecond: string;
  };
}

export interface ResourceControls extends FamilyControls {
  /** Change the stored records. Absent means the adapter cannot arrange writes. */
  write: (change: ResourceWrite) => Promise<void>;
}

export interface ResourcesFamily extends ConformanceFamily<"resources", ResourceControls> {
  /** What the store holds, as the adapter declares it. */
  readonly fixture: {
    readonly blobs: readonly {
      /** The exact bytes the store holds for this blob: the witness a blob fetch is compared with. */
      readonly bytes?: Uint8Array;
      readonly id: string;
      readonly instanceId: string;
      /** Seeded record that references this blob. */
      readonly recordId: string;
      readonly contentType: string;
    }[];
    readonly cast: ResourceCast;
    /** Positive detail-read control that independently declares its evidence type. */
    readonly evidenceProfile?: { readonly type: string };
    readonly sourceId: string;
    /**
     * The instances this store really holds, when it holds fewer than the cast names (a server with one
     * instance per source holds only `cast.instances.first`). Absent means every instance in the cast.
     */
    readonly storedInstances?: readonly string[];
    readonly streams: readonly ResourceStreamFixture[];
  };
  /** Issue a client grant through ordinary OAuth review and return its bearer. */
  grant: (streams: readonly ResourceStreamSelection[]) => Promise<ResourceGrant>;
  /** Owner bearer for this store, when the adapter issues one. */
  readonly ownerToken?: string;
  /** An ordinary protected endpoint for testing the authentication challenge. */
  readonly protectedUrl: string;
  /** Absolute URL the Core endpoint paths extend, as the adapter declares it (no trailing slash). */
  readonly queryBase: string;
  /** Resource identifier, used to derive the RFC 9728 metadata location. */
  readonly resource: string;
}

/**
 * Values only the error-table probes send (Core 8.L2418a, 8.L2429a, 8.L2422a). A stand-in fault matches these, so it
 * changes that one refusal and leaves every other case's request as the stand-in served it.
 */
export const UNHELD_RECORD_PROBE_ID = "pdpp-unheld-probe";
export const UNISSUED_TOKEN_PROBE = "pdpp-not-issued-token";

export type ResourceFault =
  | "RS-1"
  | "RS-2a"
  | "RS-5b"
  | "RS-6"
  | "RS-9a"
  | "RS-10"
  | "RS-11a"
  | "8.L2384a"
  | "8.L2414a"
  | "8.L2418a"
  | "8.L2422a"
  | "8.L2429a"
  | "8.L2434b"
  | "8.L2500a"
  | "8.L2482a"
  | "8.L2482c"
  | "8.L2482e"
  | "8.L2498c"
  | "8.L2417a"
  | "8.L2417b"
  | "8.L2417c"
  | "8.L2442e"
  | "8.L2484c"
  | "8.L2367a"
  | "8.L2369a"
  | "8.L2380a"
  | "8.L2384b"
  | "RS-14"
  | "RS-15a"
  | "RS-16a"
  | "RS-22a"
  | "8.L2107a"
  | "RS-23a"
  | "RS-23e"
  | "RS-26a"
  | "RS-30c"
  | "RS-31a"
  | "RS-32a"
  | "RS-33a"
  | "RS-7b"
  | "RS-8"
  | "RS-20c"
  | "RS-21a"
  | "RS-12b"
  | "RS-13"
  | "RS-18a"
  | "4.4-14"
  | "8.L2245b"
  | "8.L2245h"
  | "8.L2251a"
  | "8.L2336a"
  | "8.13-6"
  | "RS-20a"
  | "8.L2036a"
  | "8.L2036b"
  | "8.L2036c"
  | "8.L2038a"
  | "8.L2044a"
  | "8.L2045a"
  | "8.L2046a"
  | "8.L2047a"
  | "8.L2054a"
  | "8.L2107b"
  | "8.3-2b"
  | "8.L2224a"
  | "8.L2225a"
  | "8.L2223c"
  | "RS-31b"
  | "RS-22b"
  | "8.L2218a"
  | "8.L2218b"
  | "8.10-1"
  | "8.L2179a"
  | "8.L2179b"
  | "8.L2179c"
  | "8.L2179d"
  | "8.L2183a"
  | "8.L2185a"
  | "8.L2193a"
  | "8.10-10"
  | "8.L2195a"
  | "8.10-5"
  | "8.10-6"
  | "8.L2195d"
  | "8.L2195e"
  | "8.L2048a"
  | "RS-16b"
  | "8.L2187a"
  | "8.L2197a"
  | "8.L2197b"
  | "8.L2232c"
  | "7-1402-8";
export type ResourceStandIn = StandInFamily<ResourcesFamily, ResourceControls, ResourceFault> & {
  close: () => Promise<void>;
};
export const RESOURCE_FAULTS = [
  "RS-1",
  "RS-2a",
  "RS-5b",
  "RS-6",
  "RS-9a",
  "RS-10",
  "RS-11a",
  "8.L2384a",
  "8.L2414a",
  "8.L2418a",
  "8.L2422a",
  "8.L2429a",
  "8.L2434b",
  "8.L2500a",
  "8.L2482a",
  "8.L2482c",
  "8.L2482e",
  "8.L2498c",
  "8.L2417a",
  "8.L2417b",
  "8.L2417c",
  "8.L2442e",
  "8.L2484c",
  "8.L2367a",
  "8.L2369a",
  "8.L2380a",
  "8.L2384b",
  "RS-14",
  "RS-15a",
  "RS-16a",
  "8.L2107a",
  "RS-22a",
  "RS-23a",
  "RS-23e",
  "RS-26a",
  "RS-30c",
  "RS-31a",
  "RS-32a",
  "RS-33a",
  "RS-7b",
  "RS-8",
  "RS-20c",
  "RS-21a",
  "RS-12b",
  "RS-13",
  "RS-18a",
  "4.4-14",
  "8.L2245b",
  "8.L2245h",
  "8.L2251a",
  "8.L2336a",
  "8.13-6",
  "RS-20a",
  "8.L2036a",
  "8.L2036b",
  "8.L2036c",
  "8.L2038a",
  "8.L2044a",
  "8.L2045a",
  "8.L2046a",
  "8.L2047a",
  "8.L2054a",
  "8.L2107b",
  "8.3-2b",
  "8.L2224a",
  "8.L2225a",
  "8.L2223c",
  "RS-31b",
  "RS-22b",
  "8.L2218a",
  "8.L2218b",
  "8.10-1",
  "8.L2179a",
  "8.L2179b",
  "8.L2179c",
  "8.L2179d",
  "8.L2183a",
  "8.L2185a",
  "8.L2193a",
  "8.10-10",
  "8.L2195a",
  "8.10-5",
  "8.10-6",
  "8.L2195d",
  "8.L2195e",
  "8.L2048a",
  "RS-16b",
  "8.L2187a",
  "8.L2197a",
  "8.L2197b",
  "8.L2232c",
  "7-1402-8",
] as const satisfies readonly ResourceFault[];
