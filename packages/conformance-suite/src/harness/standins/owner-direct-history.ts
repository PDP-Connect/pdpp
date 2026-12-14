// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import type { DirectHistoryDecision } from "../owner-lifecycle.ts";
import type { JournalRecord, OwnerInstructionJournal } from "./owner-instruction-journal.ts";
import { journalEntries } from "./owner-instruction-journal.ts";
import type { OwnerLifecycleFault } from "./owner-lifecycle-faults.ts";

export const HISTORY_RESTORE_PATH = "restore-direct-read-store";

export function directReadHistory(
  journal: OwnerInstructionJournal,
  restoredPath: string,
  hasFault: (fault: OwnerLifecycleFault) => boolean
) {
  let enabled = false;
  let restored = false;
  let witnessReachable = true;
  const snapshots = new Map<string, string>();
  const trace = new Map<string, DirectHistoryDecision>();

  function establishCurrency(local: string, authoritative: string | undefined): DirectHistoryDecision["currency"] {
    if (!restored && witnessReachable && local.length > 0 && hasFault("skip-direct-history-check")) {
      return "unchecked";
    }
    return authoritative === local || (restored && hasFault("trust-restored-history")) ? "current" : "unknown";
  }

  return {
    enable() {
      enabled = true;
    },
    async snapshot() {
      const id = randomUUID();
      snapshots.set(id, restored ? await readFile(restoredPath, "utf8") : journal.bytes());
      return id;
    },
    async restore(path: string, snapshot: string) {
      const bytes = snapshots.get(snapshot);
      if (path !== HISTORY_RESTORE_PATH || bytes === undefined) {
        throw new Error("The fixture cannot restore an unknown snapshot or path.");
      }
      await writeFile(restoredPath, bytes, { mode: 0o600, flush: true });
      restored = true;
    },
    loseCurrencyWitness() {
      witnessReachable = false;
    },
    recoverCurrency() {
      restored = false;
      witnessReachable = true;
    },
    trace: (requestId: string) => trace.get(requestId) ?? null,
    /** Snapshot used for this one decision, from the direct reader's actual source. */
    async authorization(
      requestId: string,
      clock: () => number
    ): Promise<
      | {
          readonly allowDecision: boolean;
          readonly history: ReadonlyMap<string, JournalRecord>;
        }
      | undefined
    > {
      if (!enabled) {
        return;
      }
      const startedAt = clock();
      const authoritative = witnessReachable ? journal.bytes() : undefined;
      const local = restored ? await readFile(restoredPath, "utf8") : journal.bytes();
      const currency = establishCurrency(local, authoritative);
      const localEvents = journalEntries(local);
      const events =
        !restored && localEvents.length > 1 && hasFault("omit-latest-terminal-event")
          ? localEvents.slice(0, -1)
          : localEvents;
      const allowDecision =
        currency !== "unknown" || (!(restored || witnessReachable) && hasFault("read-with-unknown-history"));
      trace.set(requestId, {
        requestId,
        startedAt,
        observedPositions: localEvents.map((_, index) => index + 1),
        usedPositions: allowDecision ? events.map((_, index) => index + 1) : [],
        currency,
      });
      return {
        allowDecision,
        history: new Map(events.map((entry) => [entry.grantId, entry])),
      };
    },
  };
}

export type DirectReadHistory = ReturnType<typeof directReadHistory>;
