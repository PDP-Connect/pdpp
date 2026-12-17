// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Operator control for the AS-21 upgrade case: two live refresh families, one of which has lost the stored link between its
// access token and the family (the state an older writer that stored no link would have left), and a restart onto the current
// reader. Core's rule (Version layering, AS item 21: no migration applies, so fresh consent is required) starts from stored
// state of another writer, so that state is the premise and is made in the stopped server's database file from outside the
// product, never by a route. Both families are issued through the ordinary routes first. The server keeps no record of which
// writer wrote a row and the kit does not forge one: the two version names say what each side is (the stored rows without the
// link, and the reader that finds them), and the families are read back from the file.

import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { LifecycleFixture } from "@pdpp/conformance-suite";
import type { VanaClockProcess } from "./vana-ps-clock-process.ts";

type Issue = LifecycleFixture["issue"];
type Grant = NonNullable<Awaited<ReturnType<Issue>>>;

const STORE_FILE = "pdpp-auth.db";

/** Whether the grant's client token rows name a refresh family: the stored link between the bearer and its family. */
function linkOf(db: DatabaseSync, grantId: string): boolean {
  const rows = db.prepare("SELECT family_id FROM pdpp_access_tokens WHERE grant_id = ? AND token_kind = 'client'").all(grantId) as { family_id: string | null }[];
  return rows.length > 0 && rows.every(({ family_id }) => typeof family_id === "string" && family_id.length > 0);
}

export function upgradeFamiliesMembers(
  process: Pick<VanaClockProcess, "restart">,
  issue: Issue
): Pick<LifecycleFixture, "issueLegacyFamily" | "upgradeFamilies"> {
  const issued = new Map<string, "linked" | "unlinked">();
  return {
    issueLegacyFamily: async (linkage) => {
      const grant: Grant | null = await issue({ accessMode: "continuous", refresh: true });
      if (grant) issued.set(grant.grantId, linkage);
      return grant;
    },
    upgradeFamilies: async () => {
      if (issued.size === 0) return null;
      const families: { grantId: string; persistedBearerLink: boolean }[] = [];
      let version: number | undefined;
      await process.restart(async (stateDir) => {
        const db = new DatabaseSync(join(stateDir, STORE_FILE));
        try {
          for (const [grantId, linkage] of issued) {
            if (linkage === "unlinked") db.prepare("UPDATE pdpp_access_tokens SET family_id = NULL WHERE grant_id = ? AND token_kind = 'client'").run(grantId);
          }
          version = (db.prepare("SELECT version FROM pdpp_state_meta WHERE id = 1").get() as { version: number } | undefined)?.version;
          for (const grantId of issued.keys()) families.push({ grantId, persistedBearerLink: linkOf(db, grantId) });
        } finally {
          db.close();
        }
      });
      if (version === undefined) return null;
      return {
        writerVersion: `stored rows with no bearer-to-family link (store version ${version})`,
        readerVersion: `current reader (store version ${version})`,
        families,
      };
    },
  };
}
