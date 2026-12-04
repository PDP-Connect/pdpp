// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ConformanceFamily, FamilyControls, StandInFamily } from "../family.ts";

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
  | { readonly kind: "upsert"; readonly stream: string; readonly instanceId: string; readonly id: string; readonly data: Readonly<Record<string, unknown>> }
  | { readonly kind: "patch"; readonly stream: string; readonly instanceId: string; readonly id: string; readonly data: Readonly<Record<string, unknown>> }
  | { readonly kind: "remove"; readonly stream: string; readonly instanceId: string; readonly id: string };

export interface ResourceControls extends FamilyControls {
  /** Change the stored records. Absent means the adapter cannot arrange writes. */
  write: (change: ResourceWrite) => Promise<void>;
}

export interface ResourcesFamily extends ConformanceFamily<"resources", ResourceControls> {
  /** What the store holds, as the adapter declares it. */
  readonly fixture: {
    readonly blobs: readonly { readonly id: string; readonly instanceId: string; readonly contentType: string }[];
    readonly sourceId: string;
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

export type ResourceFault =
  | "RS-1"
  | "RS-2"
  | "RS-5"
  | "RS-6"
  | "RS-9"
  | "RS-10"
  | "RS-11"
  | "RS-15"
  | "RS-16"
  | "RS-22"
  | "RS-23"
  | "RS-26"
  | "RS-30"
  | "RS-31"
  | "RS-32"
  | "RS-33"
  | "RS-7"
  | "RS-8"
  | "RS-20"
  | "RS-21"
  | "RS-12"
  | "RS-13"
  | "RS-18";
export type ResourceStandIn = StandInFamily<ResourcesFamily, ResourceControls, ResourceFault> & {
  close: () => Promise<void>;
};
export const RESOURCE_FAULTS = [
  "RS-1",
  "RS-2",
  "RS-5",
  "RS-6",
  "RS-9",
  "RS-10",
  "RS-11",
  "RS-15",
  "RS-16",
  "RS-22",
  "RS-23",
  "RS-26",
  "RS-30",
  "RS-31",
  "RS-32",
  "RS-33",
  "RS-7",
  "RS-8",
  "RS-20",
  "RS-21",
  "RS-12",
  "RS-13",
  "RS-18",
] as const satisfies readonly ResourceFault[];
