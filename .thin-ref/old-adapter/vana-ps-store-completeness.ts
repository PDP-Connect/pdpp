// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Isolated control: completeness read from the throwaway instance's store (no product read route).
//
// AS-53/minimum-ignores-collection-completeness (Core 1270) needs to know whether the fixture's empty stream holds its
// complete collection before and after the owner records it complete through the product's own route
// (vana-s-completion.ts, POST /v1/records/completions). The Personal Server has no route that reads that state back
// (results n-sync 01:18Z: the owner stream list carries only "account conflict", and the record routes exclude
// completion receipts, packages/core/src/pdpp-http/pdpp-records.ts:256). So the operator reads it from outside the
// product process, in the server's own record database, opened read-only.
//
// The one fact read: a row in pdpp_stream_completion for (instance, stream). The product's schema says what that row
// is: "A row says the stream's current live set is exactly what one full replace by `method` in `generation`
// delivered ... Only `replaceStream` writes it; any other write to the stream deletes it"
// (packages/server/src/storage/pdpp-records-sqlite-store.ts:251-265, PRIMARY KEY (instance, stream)). The completion
// route stores its receipt there under the instance the request names (pdpp-records.ts completion route, `instance:
// wire.instance`). A row present reads "complete"; no row reads "not-complete". Nothing is inferred from record counts
// or times. A store without that table, or one that cannot be opened, reads null and the case is Not run.
//
// Where: the run's own Personal Server, whose state directory scripts/vana-target.sh creates empty for this run, marks
// as its own (.pdpp-state-owner) and removes afterwards; its record database is <state>/index.db (vana-target.sh boot
// file, `initializeDatabase(join(STATE, "index.db"))`). The state directory is the parent of the declarations directory
// the launcher exports as PDPP_VANA_DECLARATION_PATH. Without that variable, the owner marker or the file, the read is
// null.
//
// The control never writes: the database is opened with SQLite's read-only flag and only SELECTs run. It runs nothing in
// the product process and changes no clock. The verdict comes only from the two approvals the case makes through
// product routes; these reads only establish the before and after states, and each is named on the case row with the
// raw value it read (SelectionFixture.streamCompletenessReads).

import { existsSync, lstatSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const STORE_COMPLETENESS_CONTROL =
  "isolated control: completeness read from the throwaway instance's store (no product read route)";

const STORE_FILE = "index.db";
const OWNER_MARKER = ".pdpp-state-owner";

/** The run's own launcher-owned state directory, or undefined when it cannot be named. */
export function launcherStateDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const declaration = env.PDPP_VANA_DECLARATION_PATH;
  if (!declaration) {
    return undefined;
  }
  const stateDir = dirname(dirname(declaration));
  return existsSync(join(stateDir, OWNER_MARKER)) && existsSync(join(stateDir, STORE_FILE)) ? stateDir : undefined;
}

/** Metadata guard for the exact launcher-owned disposable path; never bless an arbitrary or linked database. */
export function hasDisposableCompletenessStore(stateDir: string): boolean {
  if (!isAbsolute(stateDir)) return false;
  try {
    return lstatSync(stateDir).isDirectory() && lstatSync(join(stateDir, STORE_FILE)).isFile();
  } catch {
    return false;
  }
}


/** The completion row for one stream of one instance, read-only; undefined when the store has no such table. */
function completionRow(path: string, instance: string, stream: string): Record<string, unknown> | null | undefined {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const table = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pdpp_stream_completion'")
      .get();
    if (!table) {
      return undefined;
    }
    const row = db
      .prepare(
        "SELECT method, generation, source_collected_at, live_count FROM pdpp_stream_completion WHERE instance = ? AND stream = ?"
      )
      .get(instance, stream) as Record<string, unknown> | undefined;
    return row ?? null;
  } finally {
    db.close();
  }
}

/**
 * readStreamCompleteness for the selection fixture, and the list of what each read rested on. `instance` is the
 * fixture connection's handle, the one the completion route is called with.
 */
export function vanaStoreCompleteness(
  instance: string,
  stateDir: string | null | undefined = launcherStateDir(),
  isCurrentDisposable?: () => boolean,
): {
  readonly readStreamCompleteness: (stream: string) => Promise<"complete" | "not-complete" | null>;
  readonly streamCompletenessReads: () => readonly string[];
} {
  const reads: string[] = [];
  return {
    readStreamCompleteness: async (stream) => {
      if (stateDir == null || (isCurrentDisposable &&
          (!isCurrentDisposable() || !hasDisposableCompletenessStore(stateDir)))) {
        reads.push(`${STORE_COMPLETENESS_CONTROL}; no launcher-owned state directory, nothing read`);
        return null;
      }
      const path = join(stateDir, STORE_FILE);
      let row: Record<string, unknown> | null | undefined;
      try {
        row = completionRow(path, instance, stream);
      } catch (error) {
        reads.push(`${STORE_COMPLETENESS_CONTROL}; ${STORE_FILE} could not be read: ${String(error)}`);
        return null;
      }
      const where = `${STORE_FILE} pdpp_stream_completion WHERE instance = ${JSON.stringify(instance)} AND stream = ${JSON.stringify(stream)}`;
      if (row === undefined) {
        reads.push(`${STORE_COMPLETENESS_CONTROL}; ${STORE_FILE} has no pdpp_stream_completion table`);
        return null;
      }
      reads.push(`${STORE_COMPLETENESS_CONTROL}; ${where}: ${row === null ? "no row (not complete)" : `row ${JSON.stringify(row)} (complete)`}`);
      return row === null ? "not-complete" : "complete";
    },
    streamCompletenessReads: () => [...reads],
  };
}
