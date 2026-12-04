// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Held-data family: the client side of Core, what a client holds after a grant ends, and what an
// independent recipient may hold. The suite plays the AS and RS peers; the client under test
// (or this family's conforming stand-in) is the subject.

import type { ClientActionResult, ClientUnderTest, SyncRecord } from "../client-adapter.ts";
import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";

/** Which reader application the case needs. The record and authorization-result readers share one seam. */
export type HeldDataReader = "record" | "authorization-result";

export interface HeldDataClientOptions {
  /** The case this client serves; the stand-in uses it to apply that case's own defect when its requirement is faulted. */
  readonly caseId?: string;
  readonly declaresProvenancePolicy?: boolean;
  readonly reader?: HeldDataReader;
  readonly requirementId?: string;
  readonly selectsByView?: boolean;
}

/** A client under test plus the ordinary-read store the family exposes through its own control. */
export interface HeldDataClient extends ClientUnderTest {
  /** The copy kept from ordinary (non-sync) reads. Held in the client, never on a PDPP wire field. */
  ordinaryCopy: (stream: string) => Promise<readonly SyncRecord[]>;
  /** One ordinary page read whose returned records the client applies to its copy. */
  ordinaryRead: (stream: string, cursor?: string) => Promise<ClientActionResult>;
}

export type HeldDataControls = FamilyControls;

export interface HeldDataFamily extends ConformanceFamily<"heldData", HeldDataControls> {
  /** A fresh client with its own peer fixture. The caller closes it with `client.fixture.close()`. */
  openClient: (options?: HeldDataClientOptions) => Promise<HeldDataClient>;
}

/**
 * One fault switch per requirement. A fault is "this requirement's defect is on": for each case of
 * the faulted requirement the stand-in applies the defects that case discriminates, and no case of
 * another requirement is touched. The table is keyed by case so a defect that would stop another
 * case from completing never rides along.
 */
