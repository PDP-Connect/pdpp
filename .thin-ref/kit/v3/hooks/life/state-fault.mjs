#!/usr/bin/env node
// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Stored-state faults of the Personal Server, made from outside while the server is stopped. The launcher's `fault` action
// (and `up --config` for `historyLoss` and `storeFault`) calls this with the server's state folder; the suite never learns
// the file names or the schema. Nothing here runs inside the product, and no row a route could make is made: the stored
// pages and documents are damaged as a failing disk or an older writer would leave them.
//
//   node state-fault.mjs <name> <serverStateDir> [argument]
//
// Names (exit 0 done, 3 not offered, 1 failed):
//   history-loss                   remove the whole authorization history store (database and write-ahead sidecars)
//   internal-fault                 copy the record database aside, then overwrite the record table's root pages
//   internal-fault-repair          put the copy back; internal-fault-discard removes it
//   legacy-authorization [grant]   the stored grant (every grant without an argument) loses its required-fields lists,
//                                  with the integrity value rewritten to match (an intact record of an older writer)
//   missing-binding <grant>        the stored grant loses the member that binds it to its client, integrity rewritten
//   grant-version <grant> <v>      the stored grant under another version, integrity rewritten
//   grant-text <grant> <text>      text where the grant document belongs, integrity rewritten
//   grant-unsealed <grant>         the stored grant document changed with the integrity value left as issued (corruption)
//   unsupported-version | malformed-shape   the store's version row names a version no build supports / holds text
//   empty-store                    replace the authorization store with an empty one (database, sidecars, anchor, journal)
//   db-copy <id> | db-restore <id> copy / restore the authorization database and its sidecars only
// The faults `field-lookup`, `unsafe-projection`, `expired-checkpoint` and `invalid-stored-time` are not offered (exit 3):
// the server keeps no store of them that can be damaged, and the kit adds none.

