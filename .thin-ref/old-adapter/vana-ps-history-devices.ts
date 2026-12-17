// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// `historyStorageDevices` (Core 1828: "An AS that keeps its history on a single disk MUST NOT claim that the record survives
// loss of that disk"). Whether the history is on one disk is a fact about the machine, so the operator reads it from the
// machine, outside the throwaway server: the device (`st_dev`) of each file the history is kept in. The product is not asked
// and its own statement is not trusted for it. The files are the database, the history anchor and the journal of owner
// actions taken while history is unavailable (docs/pdpp-durability-statement.md). The journal is created on its first
// record, so until then the device read is the one of the directory the product creates it in.

import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { LifecycleFixture } from "@pdpp/conformance-suite";
import { PENDING_ACTION_FILE } from "./vana-ps-pending-write-fault.ts";
import { ANCHOR_FILE } from "./vana-ps-deployment-events.ts";
import type { VanaClockProcess } from "./vana-ps-clock-process.ts";

const DATABASE_FILE = "pdpp-auth.db";

const FILES = [
  ["database", DATABASE_FILE],
  ["anchor", ANCHOR_FILE],
  ["pending-action journal", PENDING_ACTION_FILE],
] as const;

type HistoryProcess = Pick<VanaClockProcess, "stateDir">;
type Devices = NonNullable<Awaited<ReturnType<NonNullable<LifecycleFixture["historyStorageDevices"]>>>>;

/** The device a file is on, or its directory's when the file does not exist yet. Throws on any other failure. */
async function deviceOf(path: string, directory: string) {
  try {
    return { device: (await stat(path, { bigint: true })).dev.toString(), read: `st_dev of ${path}` };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return { device: (await stat(directory, { bigint: true })).dev.toString(), read: `st_dev of ${directory} (${path} is not created until its first record)` };
  }
}

export function historyStorageMember(process: HistoryProcess): Pick<LifecycleFixture, "historyStorageDevices"> {
  return {
    historyStorageDevices: async (): Promise<Devices> => ({
      files: await Promise.all(
        FILES.map(async ([name, file]) => ({ name, ...(await deviceOf(join(process.stateDir, file), process.stateDir)) })),
      ),
    }),
  };
}
