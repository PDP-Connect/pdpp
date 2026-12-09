// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { SYNC_LATE_INSERT_TITLE } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isCursorExpired } from "../harness/http.ts";
import { cannotDecideFromWire } from "../harness/verdict-policy.ts";
import {
  decodedListReply,
  defineCase,
  grantOf,
  input,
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

function observedResume(reply: PdppResponse): void {
  input(
    !(isCursorExpired(reply) || cannotDecideFromWire(reply.status)),
    `A resumed sync page after HTTP ${reply.status} did not decide the sync horizon`
  );
}

function decideHorizonReply(
  seen: Observation,
  reply: PdppResponse,
  matches: () => boolean,
  success: string,
  failure: string
) {
  seen.expectDecision(
    resourceDecision(reply, matches, "a decoded sync response", decodedListReply(reply)),
    success,
    failure
  );
}

export const lateInsert = defineCase(
  "mid-session-insert-waits-for-terminal-checkpoint",
  ["8.L2255b"],
  async (family) => {
    const { instances, records, streams } = family.fixture.cast;
    const write = input(
      family.controls?.write,
      "A control that writes the disposable fixture during a resumed session"
    );
    const path = `/streams/${streams.primary}/records`;
    const seen = new Observation("A write between pages of a resumed sync session", true);
    const grant = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const { token } = grant;
    // The session carries the grant's handle for the instance (Core 2183), which a pairwise server names apart.
    const handle = servedHandle(grant, instances.first);
    const read = (since: string, limit: string, pageCursor?: string) =>
      seen.get(family, path, { token, query: { changes_since: since, limit, cursor: pageCursor } });
    const initial = await read("beginning", "100");
    const prior = input(
      decodedListReply(initial) && checkpoint(initial),
      "A decoded terminal checkpoint from the initial sync"
    );
    if (findRecord(initial, records.added, handle)) {
      return seen.unobservable("An initially absent insertion-witness record");
    }
    const patch = (id: string, title: string) =>
      write({ kind: "patch", stream: streams.primary, instanceId: instances.first, id, data: { title } });
    await patch(records.shared, "first horizon witness");
    await patch(records.blobbed, "second horizon witness");
    const first = await read(prior, "1");
    const firstPage = list(first);
    let cursor = input(
      decodedListReply(first) &&
        firstPage.has_more === true &&
        typeof firstPage.next_cursor === "string" &&
        firstPage.next_cursor,
      "A decoded non-terminal first page of the resumed synchronization"
    );
    await write({
      kind: "upsert",
      stream: streams.primary,
      instanceId: instances.first,
      id: records.added,
      data: { id: records.added, title: SYNC_LATE_INSERT_TITLE, created_at: "2026-04-01T00:00:00Z" },
    });
    try {
      const continued = new Set<string>();
      for (let n = 0; n < PAGE_LIMIT && !continued.has(cursor); n += 1) {
        continued.add(cursor);
        // biome-ignore lint/performance/noAwaitInLoops: Every page's cursor selects the next exchange.
        const page = await read(prior, "1", cursor);
        observedResume(page);
        decideHorizonReply(
          seen,
          page,
          () => decodedListReply(page) && findRecord(page, records.added, handle) === undefined,
          "A continuation page omitted the post-horizon insert.",
          "A continuation returned the post-horizon insert or refused the valid continuation."
        );
        if (seen.failed) {
          return seen.outcome();
        }
        const terminal = checkpoint(page);
        if (terminal !== undefined) {
          const subsequent = await read(terminal, "100");
          observedResume(subsequent);
          if (decodedListReply(subsequent) && list(subsequent).has_more === true) {
            return seen.unobservable("A terminal next session with the one inserted fixture record");
          }
          decideHorizonReply(
            seen,
            subsequent,
            () => {
              const inserted = findRecord(subsequent, records.added, handle);
              return (
                decodedListReply(subsequent) &&
                inserted?.object === "record" &&
                object(inserted.data).title === SYNC_LATE_INSERT_TITLE
              );
            },
            "The next session surfaced the inserted fixture record.",
            "The next session did not surface the inserted fixture record."
          );
          return seen.outcome();
        }
        const next = list(page).next_cursor;
        if (list(page).has_more !== true || typeof next !== "string" || next.length === 0) {
          break;
        }
        cursor = next;
      }
    } catch (error) {
      if (seen.failed) {
        return seen.outcome();
      }
      throw error;
    }
    return seen.unobservable("A terminal checkpoint reached within the disposable fixture page bound");
  }
);
