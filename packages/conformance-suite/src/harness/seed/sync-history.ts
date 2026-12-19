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
import { COMPOUND_KEY_RECORD, LEGACY_STREAMS } from "./legacy-extras.ts";

const BLOB_MEMBERS = ["blob_ref", "hidden_ref", "folder"] as const;

export interface SyncHistorySeed {
  readonly instances: { readonly first: string };
  readonly storedInstances: readonly string[];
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
      .filter(({ instanceId }) => seeded.storedInstances.includes(instanceId));
    const streams = [...new Set(rows.map(({ stream }) => stream))];
    const inventory = streams.map((stream) => {
      const own = rows.filter((row) => row.stream === stream);
      // The disposable row is written as given, so it carries no blob members: a stream whose every record refers to a blob
      // (the legacy blob fixtures) is copied with those members left out.
      const copied = own.find(({ data }) => !BLOB_MEMBERS.some((member) => member in data)) ?? own[0];
      if (!copied) {
        throw stop.fixture("sync-history-disposable-template", `Stream ${stream} holds no seeded record to copy a disposable row from.`);
      }
      const template = { ...copied, data: Object.fromEntries(Object.entries(copied.data).filter(([name]) => !(BLOB_MEMBERS as readonly string[]).includes(name))) };
      const records = own.map((row) => ({ id: row.id, instanceId: row.instanceId }));
      if (stream === LEGACY_STREAMS.compoundKey) {
        // A compound key's record is named by its components, as the seed's own record is: a disposable one has components of its own.
        const components = Object.fromEntries(Object.keys(COMPOUND_KEY_RECORD).map((name) => [name, `rs7a-${name}`]));
        return { stream, records, disposable: { id: JSON.stringify(Object.values(components)), instanceId: seeded.instances.first, data: components } };
      }
      const id = `rs7a-${stream}`;
      return {
        stream,
        records,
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
