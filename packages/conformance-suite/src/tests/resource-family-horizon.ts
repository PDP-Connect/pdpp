// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { established, needed } from "../harness/case-stop.ts";
import { SYNC_LATE_INSERT_TITLE } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isCursorExpired } from "../harness/http.ts";
import { reason } from "../report/verdict.ts";
import {
  decodedListReply,
  defineCase,
  expiredGap,
  grantOf,
  Observation,
  object,
  resourceDecision,
  rows,
  servedHandle,
} from "./resource-family-kit.ts";

const PAGE_LIMIT = 20;
const list = (response: PdppResponse) => object(response.json);
const findRecord = (response: PdppResponse, id: string, instance: string) =>
  rows(list(response).data)
    .map(object)
    .find((row) => row.id === id && row.instance_id === instance);
const checkpoint = (response: PdppResponse) => {
  const page = list(response);
  return page.has_more === false && typeof page.next_changes_since === "string" && page.next_changes_since.length > 0
    ? page.next_changes_since
    : undefined;
};

type SyncRead = (since: string, limit: string, cursor?: string) => Promise<PdppResponse>;

/** A complete standalone resume; an expired leg or unfinished walk decides no missing-record claim. */
async function resumeFrom(read: SyncRead, since: string) {
  const replies: PdppResponse[] = [];
  const visited = new Set<string>();
  let cursor: string | undefined;
  for (let n = 0; n < PAGE_LIMIT; n += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: A response gives the continuation for the next request.
    const page = await read(since, "100", cursor);
    if (isCursorExpired(page)) {
      return { missing: expiredGap("a complete resumed sync") } as const;
    }
    if (!decodedListReply(page)) {
      return { missing: "a decoded resumed sync page" } as const;
    }
    replies.push(page);
    if (checkpoint(page)) {
      return { replies } as const;
    }
    const next = list(page).next_cursor;
    if (list(page).has_more !== true || typeof next !== "string" || next.length === 0 || visited.has(next)) {
      break;
    }
    visited.add(next);
    cursor = next;
  }
  return { missing: "a terminal page within the disposable sync walk bound" } as const;
}

const NOT_BEFORE = "8.L2255b";
const NEWLY_VISIBLE = "8.L2251a";

