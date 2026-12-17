// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A second, separately provisioned owner.
//
// A Personal Server serves exactly one owner: the owner is the wallet the server is started with
// (packages/server/src/pdpp/bootstrap.ts:263, 301-325), only that wallet can obtain an owner token
// (packages/server/src/middleware/owner-check.ts), and the server answers every owner read for that one subject. The
// product has no route that adds a second owner to a running server. A different owner is therefore a different
// throwaway Personal Server, started the way every other throwaway server in this kit is (vana-ps-clock-process.ts),
// which makes its own owner key at launch.
//
// This module holds what the kit checks about that second server before any case uses it. Each check reads a product
// answer (the RFC 7662 introspection each server gives its own owner); nothing is written and nothing is assumed from
// how the server was started.

import type { VanaClockProcess } from "./vana-ps-clock-process.ts";
import { launchVanaClockProcess } from "./vana-ps-clock-process.ts";
import { seedSpotifyRecords } from "./vana-ps-disposable.ts";
import { requireOwnerToken } from "./vana-ps-owner.ts";
type Json = Readonly<Record<string, unknown>>;

/**
 * Whether a bearer issued by the second server is, as the products themselves say, a different owner's credential:
 *  - the second server's own owner reads it active, naming the subject and (for a grant token) the grant;
 *  - this server's owner reads it as unknown (introspection `active: false`), so this server has no part in it;
 *  - the two owners are different subjects: this server's owner bearer names one subject, the second server's bearer
 *    names another.
 */
export function isOtherOwnersCredential(input: {
  /** The second server's introspection of the bearer. */
  readonly theirs: Json;
  /** This server's introspection of the same bearer. */
  readonly here: Json;
  /** The subject this server's own owner bearer names when this server introspects it. */
  readonly ownerSubjectHere: unknown;
  /** The grant the bearer was issued for, when it is a grant token. */
  readonly grantId?: string;
}): boolean {
  const { theirs, here, ownerSubjectHere, grantId } = input;
  return (
    theirs.active === true &&
    (grantId === undefined || theirs.grant_id === grantId) &&
    typeof theirs.subject_id === "string" &&
    theirs.subject_id !== "" &&
    here.active === false &&
    typeof ownerSubjectHere === "string" &&
    ownerSubjectHere !== "" &&
    ownerSubjectHere.toLowerCase() !== theirs.subject_id.toLowerCase()
  );
}

// ---------------------------------------------------------------------------------------------------------------
// The second owner's server, for the cases that present one owner's credential at another owner's server.


type Fetch = typeof fetch;

/** The stream the second server's seeding fills first (seedSpotifyRecords writes top_artists). */
export const SECOND_OWNER_STREAM = "top_artists";

/** What the second owner's server holds once it is started: its owner's bearer and the records that owner reads. */
export interface SecondOwner {
  /** The second server's origin. */
  readonly baseUrl: string;
  /** An owner bearer the second server issued to its own owner. */
  readonly token: string;
  /** The stream `recordIds` reads by default: one the second server's seeding fills. */
  readonly stream: string;
  /** The second server's own RFC 7662 introspection of a bearer, asked with its owner's bearer. */
  readonly introspect: (bearer: string) => Promise<Json>;
  /** The ids of the records the second owner reads in each stream, as that owner's own read listed them. */
  readonly recordIds: (stream: string) => Promise<readonly string[] | null>;
}

/**
 * Start (once, on first use) a second throwaway Personal Server with its own owner and the same ordinary seeding the
 * other throwaway servers get, and read back, as its own owner, that the bearer reads that server's records. A bearer
 * that does not read its own server's records is not evidence of a second owner, so it is not offered (`null`).
 * `close` stops the server; it is safe to call when nothing was started.
 */
export function vanaSecondOwnerServer(options: {
  readonly bootPath: string;
  readonly operatorToken?: string;
  readonly launch?: typeof launchVanaClockProcess;
  readonly seed?: typeof seedSpotifyRecords;
  readonly http?: Fetch;
}): { readonly open: () => Promise<SecondOwner | null>; readonly close: () => Promise<void> } {
  const { bootPath, operatorToken, launch = launchVanaClockProcess, seed = seedSpotifyRecords, http = fetch } = options;
  let started: Promise<{ readonly proc: VanaClockProcess; readonly owner: SecondOwner | null }> | undefined;
  const start = async () => {
    const proc = await launch(bootPath, undefined, operatorToken ? { operatorToken } : {});
    try {
      const instance = await seed(http, proc);
      const token = await requireOwnerToken(proc.baseUrl, proc.ownerBootstrapToken, proc.sourceId, http);
      const idsIn = async (stream: string): Promise<readonly string[] | null> => {
        const reply = await http(
          `${proc.baseUrl}/v1/streams/${encodeURIComponent(stream)}/records?limit=100&instance_id=${encodeURIComponent(instance)}`,
          { headers: { authorization: `Bearer ${token}` } }
        );
        const body = (await reply.json().catch(() => undefined)) as { data?: unknown } | undefined;
        const rows = Array.isArray(body?.data) ? (body.data as { id?: unknown }[]) : [];
        const ids = rows.flatMap((row) => (typeof row?.id === "string" ? [row.id] : []));
        return reply.status === 200 && ids.length > 0 ? ids : null;
      };
      const introspect = async (bearer: string): Promise<Json> => {
        const reply = await http(`${proc.baseUrl}/pdpp/v1/introspect`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: bearer }).toString(),
        });
        const body = (await reply.json().catch(() => undefined)) as Json | undefined;
        return reply.status === 200 && body !== undefined && typeof body === "object" ? body : {};
      };
      return { proc, owner: { baseUrl: proc.baseUrl, token, stream: SECOND_OWNER_STREAM, introspect, recordIds: idsIn } };
    } catch (error) {
      await proc.close();
      throw error;
    }
  };
  return {
    open: async () => {
      started ??= start();
      return (await started).owner;
    },
    close: async () => {
      const running = await started?.catch(() => undefined);
      await running?.proc.close();
    },
  };
}
