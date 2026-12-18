// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";

interface RetainedHorizon {
  readonly context: string;
  readonly discard: () => void;
  lost: boolean;
  readonly until: number;
}

/** Retention metadata survives pruning of the stored visibility snapshot. */
export function fixtureSyncHistory(reuseCheckpointByStoreRevision = false) {
  const horizons = new Map<string, RetainedHorizon>();
  const reused = new Map<string, string>();
  const retention = 300;
  let now = 0;
  let enabled = false;
  return {
    enable() {
      enabled = true;
    },
    nextCheckpoint(context: string, revision: number) {
      const fresh = randomUUID();
      if (!reuseCheckpointByStoreRevision) {
        return fresh;
      }
      const key = JSON.stringify([context, revision]);
      const prior = reused.get(key);
      if (prior) {
        return prior;
      }
      reused.set(key, fresh);
      return fresh;
    },
    retain(token: string, context: string, discard: () => void) {
      if (enabled) {
        horizons.set(token, { context, discard, until: now + retention, lost: false });
      }
    },
    unavailable(token: string, context: string) {
      const horizon = horizons.get(token);
      return horizon?.context === context && horizon.lost;
    },
    discard(token: string) {
      const horizon = horizons.get(token);
      if (horizon) {
        horizon.discard();
        horizon.lost = true;
      }
    },
    advance(seconds: number) {
      now += seconds;
      for (const horizon of horizons.values()) {
        if (now >= horizon.until) {
          horizon.discard();
          horizon.lost = true;
        }
      }
    },
    now: () => now,
    retention,
  };
}

export type FixtureSyncHistory = ReturnType<typeof fixtureSyncHistory>;