export const lateInsert = {
  ...defineCase("mid-session-insert-waits-for-terminal-checkpoint", [NOT_BEFORE, NEWLY_VISIBLE], async (family) => {
    const { instances, records, streams } = family.fixture.cast;
    const write = needed(
      family.controls?.write,
      reason.control(
        "resources.controls.write",
        "A control that writes the disposable fixture during a resumed session"
      )
    );
    const path = `/streams/${streams.primary}/records`;
    const seen = new Observation("A write between pages of a resumed sync session", true);
    const admitted = new Observation("The new record in a complete resumed sync", true);
    const settled = () => ({
      byRecord: {
        [NOT_BEFORE]: seen.outcome(),
        [NEWLY_VISIBLE]: admitted.sampledOutcome(
          "8.L2255b/mid-session-insert-waits-for-terminal-checkpoint",
          "An initially absent synthetic record appears under the same grant after a committed write and a completed resumed sync."
        ),
      },
    });
    const grant = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const { token } = grant;
    // The session carries the grant's handle for the instance (Core 2183), which a pairwise server names apart.
    const handle = servedHandle(grant, instances.first);
    const read = (since: string, limit: string, pageCursor?: string) =>
      seen.get(family, path, { token, query: { changes_since: since, limit, cursor: pageCursor } });
    const initial = await read("beginning", "100");
    const prior = established(
      decodedListReply(initial) && checkpoint(initial),
      reason.fixture("decoded-terminal-checkpoint-initial-sync", "A decoded terminal checkpoint from the initial sync")
    );
    if (findRecord(initial, records.added, handle)) {
      return seen.unobservable(
        reason.fixture("initially-absent-insertion-witness-record", "An initially absent insertion-witness record")
      );
    }
    const patch = (id: string, title: string) =>
      write({ kind: "patch", stream: streams.primary, instanceId: instances.first, id, data: { title } });
    await patch(records.shared, "first horizon witness");
    await patch(records.blobbed, "second horizon witness");
    const first = await read(prior, "1");
    const firstPage = list(first);
    let cursor = established(
      decodedListReply(first) &&
        firstPage.has_more === true &&
        typeof firstPage.next_cursor === "string" &&
        firstPage.next_cursor,
      reason.fixture(
        "decoded-non-terminal-first-page",
        "A decoded non-terminal first page of the resumed synchronization"
      )
    );
    await write({
      kind: "upsert",
      stream: streams.primary,
      instanceId: instances.first,
      id: records.added,
      data: { id: records.added, title: SYNC_LATE_INSERT_TITLE, created_at: "2026-04-01T00:00:00Z" },
    });
    async function observeArrival(from: string, fromFrozenH0: boolean) {
      const result = await resumeFrom(read, from);
      if ("missing" in result) {
        admitted.unresolved(result.missing);
        if (!fromFrozenH0) {
          seen.unresolved(result.missing);
        }
        return;
      }
      const matches = result.replies.flatMap((page) =>
        rows(list(page).data)
          .map(object)
          .filter(({ id, instance_id }) => id === records.added && instance_id === handle)
      );
      const [inserted] = matches;
      const exactlyOnce =
        matches.length === 1 &&
        inserted?.object === "record" &&
        inserted.deleted !== true &&
        inserted.stream === streams.primary &&
        object(inserted.data).title === SYNC_LATE_INSERT_TITLE;
      admitted.adopt(seen, initial);
      for (const page of result.replies) {
        admitted.adopt(seen, page);
      }
      admitted.expect(
        exactlyOnce,
        "A complete resumed session returned the exact newly visible record once.",
        "A complete resumed session omitted, changed, or duplicated the newly visible record.",
        [initial, ...result.replies]
      );
      // A separate resume from h0 never proves that the expired prior session's terminal token works.
      if (!fromFrozenH0) {
        seen.expect(
          exactlyOnce,
          "The next session surfaced the inserted fixture record.",
          "The next session did not surface the inserted fixture record exactly once.",
          result.replies
        );
      }
    }
    try {
      const continued = new Set<string>();
      for (let n = 0; n < PAGE_LIMIT && !continued.has(cursor); n += 1) {
        continued.add(cursor);
        // biome-ignore lint/performance/noAwaitInLoops: Every page's cursor selects the next exchange.
        const page = await read(prior, "1", cursor);
        if (isCursorExpired(page)) {
          seen.unresolved(expiredGap("an old-session continuation and its terminal checkpoint"));
          await observeArrival(prior, true);
          return settled();
        }
        const decide = (reply: PdppResponse, matches: () => boolean, success: string, failure: string) =>
          seen.expectDecision(
            resourceDecision(reply, matches, "a decoded sync response", decodedListReply(reply)),
            success,
            failure
          );
        decide(
          page,
          () => decodedListReply(page) && findRecord(page, records.added, handle) === undefined,
          "A continuation page omitted the post-horizon insert.",
          "A continuation returned the post-horizon insert or refused the valid continuation."
        );
        if (seen.failed) {
          admitted.unresolved(
            "A completed old session or an expired continuation to distinguish the independent resume"
          );
          return settled();
        }
        const terminal = checkpoint(page);
        if (terminal !== undefined) {
          await observeArrival(terminal, false);
          return settled();
        }
        const next = list(page).next_cursor;
        if (list(page).has_more !== true || typeof next !== "string" || next.length === 0) {
          break;
        }
        cursor = next;
      }
    } catch (error) {
      if (seen.failed) {
        admitted.unresolved("A completed follow-up resume after the observed old-session failure");
        return settled();
      }
      throw error;
    }
    seen.unresolved("A terminal checkpoint reached within the disposable fixture page bound");
    admitted.unresolved("A usable terminal checkpoint or a decoded cursor expiry");
    return settled();
  }),
  verdict: "per-record",
} as const;
