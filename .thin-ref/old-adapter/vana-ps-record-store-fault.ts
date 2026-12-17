// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Operator control, isolated control: damage the record store of a throwaway Personal Server while it is stopped, and
// put the undamaged store back afterwards. This is the premise of Core's `api_error` row (HTTP 500, "Internal server
// error"): a read that reaches a record store it cannot read. Nothing here touches product code and nothing runs inside
// the product process.
//
// The fault is made from outside, in the stopped server's own record database (index.db): the write-ahead log is merged
// into the file (what a clean stop does), the file is copied to a place outside the data directory, and the first page
// of each b-tree of the record tables (`pdpp_records` and its indexes) is overwritten with
// bytes that are not a page. The server is then started on the file. No row is written, no state a route can make is
// made: the stored pages are damaged, as a failing disk would damage them. The repair is the operator's own: stop the
// server, put the copy back, start it.
//
// The kit reads nothing from the damaged store. What the server then answers, and what it writes to its operator log for
// the request, are the evidence.

import { copyFile, mkdir, open, rm } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const STORE_FILE = "index.db";
const SIDECARS = ["-wal", "-shm"] as const;
// Only the current-record table: a server start reads the history table (its blob sweep), and a store that refuses to start
// is not the premise. A list read goes through the record table.
const RECORD_TABLES = ["pdpp_records"] as const;

/** The copy sits next to the data directory, never inside it. */
export const faultBackupDir = (stateDir: string): string => join(`${stateDir}.record-store-fault-backup`);

/** Roots of the record tables' b-trees, and the page size, read from the stopped store's schema after a checkpoint. */
function recordRoots(path: string): { readonly pageSize: number; readonly roots: readonly number[] } {
  const db = new DatabaseSync(path);
  try {
    // Merge the log into the file, as a clean stop does; the damage and the copy then concern one file.
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const pageSize = Number((db.prepare("PRAGMA page_size").get() as { page_size: number }).page_size);
    const rows = db
      .prepare(`SELECT rootpage FROM sqlite_master WHERE rootpage > 0 AND tbl_name IN (${RECORD_TABLES.map(() => "?").join(",")})`)
      .all(...RECORD_TABLES) as { rootpage: number }[];
    return { pageSize, roots: rows.map((row) => Number(row.rootpage)) };
  } finally {
    db.close();
  }
}

/** While the server is stopped: copy the record database aside, then damage the record tables' root pages. */
export async function damageRecordStore(stateDir: string): Promise<void> {
  const path = join(stateDir, STORE_FILE);
  const { pageSize, roots } = recordRoots(path);
  if (roots.length === 0) throw new Error("The stopped server's record database has no record tables to damage");
  const backup = faultBackupDir(stateDir);
  await mkdir(backup, { recursive: true });
  await copyFile(path, join(backup, STORE_FILE));
  const file = await open(path, "r+");
  try {
    for (const root of roots) await file.write(Buffer.alloc(pageSize, 0xff), 0, pageSize, (root - 1) * pageSize);
    await file.sync();
  } finally {
    await file.close();
  }
}

/** While the server is stopped: put the copy taken by `damageRecordStore` back and clear the sidecars of the damaged file. */
export async function repairRecordStore(stateDir: string): Promise<void> {
  const path = join(stateDir, STORE_FILE);
  for (const suffix of SIDECARS) await rm(`${path}${suffix}`, { force: true });
  await copyFile(join(faultBackupDir(stateDir), STORE_FILE), path);
}

/** Remove the copy once the repair is done. */
export async function discardRecordStoreBackup(stateDir: string): Promise<void> {
  await rm(faultBackupDir(stateDir), { recursive: true, force: true });
}
