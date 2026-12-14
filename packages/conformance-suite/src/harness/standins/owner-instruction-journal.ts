// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { appendFileSync, readFileSync } from "node:fs";

export interface JournalRecord {
  readonly disposition?: "keep" | "delete";
  readonly ending?: { readonly ended_at: string; readonly read_state: "revoked" | "expired" };
  readonly grantId: string;
  readonly instruction?: {
    readonly instruction_id: string;
    readonly accepted_at: string;
    readonly effective_at: string;
    readonly stop_use_by: string;
  };
}

export function journalEntries(bytes: string): readonly JournalRecord[] {
  return bytes
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as JournalRecord);
}

/** A flushed journal keeps owner acknowledgements and reload probes on the same storage boundary. */
export function ownerInstructionJournal(path: string, writeBehind = false) {
  let failNext = false;
  // Seeded fault: the stand-in acknowledges an instruction and appends it to the journal only at a graceful stop.
  let held: JournalRecord[] = [];
  const bytes = () => readFileSync(path, "utf8");
  const entries = () => journalEntries(bytes());
  return {
    write(record: JournalRecord) {
      if (failNext && record.instruction) {
        failNext = false;
        return false;
      }
      if (writeBehind && record.instruction) {
        held.push(record);
        return true;
      }
      appendFileSync(path, `${JSON.stringify(record)}\n`, { flush: true, mode: 0o600 });
      return true;
    },
    /** A graceful stop writes what was held. */
    flush() {
      for (const record of held) {
        appendFileSync(path, `${JSON.stringify(record)}\n`, { flush: true, mode: 0o600 });
      }
      held = [];
    },
    /** A kill loses what was held. */
    drop() {
      held = [];
    },
    bytes,
    entries,
    read: (): ReadonlyMap<string, JournalRecord> => new Map(entries().map((record) => [record.grantId, record])),
    failNext() {
      failNext = true;
    },
  };
}

export type OwnerInstructionJournal = ReturnType<typeof ownerInstructionJournal>;
