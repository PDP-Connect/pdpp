// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The owner ending one of their connections, from the product's own owner routes (package res, plan row 36). The suite
// sends the kit's `instanceDelete` route, or `instanceDisconnect` when the kit names no other, and hands the product's reply to the case; the case reads Core before and
// after (the owner's list, the stream metadata) and decides from those reads, never from this reply. The throwaway
// instance is the suite's to change, so the suite puts the connection back afterwards: the kit's `instanceRegister`
// route, then the instance's seeded records through `ingest`, so the next case starts from the cast as seeded.

import type { PdppResponse } from "../http.ts";
import { baseValues, type KitRun, routeContext, writeConnectionHandle } from "../kit/kit-config.ts";
import { callRoute, type RouteContext } from "../kit/route-template.ts";
import { mintedOwner } from "../seed/minted-owner.ts";
import { stop } from "../case-stop.ts";
import { routeRefusal } from "../seed/record-writes.ts";
import type { WholeStoreBackup } from "../whole-store-backup.ts";
import type { ResourcesFamily } from "./resources.ts";

const accepted = (status: number) => status >= 200 && status < 300;
const EMITTED = "2026-03-01T00:00:00Z";

export interface OwnerInstanceControl {
  readonly disconnectOwnerInstance: NonNullable<ResourcesFamily["disconnectOwnerInstance"]>;
  /** True when the kit states that the ended connection is no longer stored. */
  readonly removalDeletes: boolean;
  /** Put every connection a case ended back, with the records the seed gave it. A no-op when none was ended. */
  readonly restore: () => Promise<void>;
  /** `restore`, while a connection a case ended is not back yet; undefined otherwise. */
  readonly owed: () => (() => Promise<void>) | undefined;
}

/**
 * The owner deleting a record the shared cast needs. A product may keep an owner-deleted record away for good, also when
 * the source sends it again, so the suite cannot write it back: it takes a copy of the whole store before the delete and
 * restores it after the case. Without a whole-store backup the record is written back as before (`record-writes.ts`).
 */
export function ownerDeleteUndo(wholeStore: () => WholeStoreBackup | undefined) {
  let copy: string | undefined;
  const restore = async (): Promise<void> => {
    if (copy === undefined) return;
    // Forgotten only once the store is back: a restore that failed is still owed.
    await wholeStore()?.restore(copy);
    copy = undefined;
  };
  return {
    beforeOwnerDelete: async (): Promise<void> => {
      copy ??= await wholeStore()?.capture();
    },
    owed: () => (copy === undefined ? undefined : restore),
    restore,
  };
}

/** Undefined unless the kit declares the routes: an ending the suite cannot undo is not offered (the member's own rule). */
export function ownerInstanceControl(options: {
  /** The data the seed stored for each record, by `instance\0stream\0id`. */
  readonly originals: ReadonlyMap<string, Record<string, unknown>>;
  readonly run: KitRun;
  readonly session?: RouteContext["session"];
  readonly sourceAlias: string;
  readonly sourceId: string;
  /** Served handles of the seeded first and second connections, in that order. */
  readonly storedInstances?: readonly string[];
  /** The run's whole-store backup, read when needed (it opens after the seed). A product that retires a removed handle is put back with it. */
  readonly wholeStore?: () => WholeStoreBackup | undefined;
}): OwnerInstanceControl | undefined {
  const { originals, run, session, sourceAlias, sourceId } = options;
  const { ingest, instanceDelete, instanceDisconnect, instanceRegister } = run.parameters.routes ?? {};
  const removal = instanceDelete ?? instanceDisconnect;
  if (!(removal && instanceRegister && ingest && run.multiInstance)) return undefined;
  // A product that deletes a connection, or retires a removed handle for good, cannot take it again: the connection is put back by restoring the
  // whole store as it was before the owner ended it, and a run with no whole-store backup does not offer the ending.
  const retires = instanceDelete !== undefined || run.parameters.instanceRemoval === "retires-handle";
  if (retires && !options.wholeStore) return undefined;
  const context = routeContext(run, session);
  const values = { ...baseValues(run), source: sourceId, sourceAlias };
  const valuesFor = (instanceId: string) => ({
    ...values, instance: writeConnectionHandle(run, sourceId, instanceId, options.storedInstances), instanceId,
  });
  const minted = mintedOwner(run, context, values, undefined, valuesFor);
  const ended = new Set<string>();

  let copy: string | undefined;
  const disconnectOwnerInstance = async (instanceId: string): Promise<PdppResponse> => {
    if (retires && copy === undefined) {
      const backup = options.wholeStore?.();
      if (!backup) throw stop.control("resources.disconnectOwnerInstance", "A whole-store backup to put the connection back with: the run offers none");
      copy = await backup.capture();
    }
    const owner = minted ? await minted.mintOnlyWriter(instanceId) : context;
    // Marked before it is sent: the product may end the connection and its answer be lost. A restore of a connection that
    // is still there answers 409, which is allowed.
    ended.add(instanceId);
    return (await callRoute(removal, valuesFor(instanceId), owner)).reply;
  };

  const restore = async (): Promise<void> => {
    if (retires) {
      if (copy === undefined) return;
      // Forgotten only once the store is back: a restore that failed is still owed.
      await options.wholeStore?.()?.restore(copy);
      copy = undefined;
      ended.clear();
      return;
    }
    for (const instanceId of [...ended]) {
      const writer = minted ? await minted.registerWriter(instanceId) : context;
      if (!minted) {
        const registered = await callRoute(instanceRegister, valuesFor(instanceId), context);
        if (!accepted(registered.reply.status) && registered.reply.status !== 409) {
          throw routeRefusal("instanceRegister", "instance registration route", registered.reply, instanceRegister.as !== "none");
        }
      }
      const byStream = new Map<string, { id: string; key: string; emittedAt: string; data: Record<string, unknown> }[]>();
      for (const [key, data] of originals) {
        const [instance, stream, id] = key.split("\u0000") as [string, string, string];
        if (instance !== instanceId) continue;
        byStream.set(stream, [...(byStream.get(stream) ?? []), { id, key: id, emittedAt: EMITTED, data }]);
      }
      for (const [stream, records] of byStream) {
        const sent = await callRoute(ingest, { ...valuesFor(instanceId), stream, records }, writer);
        if (!accepted(sent.reply.status)) {
          throw routeRefusal("ingest", `ingest route (stream ${stream}, after the connection was put back)`, sent.reply, ingest.as !== "none");
        }
      }
      ended.delete(instanceId);
    }
  };

  return { disconnectOwnerInstance, removalDeletes: retires, restore, owed: () => (copy !== undefined || ended.size > 0 ? restore : undefined) };
}
