// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import type { FamilyCase } from "../harness/runner.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  grantOf,
  input,
  Observation,
  object,
  resourceDecision,
} from "./resource-family-kit.ts";

export const HORIZON_RECORDS = ["8.L2255a", "8.L2255d", "8.L2255e", "8.L2255f", "8.L2249a", "8.L2245e"] as const;

const PRE_PAGE = "Sync horizon before page one";
const POST_PAGE = "Sync horizon after page one";
const WITHHELD = "Sync horizon unchanged reinsertion";
const NEW_ROW = "Sync horizon newly written record";
const STABLE = "Sync horizon ordinary edit control";

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: The staged sync and its two checkpoints bound separate verdicts.
async function judgeHorizon(family: ResourcesFamily) {
  const { records, instances, streams } = family.fixture.cast;
  const path = `/streams/${streams.primary}/records`;
  const write = input(family.controls?.write, "Write control for the synthetic sync fixture");
  const { token } = await grantOf(family, [
    { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const witness = new Observation("Client exchanges under one authorized sync context", true);
  const observations = Object.fromEntries(
    HORIZON_RECORDS.map((id) => [id, new Observation("Paginated incremental sync", true)])
  );
  function result(incomplete?: string) {
    return {
      byRecord: Object.fromEntries(
        HORIZON_RECORDS.map((id) => {
          const observation = input(observations[id], "The record's sync-horizon observation");
          if (incomplete) {
            observation.unresolved(incomplete);
          }
          return [id, observation.outcome()];
        })
      ),
    };
  }
  function expect(id: (typeof HORIZON_RECORDS)[number], reply: PdppResponse, holds: boolean, message: string) {
    const observation = input(observations[id], "The record's sync-horizon observation");
    observation.adopt(witness, reply);
    observation.expectDecision(
      resourceDecision(reply, () => holds, "decoded sync list", decodedListReply(reply)),
      "The captured sync list matched the staged fixture.",
      message
    );
  }
  const get = (changes_since: string, limit: string, pageCursor?: string) =>
    witness.get(family, path, { token, query: { changes_since, cursor: pageCursor, limit, order: "desc" } });
  const patch = (id: string, title: string) =>
    write({ kind: "patch", stream: streams.primary, instanceId: instances.first, id, data: { title } });
  const remove = (id: string) => write({ kind: "remove", stream: streams.primary, instanceId: instances.first, id });
  const upsert = (id: string, title: string) =>
    write({ kind: "upsert", stream: streams.primary, instanceId: instances.first, id, data: { id, title } });
  const row = (reply: PdppResponse, id: string) =>
    dataOf(reply).find((entry) => entry.instance_id === instances.first && entry.id === id);
  const recordTitle = (entry: unknown) => object(object(entry).data).title;

  const initial = await get("beginning", "100");
  const h0 = object(initial.json).next_changes_since;
  if (!(decodedListReply(initial) && typeof h0 === "string")) {
    return result("a terminal initial session with its resume token");
  }
  // Stage four known changes. The highest key is the first page; three lower keys then witness different races.
  const [ordinary, deleted, reinserted, leading] = [
    records.shared,
    records.blobbed,
    records.deletable,
    records.nullTime,
  ].sort(compareCodePoints) as [string, string, string, string];
  if (![ordinary, deleted, reinserted, leading].every((id) => row(initial, id))) {
    return result("the four seeded client-visible records at the earlier horizon");
  }
  await patch(ordinary, PRE_PAGE);
  await patch(deleted, PRE_PAGE);
  await upsert(reinserted, WITHHELD);
  await patch(leading, STABLE);

  const first = await get(h0, "1");
  let cursor = object(first.json).next_cursor;
  if (
    !(
      decodedListReply(first) &&
      object(first.json).has_more === true &&
      typeof cursor === "string" &&
      row(first, leading)
    )
  ) {
    return result("the first paginated resumed exchange with the expected leading record");
  }
  await upsert(records.added, NEW_ROW);
  await patch(ordinary, POST_PAGE);
  await remove(deleted);
  await remove(reinserted);
  await upsert(reinserted, WITHHELD);

  let terminal: PdppResponse | undefined;
  const seenCursors = new Set<string>();
  let witnessedOrdinary = false;
  while (typeof cursor === "string" && seenCursors.size < 10 && !seenCursors.has(cursor)) {
    seenCursors.add(cursor);
    // biome-ignore lint/performance/noAwaitInLoops: the cursor from each exchange selects the next page.
    const continuation = await get(h0, "1", cursor);
    if (!decodedListReply(continuation)) {
      return result("a decoded continuation page");
    }
    const old = row(continuation, ordinary);
    if (old) {
      witnessedOrdinary = true;
      expect(
        "8.L2255a",
        continuation,
        recordTitle(old) === PRE_PAGE,
        "A later page replaced a pinned record with its newer version."
      );
      expect(
        "8.L2255f",
        continuation,
        recordTitle(old) === PRE_PAGE,
        "A write replaced the frozen projection during its own session."
      );
    }
    expect(
      "8.L2255d",
      continuation,
      !row(continuation, reinserted),
      "A deleted-and-reinserted record appeared in the old session."
    );
    expect("8.L2255e", continuation, !row(continuation, deleted), "A deleted record appeared in the old session.");
    if (object(continuation.json).has_more === false) {
      terminal = continuation;
      break;
    }
    cursor = object(continuation.json).next_cursor;
  }
  if (!terminal) {
    return result("the terminal page of the same resumed session");
  }
  expect("8.L2255a", terminal, witnessedOrdinary, "The frozen ordinary record vanished before the terminal page.");
  expect("8.L2255f", terminal, witnessedOrdinary, "The ordinary record vanished from its original session.");
  const h1 = object(terminal.json).next_changes_since;
  if (typeof h1 !== "string") {
    return result("a token at the terminal resumed page");
  }
  const following = await get(h1, "100");
  if (!decodedListReply(following)) {
    return result("the decoded next session");
  }
  expect(
    "8.L2255d",
    following,
    recordTitle(row(following, reinserted)) === WITHHELD,
    "The next session omitted the unchanged reinserted record."
  );
  const tombstone = row(following, deleted);
  const isClientTombstone =
    !!tombstone &&
    tombstone.deleted === true &&
    Object.keys(tombstone).sort(compareCodePoints).join(",") === "deleted,id,instance_id,object,stream";
  expect(
    "8.L2255e",
    following,
    isClientTombstone && recordTitle(row(following, reinserted)) === WITHHELD,
    "The next session did not distinguish deletion from reinsertion."
  );
  expect(
    "8.L2255f",
    following,
    recordTitle(row(following, ordinary)) === POST_PAGE,
    "The next session did not apply the ordinary edit."
  );
  const live = dataOf(following).filter((entry) => entry.deleted !== true);
  expect(
    "8.L2249a",
    following,
    isClientTombstone &&
      live.length > 0 &&
      live.every(
        (entry) =>
          typeof recordTitle(entry) === "string" &&
          Object.keys(object(entry.data)).every((key) => key === "id" || key === "title")
      ),
    "The resumed session exceeded the grant projection or did not return its deletion as a client tombstone."
  );
  const keys = dataOf(following).map(({ id }) => id);
  const expected = [ordinary, deleted, reinserted, records.added].sort((a, b) => compareCodePoints(b, a));
  expect(
    "8.L2245e",
    following,
    keys.length === expected.length &&
      keys.every((id, i) => id === expected[i] && dataOf(following)[i]?.instance_id === instances.first),
    "The next session did not put the mixed record and tombstone stream in canonical key order."
  );
  return result();
}

export const horizonCase: FamilyCase<"resources"> = {
  ...defineCase("resumed-sync-freezes-writes-and-tracks-deletions", HORIZON_RECORDS, judgeHorizon),
  verdict: "per-record",
};
