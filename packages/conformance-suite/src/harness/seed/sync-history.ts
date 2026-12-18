// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The sync-history fixture of a product whose history no clock prunes (parameters `syncRetention: "unbounded"`). The
// inventory is the cast the seed stored, per stream, read back through the owner's own listing by the case; the disposable
// row of each stream is a copy of a seeded row with no blob members. Nothing ages, so `advance` is never asked for, and
// history is lost only by the run's whole-store restore (`wholeStore`), which the case needs and the product need not offer.

import { stop } from "../case-stop.ts";
import type { ResourceSyncHistory, ResourcesFamily } from "../families/resources.ts";
import type { KitRun } from "../kit/kit-config.ts";

const BLOB_MEMBERS = ["blob_ref", "folder"] as const;

export interface SyncHistorySeed {
  readonly instances: { readonly first: string };
  readonly storedInstances: readonly string[];
  /** The streams of the source the cast belongs to: the seed's other sources (a reference source's blobs) are not its owner's listing. */
  readonly streams: readonly string[];
  /** The data the seed stored for each record, by `instance\0stream\0id`. */
  readonly originals: ReadonlyMap<string, Record<string, unknown>>;
}

/** Undefined unless the kit declares an unbounded history: a finite one needs a clock the suite cannot invent. */
export function syncHistoryOfKit(run: KitRun, seeded: SyncHistorySeed, wholeStore?: ResourcesFamily["wholeStoreBackup"]): (() => Promise<ResourceSyncHistory>) | undefined {
  if (run.parameters.syncRetention !== "unbounded") return undefined;
  return () => {
    const rows = [...seeded.originals]
      .map(([key, data]) => {
        const [instanceId, stream, id] = key.split("\u0000") as [string, string, string];
        return { instanceId, stream, id, data };
      })
      .filter(({ instanceId, stream }) => seeded.storedInstances.includes(instanceId) && seeded.streams.includes(stream));
    const streams = [...new Set(rows.map(({ stream }) => stream))];
    const inventory = streams.map((stream) => {
      const own = rows.filter((row) => row.stream === stream);
      const template = own.find(({ data }) => !BLOB_MEMBERS.some((member) => member in data));
      if (!template) {
        throw stop.fixture("sync-history-disposable-template", `Stream ${stream} holds no seeded record without blob members to copy a disposable row from.`);
      }
      const id = `rs7a-${stream}`;
      return {
        stream,
        records: own.map((row) => ({ id: row.id, instanceId: row.instanceId })),
        disposable: { id, instanceId: seeded.instances.first, data: { ...template.data, ...(Object.hasOwn(template.data, "id") ? { id } : {}) } },
      };
    });
    return Promise.resolve({
      inventory,
      advance: () => {
        throw stop.control("resources.openSyncHistory.advance", "The product's history is unbounded: no clock ages it, so no case advances one.");
      },
      loseHistory: () => {
        throw stop.control("resources.openSyncHistory.loseHistory", "The product's history is unbounded: it is lost only by the operator's whole-store restore.");
      },
      now: () => Date.now() / 1000,
      retentionSeconds: Number.POSITIVE_INFINITY,
      ...(wholeStore && { wholeStore }),
    });
  };
}
