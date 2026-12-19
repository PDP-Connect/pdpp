// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-21: the stored-state fault that leaves a grant's client tokens with no link to their refresh family
// (conformance/v3/hooks/life/state-fault.mjs, `stored-change family-unlinked`), as an older writer stored them.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

test("family-unlinked removes only the named grant's client-token family link and reads it back", () => {
  const stateDir = mkdtempSync(join(tmpdir(), "state-fault-family-"));
  const db = new DatabaseSync(join(stateDir, "pdpp-auth.db"));
  db.exec("CREATE TABLE pdpp_access_tokens (grant_id TEXT, token_kind TEXT, family_id TEXT)");
  db.exec("CREATE TABLE pdpp_state_meta (id INTEGER, version INTEGER)");
  db.prepare("INSERT INTO pdpp_state_meta VALUES (1, 7)").run();
  const insert = db.prepare("INSERT INTO pdpp_access_tokens VALUES (?, ?, ?)");
  insert.run("grant-unlinked", "client", "family-1");
  insert.run("grant-linked", "client", "family-2");
  insert.run("grant-unlinked", "owner", "family-1");
  db.close();

  const hook = join(process.env.PDPP_KIT_DIR ?? join(import.meta.dirname, "..", "..", "v3"), "hooks", "life", "state-fault.mjs");
  const out = execFileSync(process.execPath, [hook, "stored-change", stateDir, "family-unlinked", "grant-unlinked"], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), { before: ["family-1"], after: [null], version: 7 });

  const check = new DatabaseSync(join(stateDir, "pdpp-auth.db"), { readOnly: true });
  const rows = check.prepare("SELECT grant_id, token_kind, family_id FROM pdpp_access_tokens ORDER BY grant_id, token_kind").all().map((row) => ({ ...row }));
  check.close();
  assert.deepEqual(rows, [
    { grant_id: "grant-linked", token_kind: "client", family_id: "family-2" },
    { grant_id: "grant-unlinked", token_kind: "client", family_id: null },
    { grant_id: "grant-unlinked", token_kind: "owner", family_id: "family-1" },
  ]);
});
