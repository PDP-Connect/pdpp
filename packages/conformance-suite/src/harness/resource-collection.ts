// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

/** The source-side scope of a collection or confirmation, fixed before it runs. */
export type CollectionCoverage =
  | { readonly kind: "all" | "indeterminate" }
  | { readonly kind: "record"; readonly id: string; readonly recordTime: string; readonly field: string };

export interface CollectionOperation {
  readonly coverage: CollectionCoverage;
  readonly instanceId: string;
  readonly outcome: "committed" | "failed" | "unfinished";
  readonly stream: string;
}

/**
 * A disposable empty collection history for the ordinary resource family. Advance
 * the source and server clocks together, without moving the authorization clock.
 * Drive the real collection/confirmation input, including failed and pending
 * operations, and confirm its state independently of the RS freshness reply.
 * A committed no-change confirmation must also be observable.
 */
export interface ResourceCollectionTimeline {
  readonly advanceTo: (unixMillis: number) => Promise<void>;
  readonly now: () => number;
  readonly runCollection: (operation: CollectionOperation) => Promise<{
    readonly at: number;
    readonly outcome: CollectionOperation["outcome"];
  } | null>;
}
