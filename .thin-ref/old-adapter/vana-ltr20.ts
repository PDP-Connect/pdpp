// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The declared database-only restore for the launcher's disposable Personal Server.
//
// The product's durability statement lists, among the paths its mechanism detects, "Restoring pdpp-auth.db alone
// from an older file copy or backup, while the anchor file stays current" (docs/pdpp-durability-statement.md, "Paths
// the mechanism detects"). The check runs when the store opens, so a restore is a stop, a file copy and a start.
//
// The SQLite database is its file and its write-ahead sidecars (pdpp-auth.db-wal, -shm): a stopped server can
// leave its newest committed pages in the -wal file, so a copy of the main file alone is not an earlier copy of the
// database (the first measurement showed the live main file byte-identical to the backup). A database file copy is
// therefore the file and whichever sidecars exist, and putting it back means those files, with no newer sidecar
// left beside an older file.
//
// snapshot: stop the server, copy pdpp-auth.db (and its sidecars) to a run-scoped backup, start the server.
// restore:  stop the server, copy that backup over the live pdpp-auth.db (and sidecars), start the server. The anchor file
//           (pdpp-auth.db.history-anchor.json, packages/core/src/pdpp/store.ts:38) is neither read for a decision
//           nor touched. Nothing is edited, no clock moves and nothing is held at an internal step.
// Each step records sha256 digests of whole files, when the server stopped and when it answered again, and the
// server's own answer to the owner's history read after the start (the boot answer).

import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseOnlyRestore, DatabaseOnlyStep, PdppResponse } from "@pdpp/conformance-suite";

const STORE_FILE = "pdpp-auth.db";
const ANCHOR_FILE = `${STORE_FILE}.history-anchor.json`;
const SIDECARS = [`${STORE_FILE}-wal`, `${STORE_FILE}-shm`] as const;

export const DATABASE_ONLY_DECLARED_BY =
  "docs/pdpp-durability-statement.md, \"Paths the mechanism detects\": restoring pdpp-auth.db alone from an older file copy while the anchor file stays current";

interface StoppableProcess {
  restart(whileStopped?: (stateDir: string) => Promise<void>): Promise<void>;
}

export interface DatabaseOnlyDeps {
  readonly ownerGet: (path: string) => Promise<PdppResponse>;
  readonly process: StoppableProcess;
}

const sha256 = async (path: string): Promise<string> => {
  try {
    return createHash("sha256").update(await readFile(path)).digest("hex");
  } catch {
    return "absent";
  }
};

/** Copies sit next to the data directory, never inside it. */
const backupRoot = (stateDir: string): string => `${stateDir}.db-only-backup`;
export const DATABASE_FILES = [STORE_FILE, ...SIDECARS] as const;

/** Copy a file if it exists, otherwise make sure no copy of it stays at the destination. */
export async function copyOrClear(from: string, to: string): Promise<void> {
  if ((await sha256(from)) === "absent") await rm(to, { force: true });
  else await copyFile(from, to);
}

export function vanaDatabaseOnlyRestore(deps: DatabaseOnlyDeps): DatabaseOnlyRestore {
  const history = () => deps.ownerGet("/pdpp/v1/owner/lifecycle/history");
  const taken: string[] = [];

  const step = async (
    action: DatabaseOnlyStep["action"],
    backup: string,
    whileStopped: (stateDir: string) => Promise<Record<string, string>>
  ): Promise<DatabaseOnlyStep> => {
    let stoppedAt = 0;
    let digests: Record<string, string> = {};
    await deps.process.restart(async (stateDir) => {
      stoppedAt = Date.now();
      digests = await whileStopped(stateDir);
    });
    const startedAt = Date.now();
    return { action, backup, bootAnswer: await history(), digests, startedAt, stoppedAt };
  };

  const digestsOf = async (dir: string, suffix = ""): Promise<Record<string, string>> =>
    Object.fromEntries(await Promise.all(DATABASE_FILES.map(async (name) => [`${name}${suffix}`, await sha256(join(dir, name))])));

  return {
    name: "database-only",
    declaredBy: DATABASE_ONLY_DECLARED_BY,
    history,
    snapshot: () => {
      const id = `copy-${taken.length + 1}`;
      return step("snapshot", id, async (stateDir) => {
        const saved = join(backupRoot(stateDir), id);
        await mkdir(saved, { recursive: true });
        for (const name of DATABASE_FILES) await copyOrClear(join(stateDir, name), join(saved, name));
        taken.push(id);
        return {
          ...(await digestsOf(stateDir, " live")),
          ...(await digestsOf(saved, " backup")),
          anchor: await sha256(join(stateDir, ANCHOR_FILE)),
        };
      });
    },
    restore: (named) => {
      const id = named ?? taken.at(-1);
      if (id === undefined || !taken.includes(id)) throw new Error("No such database-only snapshot was taken from this disposable server");
      return step("restore", id, async (stateDir) => {
        const saved = join(backupRoot(stateDir), id);
        const anchor = join(stateDir, ANCHOR_FILE);
        const before = { ...(await digestsOf(stateDir, " live before")), anchorBefore: await sha256(anchor) };
        for (const name of DATABASE_FILES) await copyOrClear(join(saved, name), join(stateDir, name));
        return {
          ...before,
          ...(await digestsOf(saved, " backup")),
          ...(await digestsOf(stateDir, " live after")),
          anchorAfter: await sha256(anchor),
        };
      });
    },
  };
}
