// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Operator control: damage the stored authorization state of the disposable server while it is stopped, start it, and
// say whether it took the state. Any operator of any product can do this to a store they hold, so it is an ordinary kit
// member. Nothing here touches product code and nothing runs inside the product process.
//
// The fault is made from outside, in the authorization database file (pdpp-auth.db) the stopped server left:
//   - an unsupported version: the store's version row names a version no build supports;
//   - a malformed shape: the store's version row holds text where a version number belongs.
// The server is then started on the file. Whether it took the state is read from what the server itself does: it comes
// up and answers, or it ends before it is ready and its own operator log gives the reason. Only a start that ended with
// the product's own diagnostic about the persisted state is reported as a refusal; a start that ended for any other
// reason throws, so a crash that has nothing to do with the state is never credited as a refusal.
//
// The recovery is the operator's answer to a store that cannot be used and has no migration: replace it with an empty
// one. The server's database, its sidecars, its history anchor and its pending-action journal all go together
// (every file named `pdpp-auth.db*`), so the new store has no grants and holds no older history for an anchor to
// disagree with. Every grant of the earlier store is gone with it, so fresh consent is required.
//
// The state the suite asks for is only classified here, never reproduced: the suite's synthetic envelope (a version
// string and a grants list) has no copy in this store. Ordinary state is created through ordinary product routes first;
// nothing here makes state a route could make.

import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PersistedStateRefusal } from "@pdpp/conformance-suite";
import type { OperatorLog } from "./vana-ps-operator-log.ts";
import { editStoredGrant, withoutClient } from "./vana-ps-stored-grant.ts";

const STORE_FILE = "pdpp-auth.db";

/** What the product's own start-up says when it cannot validate the persisted state (auth-state.ts). */
const PRODUCT_DIAGNOSTIC = /Persisted PDPP authorization state is version [^\n]*cannot validate[^\n]*/u;

interface BadStoreProcess {
  restartMayRefuse(
    whileStopped: (stateDir: string) => Promise<void>
  ): Promise<{ readonly started: boolean; readonly window: { readonly from: number; readonly to: number } }>;
  readonly operatorLog: Pick<OperatorLog, "between">;
  /** Where the server answers; the authorization server's metadata is asked for here. */
  readonly baseUrl: string;
}

/** Whether the server publishes its authorization server metadata, which it does only when it took its authorization state. */
async function servesAuthorizationServer(baseUrl: string): Promise<boolean> {
  const answer = await fetch(`${baseUrl}/.well-known/oauth-authorization-server/pdpp/v1`);
  await answer.arrayBuffer();
  return answer.status === 200;
}

/** The kind of state the suite asks the target to load. */
type Requested = "clean" | "unsupported-version" | "malformed-shape";

function classify(state: unknown): Requested {
  if (typeof state !== "object" || state === null) return "malformed-shape";
  const { version, grants } = state as { version?: unknown; grants?: unknown };
  if (version !== "0.1") return "unsupported-version";
  if (!Array.isArray(grants)) return "malformed-shape";
  // A supported version with no grants is the clean replacement; any grant list under it is not a state this control
  // can produce from outside, so it is refused as unclassifiable rather than loaded.
  if (grants.length > 0) throw new Error("The control loads an empty store or a damaged one; it cannot write grants");
  return "clean";
}

function damage(stateDir: string, requested: "unsupported-version" | "malformed-shape"): void {
  const db = new DatabaseSync(join(stateDir, STORE_FILE));
  try {
    const rows = db.prepare("SELECT version FROM pdpp_state_meta WHERE id = 1").all();
    if (rows.length !== 1) throw new Error("The stopped server's store has no version row to damage");
    db.prepare("UPDATE pdpp_state_meta SET version = ? WHERE id = 1").run(requested === "unsupported-version" ? 999 : "malformed");
  } finally {
    db.close();
  }
}

async function replaceWithEmptyStore(stateDir: string): Promise<void> {
  for (const name of await readdir(stateDir)) {
    if (name === STORE_FILE || name.startsWith(`${STORE_FILE}-`) || name.startsWith(`${STORE_FILE}.`)) {
      await rm(join(stateDir, name), { force: true });
    }
  }
}

/**
 * `loadAuthorizationState` for one disposable server. A damaged request returns a refusal (with the product's own
 * diagnostic) when the server ends before it is ready, and `true` when the server came up on the damaged store. A clean
 * request replaces the store with an empty one and returns whether the server came up.
 */
export function badStoreLoader(
  process: BadStoreProcess
): (state: unknown) => Promise<boolean | PersistedStateRefusal> {
  return async (state) => {
    const requested = classify(state);
    if (requested === "clean") {
      return (await process.restartMayRefuse(replaceWithEmptyStore)).started;
    }
    return settle(process, await process.restartMayRefuse(async (stateDir) => damage(stateDir, requested)));
  };
}

/**
 * `loadStateMissingBindingFact` for one disposable server: the stopped server's stored copy of one grant loses the member
 * that binds it to its client, with the integrity value rewritten to match (an intact record of an older writer, not
 * corruption), and the server is started on it. The deployment's configuration is not touched, so it still names the client.
 * The grant was issued through the product's ordinary routes first.
 */
export function missingBindingLoader(process: BadStoreProcess): (grantId: string) => Promise<boolean | PersistedStateRefusal> {
  return async (grantId) =>
    settle(
      process,
      await process.restartMayRefuse(async (stateDir) => {
        editStoredGrant(stateDir, grantId, withoutClient, "sealed");
      })
    );
}

/** What a start on damaged state came to: a refusal with the product's own diagnostic, or the state accepted. */
async function settle(
  process: BadStoreProcess,
  { started, window }: { readonly started: boolean; readonly window: { readonly from: number; readonly to: number } }
): Promise<boolean | PersistedStateRefusal> {
  const log = process.operatorLog.between(window.from, window.to + 1000);
  const diagnostic = PRODUCT_DIAGNOSTIC.exec(log)?.[0];
  if (started) {
    // The product can refuse the state and keep its process running with the authorization server left out. That is a
    // refusal to serve, read from the product's own diagnostic and from the authorization server not answering.
    return diagnostic !== undefined && !(await servesAuthorizationServer(process.baseUrl)) ? { refusedToServe: true, diagnostic } : true;
  }
  if (!diagnostic) {
    throw new Error("The server ended before it was ready, but its operator log gave no diagnostic about the persisted state");
  }
  return { refusedToServe: true, diagnostic };
}