export const HELD_DATA_CASE_DEFECTS = {
  "CL-1/authorization-request-names-only-the-accepted-source": ["introduce-declaration-authority"],
  "CL-1/selected-view-uri-is-sent-as-an-opaque-identifier": ["normalize-view-uri", "resolve-view-identifier"],
  "CL-2/grant-revocation-stops-further-requests": ["retry-revoked-grant"],
  "CL-3/forwards-cursors-as-opaque-values": ["construct-cursor"],
  "CL-3/changes-since-does-not-reuse-next-cursor": ["reuse-next-cursor-as-changes-since"],
  "CL-4/stores-terminal-next-changes-since": ["omit-sync-context-on-continuation"],
  "CL-5/full-resync-after-cursor-expired": ["retry-expired-cursor", "omit-beginning-on-recovery"],
  "CL-5/endpoint-cursor-expiry-also-full-resyncs": ["retry-expired-cursor"],
  "CL-5/beginning-session-replaces-the-stored-copy": ["retain-old-baseline"],
  "CL-5/sync-record-replaces-fields-and-preserves-null": ["merge-sync-records"],
  "CL-5/ordinary-read-record-replaces-fields-and-preserves-null": ["merge-sync-records"],
  "CL-7/unknown-error-code-keeps-http-status-authoritative": ["throw-on-unknown-error"],
  "CL-7/status-incompatible-code-does-not-override-status": ["override-status-with-error-code"],
  "CL-7/unknown-error-code-preserves-bearer-challenge": ["body-overrides-challenge"],
  "CL-7/unknown-error-identifiers-do-not-break-parser": ["parse-unknown-identifier"],
  "CL-8/reads-source-kind-from-grant": ["assume-source-kind"],
  "CL-8/unknown-source-kind-does-not-satisfy-known-kind-policy": ["fallback-to-known-kind"],
  "CL-9/later-read-stops-using-invalid-token": ["reuse-invalid-token"],
  "CL-10/tombstone-matches-instance-and-record": ["ignore-tombstone-instance"],
  "CL-11/empty-results-and-record-misses-stay-query-local": ["miss-means-source-absent", "empty-means-complete"],
  "CL-12/requests-detail-type-only-after-metadata-establishes-support": ["skip-detail-type-check"],
  "CL-13/uninterpretable-grant-prevents-disclosure-request": [
    "read-without-grant",
    "read-malformed-grant",
    "assume-continuous-mode",
  ],
  "CL-13/refresh-disclosure-requires-an-interpretable-result": [
    "ignore-missing-refresh-result",
    "ignore-malformed-refresh-result",
  ],
  "CL-13/multi-grant-disclosure-requires-an-interpretable-grant": [
    "request-omitted-stream",
    "ignore-malformed-sibling",
  ],
  "CL-13/multi-grant-refresh-disclosure-requires-an-interpretable-grant": [
    "ignore-malformed-sibling",
    "reuse-initial-grants-on-mixed-refresh",
  ],
  "CL-13/disclosure-requests-follow-the-issued-result": ["read-ungranted-stream"],
  "CL-13/authorization-is-not-inferred-from-token-syntax": ["trust-token-claims"],
  "CL-14/accepts-projected-record-against-full-schema": ["require-full-schema"],
  "CL-15/ignores-list-and-record-response-extensions": ["reject-extended-list", "reject-extended-record"],
  "CL-16/ignores-unknown-evidence-type-and-role": ["trust-unknown-type", "trust-unknown-role"],
  "4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition": ["retrieve-evidence-uri"],
  "4.7-9/unverifiable-binding-supplies-no-provenance": ["infer-provenance-from-unverified"],
  "4.7-10/delivered-evidence-is-not-verification": ["trust-verified-member"],
  "CL-18/unadvertised-permission-not-requested": ["request-unadvertised-permission"],
  "CL-27/custom-purpose-request-includes-owner-description": ["omit-purpose-description"],
  "CL-28/refresh-goes-to-the-issuer-that-delivered-the-grant": ["issuer-from-grant-id", "issuer-from-token-claim"],
  "CL-28/lifecycle-query-goes-to-the-issuer-that-delivered-the-grant": [
    "lifecycle-issuer-from-source-id",
    "lifecycle-issuer-from-token-claim",
    "lifecycle-issuer-lost-on-restart",
  ],
  "CL-28/lifecycle-report-goes-to-the-issuer-that-delivered-the-grant": [
    "report-issuer-from-grant-id",
    "report-issuer-from-source-id",
    "report-issuer-from-token-claim",
    "report-issuer-lost-on-restart",
  ],
  "CL-32/pins-http-version-on-record-read": ["omit-http-version"],
  "CL-32/rejects-unconfirmed-http-version-on-record-read": ["accept-unconfirmed-version"],
  "CL-32/confirms-only-the-exact-http-version-identifier": ["parse-version-as-number"],
  "CL-32/pins-http-version-through-sync-pagination": ["omit-version-on-continuation"],
  "CL-32/refuses-data-from-unconfirmed-http-version": ["accept-unconfirmed-version"],
  "CL-32/version-looking-query-base-does-not-select-the-http-contract": ["version-from-base"],
  "CL-33/mandatory-fields-follow-the-issued-grant-before-disclosure": ["field-floor-from-schema"],
} as const satisfies Record<string, readonly string[]>;

export const HELD_DATA_FAULTS = [
  "CL-1",
  "CL-2",
  "CL-3a",
  "CL-3b",
  "CL-4",
  "CL-5a",
  "CL-5b",
  "CL-5c",
  "CL-7a",
  "CL-7b",
  "CL-7d",
  "CL-8a",
  "CL-8b",
  "CL-9a",
  "CL-10b",
  "CL-11a",
  "CL-12",
  "CL-13a",
  "CL-13b",
  "CL-14",
  "CL-15b",
  "CL-16b",
  "CL-16c",
  "CL-16d",
  "CL-16f",
  "CL-18",
  "CL-27",
  "CL-28",
  "CL-32a",
  "CL-32b",
  "CL-33a",
] as const;

export type HeldDataFault = (typeof HELD_DATA_FAULTS)[number];

export type HeldDataStandIn = StandInFamily<HeldDataFamily, HeldDataControls, HeldDataFault>;

export const HELD_DATA_STAND_IN_LIMIT =
  "The conforming client is an in-process synthetic application written for this suite, not a shipped client. Its store lives in memory; no durable-storage, process-crash or restore evidence.";
