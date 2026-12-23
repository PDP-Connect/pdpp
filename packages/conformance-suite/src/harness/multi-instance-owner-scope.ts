// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { MultiInstanceFixture } from "./adapter.ts";

/**
 * An owner scope over two instances of one stream, for a target whose client grants cannot list two instances
 * (`MultiInstanceFixture.fanInRefused`). The owner token names a source, not a grant, so it covers every instance of
 * the source whether or not a client grant could. `records` is what the adapter wrote, never read back.
 */
export interface MultiInstanceOwnerScope {
  /** True only when every connection the token covers was created by the adapter for disposable use. */
  readonly disposable?: true;
  /** The owner's handles for the two instances. */
  readonly instanceIds: readonly [string, string];
  /** The query parameters an owner read of this stream carries, where they differ from the target's `ownerReadParams`. */
  readonly ownerQuery?: Readonly<Record<string, string>>;
  readonly records: readonly { readonly id: string; readonly instanceId: string }[];
  /** Owner token whose scope covers both instances of `MultiInstanceFixture.stream`. */
  readonly token: string;
}

/** An owner scope arranged by itself, with the stream its records are in (`TargetAdapter.multiInstanceOwnerScope`). */
export type OwnerScopeOverStream = MultiInstanceOwnerScope & { readonly stream: string };

export type MultiInstanceFixtureWithOwnerScope = MultiInstanceFixture & {
  readonly ownerScope?: MultiInstanceOwnerScope;
};
