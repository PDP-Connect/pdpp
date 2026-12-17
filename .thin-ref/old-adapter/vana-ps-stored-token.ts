// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Isolated control: give one stored access token a token kind this build does not define, in the stopped throwaway
// server's own store. Core Section 8 ("Token kind extensibility") says a resource server that receives a
// `pdpp_token_kind` it does not recognize treats the token as unauthorized for all operations. A co-located server only
// holds such a token when its store was written by a build that defines more kinds, which is a stored-state fault with
// the same premise as a store of an unknown version (vana-ps-stored-grant.ts, vana-ps-bad-store.ts), so the fault is made
// the same way: from outside the product, in the authorization database file (pdpp-auth.db) the stopped server left.
// This build's table restricts the column to its own two kinds, so the check is switched off on this one connection to
// write the value a newer build's store would hold. The grant and its token were issued through the product's
// ordinary routes first; nothing here creates a token, and no product code is involved.

import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const STORE_FILE = "pdpp-auth.db";

/** The kinds of the stored access tokens of one grant, read back from the file. */
export interface StoredTokenKinds {
  readonly grantId: string;
  readonly kinds: readonly string[];
}

/** Write `kind` as the stored kind of every access token issued for the grant, and return what the file now says. */
export function setStoredTokenKind(stateDir: string, grantId: string, kind: string): StoredTokenKinds {
  const db = new DatabaseSync(join(stateDir, STORE_FILE));
  try {
    db.exec("PRAGMA ignore_check_constraints = ON");
    const changed = db.prepare("UPDATE pdpp_access_tokens SET token_kind = ? WHERE grant_id = ?").run(kind, grantId).changes;
    if (Number(changed) === 0) throw new Error(`The stopped server's store holds no access token of grant ${grantId}`);
    const rows = db.prepare("SELECT token_kind FROM pdpp_access_tokens WHERE grant_id = ?").all(grantId) as { token_kind: string }[];
    return { grantId, kinds: rows.map((row) => row.token_kind) };
  } finally {
    db.close();
  }
}

/**
 * Write `kind` as the stored kind of the one access token whose digest is `tokenDigest` (a token with no grant, such as an
 * owner's, has no grant to find it by), and return the kind the file now says. Only that token's row changes.
 */
export function setStoredKindOfToken(stateDir: string, tokenDigest: string, kind: string): string {
  const db = new DatabaseSync(join(stateDir, STORE_FILE));
  try {
    db.exec("PRAGMA ignore_check_constraints = ON");
    const changed = db.prepare("UPDATE pdpp_access_tokens SET token_kind = ? WHERE token_hash = ?").run(kind, tokenDigest).changes;
    if (Number(changed) !== 1) throw new Error("The stopped server's store does not hold exactly one access token with that digest");
    const row = db.prepare("SELECT token_kind FROM pdpp_access_tokens WHERE token_hash = ?").get(tokenDigest) as
      | { token_kind: string }
      | undefined;
    if (row === undefined) throw new Error("The stored token did not read back");
    return row.token_kind;
  } finally {
    db.close();
  }
}
