// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ResourceStreamSelection } from "../families/resources.ts";
import type { CollectionCoverage, CollectionOperation, ResourceCollectionTimeline } from "../resource-collection.ts";

type Collection = CollectionOperation & { readonly at: number };

function relevant(coverage: CollectionCoverage, grant: ResourceStreamSelection | undefined): boolean {
  if (coverage.kind !== "record") {
    return true;
  }
  return (
    (!grant?.resources || grant.resources.includes(coverage.id)) &&
    (!grant?.timeRange?.since || coverage.recordTime >= grant.timeRange.since) &&
    (!grant?.timeRange?.until || coverage.recordTime < grant.timeRange.until) &&
    (!grant || grant.fields.includes(coverage.field))
  );
}

export function collectionHistory() {
  let clock = Date.parse("2026-01-01T00:00:00Z");
  const history: Collection[] = [];
  const timeline: ResourceCollectionTimeline = {
    now: () => clock,
    advanceTo(at) {
      if (at < clock) {
        throw new RangeError("The disposable collection clock cannot go backwards.");
      }
      clock = at;
      return Promise.resolve();
    },
    runCollection(operation) {
      history.unshift({ ...operation, at: clock });
      return Promise.resolve({ at: clock, outcome: operation.outcome });
    },
  };
  return {
    timeline,
    last(
      stream: string,
      instanceId: string,
      grant: ResourceStreamSelection | undefined,
      granularity: number,
      countFailures: boolean,
      exposeOpenInterval: boolean
    ): number | null {
      const completed = history.filter(
        (operation) =>
          operation.stream === stream &&
          operation.instanceId === instanceId &&
          (operation.outcome === "committed" || (countFailures && operation.outcome === "failed"))
      );
      for (const operation of completed) {
        if (operation.coverage.kind === "indeterminate") {
          return null;
        }
        if (!relevant(operation.coverage, grant)) {
          continue;
        }
        const boundary = Math.floor(operation.at / granularity) * granularity;
        if (exposeOpenInterval || boundary + granularity <= clock) {
          return boundary / 1000;
        }
      }
      return null;
    },
  };
}
