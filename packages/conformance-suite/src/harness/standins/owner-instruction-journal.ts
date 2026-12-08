// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { appendFileSync, readFileSync } from "node:fs";

export interface JournalRecord {
  readonly ending?: { readonly ended_at: string; readonly read_state: "revoked" | "expired" };
  readonly grantId: string;
  readonly instruction: {
    readonly instruction_id: string;
    readonly accepted_at: string;
    readonly effective_at: string;
    readonly stop_use_by: string;
  };
}

/** The owner lane uses a flushed journal so the write and reload probe cross a persistence boundary. */
export function ownerInstructionJournal(path: string) {
  let failNext = false;
  return {
    write(record: JournalRecord) {
      if (failNext) {
        failNext = false;
        return false;
      }
      appendFileSync(path, `${JSON.stringify(record)}\n`, { flush: true, mode: 0o600 });
      return true;
    },
    read(): ReadonlyMap<string, JournalRecord> {
      const records = new Map<string, JournalRecord>();
      for (const line of readFileSync(path, "utf8").trim().split("\n").filter(Boolean)) {
        const record = JSON.parse(line) as JournalRecord;
        records.set(record.grantId, record);
      }
      return records;
    },
    failNext() {
      failNext = true;
    },
  };
}

export type OwnerInstructionJournal = ReturnType<typeof ownerInstructionJournal>;