import { createHash } from "node:crypto";
import { copyFile, mkdir, open, readdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const AUTH = "pdpp-auth.db";
const RECORDS = "index.db";
const SIDECARS = ["-wal", "-shm"];
const DATABASE_FILES = [AUTH, ...SIDECARS.map((suffix) => `${AUTH}${suffix}`)];

const [name, stateDir, ...rest] = process.argv.slice(2);
if (!(name && stateDir)) {
  process.stderr.write("usage: state-fault.mjs <name> <serverStateDir> [argument]\n");
  process.exit(1);
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

function editGrant(grantId, edit, integrity) {
  const db = new DatabaseSync(join(stateDir, AUTH));
  try {
    const rows = grantId
      ? db.prepare("SELECT grant_id, grant_json FROM pdpp_grants WHERE grant_id = ?").all(grantId)
      : db.prepare("SELECT grant_id, grant_json FROM pdpp_grants").all();
    if (grantId && rows.length === 0) throw new Error(`The stopped server's store holds no grant ${grantId}`);
    for (const row of rows) {
      const document = parse(row.grant_json);
      if (!isObject(document)) throw new Error(`The stored grant ${row.grant_id} is not a document this control can change`);
      const next = edit(document);
      const text = typeof next === "string" ? next : JSON.stringify(next);
      db.prepare("UPDATE pdpp_grants SET grant_json = ? WHERE grant_id = ?").run(text, row.grant_id);
      if (integrity === "sealed") {
        db.prepare("INSERT INTO pdpp_grant_integrity (grant_id, integrity) VALUES (?, ?) ON CONFLICT(grant_id) DO UPDATE SET integrity = excluded.integrity").run(row.grant_id, sha256(text));
      }
    }
  } finally {
    db.close();
  }
}

const withoutRequiredFields = (document) => ({
  ...document,
  streams: Array.isArray(document.streams) ? document.streams.map(({ required_fields: _required, ...stream }) => stream) : document.streams,
});
const withoutClient = ({ client: _client, ...document }) => document;

function damageVersion(value) {
  const db = new DatabaseSync(join(stateDir, AUTH));
  try {
    if (db.prepare("SELECT version FROM pdpp_state_meta WHERE id = 1").all().length !== 1) throw new Error("The stopped server's store has no version row to damage");
    db.prepare("UPDATE pdpp_state_meta SET version = ? WHERE id = 1").run(value);
  } finally {
    db.close();
  }
}

const backupOf = () => `${stateDir}.record-store-fault-backup`;

async function damageRecordStore() {
  const path = join(stateDir, RECORDS);
  const db = new DatabaseSync(path);
  let pageSize;
  let roots;
  try {
    // Merge the log into the file, as a clean stop does; the damage and the copy then concern one file.
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    pageSize = Number(db.prepare("PRAGMA page_size").get().page_size);
    roots = db.prepare("SELECT rootpage FROM sqlite_master WHERE rootpage > 0 AND tbl_name = 'pdpp_records'").all().map((row) => Number(row.rootpage));
  } finally {
    db.close();
  }
  if (roots.length === 0) throw new Error("The stopped server's record database has no record table to damage");
  await mkdir(backupOf(), { recursive: true });
  await copyFile(path, join(backupOf(), RECORDS));
  const file = await open(path, "r+");
  try {
    for (const root of roots) await file.write(Buffer.alloc(pageSize, 0xff), 0, pageSize, (root - 1) * pageSize);
    await file.sync();
  } finally {
    await file.close();
  }
}

/** Every file of the authorization store: the database, its sidecars, the history anchor and the pending-action journal. */
async function authorizationFiles() {
  return (await readdir(stateDir)).filter((file) => file === AUTH || file.startsWith(`${AUTH}-`) || file.startsWith(`${AUTH}.`));
}

const copies = (id) => join(`${stateDir}.db-only-backup`, id);

try {
  switch (name) {
    case "history-loss":
      for (const file of DATABASE_FILES) await rm(join(stateDir, file), { force: true });
      break;
    case "internal-fault":
      await damageRecordStore();
      break;
    case "internal-fault-repair":
      for (const suffix of SIDECARS) await rm(join(stateDir, `${RECORDS}${suffix}`), { force: true });
      await copyFile(join(backupOf(), RECORDS), join(stateDir, RECORDS));
      break;
    case "internal-fault-discard":
      await rm(backupOf(), { recursive: true, force: true });
      break;
    case "legacy-authorization":
      editGrant(rest[0], withoutRequiredFields, "sealed");
      break;
    case "missing-binding":
      editGrant(rest[0], withoutClient, "sealed");
      break;
    case "grant-version":
      editGrant(rest[0], (document) => ({ ...document, version: rest[1] }), "sealed");
      break;
    case "grant-text":
      editGrant(rest[0], () => rest[1], "sealed");
      break;
    case "grant-unsealed":
      editGrant(rest[0], (document) => document, "unsealed");
      break;
    case "unsupported-version":
      damageVersion(999);
      break;
    case "malformed-shape":
      damageVersion("malformed");
      break;
    case "empty-store":
      for (const file of await authorizationFiles()) await rm(join(stateDir, file), { force: true });
      break;
    case "db-copy": {
      const saved = copies(rest[0]);
      await mkdir(saved, { recursive: true });
      for (const file of DATABASE_FILES) {
        if (existsSync(join(stateDir, file))) await copyFile(join(stateDir, file), join(saved, file));
        else await rm(join(saved, file), { force: true });
      }
      break;
    }
    case "db-restore": {
      const saved = copies(rest[0]);
      if (!existsSync(saved)) throw new Error(`No database copy ${rest[0]}`);
      for (const file of DATABASE_FILES) {
        if (existsSync(join(saved, file))) await copyFile(join(saved, file), join(stateDir, file));
        else await rm(join(stateDir, file), { force: true });
      }
      break;
    }
    case "field-lookup":
    case "unsafe-projection":
    case "expired-checkpoint":
    case "invalid-stored-time":
      process.stderr.write(`[state-fault] not offered: ${name}\n`);
      process.exit(3);
      break;
    default:
      process.stderr.write(`[state-fault] unknown fault ${name}\n`);
      process.exit(1);
  }
} catch (error) {
  process.stderr.write(`[state-fault] ${name} failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
