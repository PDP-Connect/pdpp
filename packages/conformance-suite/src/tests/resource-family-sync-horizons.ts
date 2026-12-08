// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { MissingFamilyInput } from "../harness/runner.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  errorOf,
  grantOf,
  input,
  Observation,
  object,
  resourceDecision,
  servedHandle,
} from "./resource-family-kit.ts";

// RS-21b's deletion clause (Core 2600, "does not serve a record deleted after the session's first page") is observed
// here, where a record is deleted after page one; its order and expansion clauses are observed by the session-order case.
export const HORIZON_RECORDS = [
  "8.L2255a",
  "8.L2255d",
  "8.L2255e",
  "8.L2255f",
  "8.L2249a",
  "8.L2245e",
  "RS-21b",
] as const;

const PRE_PAGE = "Sync horizon before page one";
const POST_PAGE = "Sync horizon after page one";
const WITHHELD = "Sync horizon unchanged reinsertion";
const NEW_ROW = "Sync horizon newly written record";
const STABLE = "Sync horizon ordinary edit control";
const PEER_ROW = "Sync horizon second instance";

const recordTitle = (entry: unknown) => object(object(entry).data).title;

function leadingCursor(reply: PdppResponse, hasLeadingRecord: boolean) {
  const { next_cursor, has_more } = object(reply.json);
  return decodedListReply(reply) && has_more === true && typeof next_cursor === "string" && hasLeadingRecord
    ? next_cursor
    : undefined;
}

const isClientTombstone = (entry: Record<string, unknown> | undefined) =>
  entry?.deleted === true &&
  Object.keys(entry).sort(compareCodePoints).join(",") === "deleted,id,instance_id,object,stream";

function matchesSyncOrder(
  rows: readonly Record<string, unknown>[],
  expected: readonly { readonly instance_id: string; readonly id: string }[]
): boolean {
  return (
    rows.length === expected.length &&
    expected.every(({ id, instance_id }, index) => {
      const row = rows[index];
      return row?.id === id && row.instance_id === instance_id;
    })
  );
}

type HorizonExpectation = (
  id: (typeof HORIZON_RECORDS)[number],
  reply: PdppResponse,
  holds: boolean,
  message: string,
  preceding?: readonly PdppResponse[]
) => void;

type ReadSync = (since: string, limit: string, cursor?: string) => Promise<PdppResponse>;

async function readFollowingSession(get: ReadSync, since: string) {
  const earlierPages: PdppResponse[] = [];
  const seen = new Set<string>();
  let terminal = await get(since, "100");
  while (decodedListReply(terminal) && object(terminal.json).has_more === true) {
    const next = object(terminal.json).next_cursor;
    if (typeof next !== "string" || seen.size >= 10 || seen.has(next)) {
      return;
    }
    seen.add(next);
    earlierPages.push(terminal);
    // biome-ignore lint/performance/noAwaitInLoops: each cursor selects the next exchange.
    terminal = await get(since, "100", next);
  }
  return decodedListReply(terminal) && object(terminal.json).has_more === false
    ? { terminal, earlierPages }
    : undefined;
}

interface LateWrite {
  readonly id: string;
  /** The instance handle the client's rows carry for the write. */
  readonly instanceId: string;
  readonly title: string;
}

const matchesWrite = (entry: Record<string, unknown>, write: LateWrite) =>
  entry.instance_id === write.instanceId && entry.id === write.id;

interface FollowingKeys {
  readonly added: string;
  readonly deleted: string;
  readonly first: string;
  readonly lateWrites: readonly LateWrite[];
  readonly ordinary: string;
  readonly peerKeys: readonly string[];
  readonly reinserted: string;
  readonly second: string;
}

function judgeFollowingSession(
  next: { readonly terminal: PdppResponse; readonly earlierPages: readonly PdppResponse[] },
  { first, second, added, ordinary, deleted, reinserted, peerKeys, lateWrites }: FollowingKeys,
  expect: HorizonExpectation
) {
  const { terminal: following, earlierPages } = next;
  const nextRows = [...earlierPages, following].flatMap(dataOf);
  const nextRow = (id: string) => nextRows.find((entry) => entry.instance_id === first && entry.id === id);
  expect(
    "8.L2255a",
    following,
    lateWrites.every((write) => recordTitle(nextRows.find((entry) => matchesWrite(entry, write))) === write.title),
    "The next session omitted or changed a post-page-one write.",
    earlierPages
  );
  expect(
    "8.L2255d",
    following,
    recordTitle(nextRow(reinserted)) === WITHHELD,
    "The next session omitted the unchanged reinserted record.",
    earlierPages
  );
  const returnedTombstone = isClientTombstone(nextRow(deleted));
  expect(
    "8.L2255e",
    following,
    returnedTombstone && recordTitle(nextRow(reinserted)) === WITHHELD,
    "The next session did not distinguish deletion from reinsertion.",
    earlierPages
  );
  expect(
    "8.L2255f",
    following,
    recordTitle(nextRow(ordinary)) === POST_PAGE,
    "The next session did not apply the ordinary edit.",
    earlierPages
  );
  const live = nextRows.filter((entry) => entry.deleted !== true);
  expect(
    "8.L2249a",
    following,
    returnedTombstone &&
      live.length > 0 &&
      live.every(
        (entry) =>
          typeof recordTitle(entry) === "string" &&
          Object.keys(object(entry.data)).every((key) => key === "id" || key === "title")
      ),
    "The resumed session exceeded the grant projection or did not return its deletion as a client tombstone.",
    earlierPages
  );
  if (peerKeys.length > 0) {
    const expected = [
      ...[ordinary, deleted, reinserted, added].map((id) => ({ instance_id: first, id })),
      ...peerKeys.map((id) => ({ instance_id: second, id })),
    ].sort((a, b) => compareCodePoints(b.instance_id, a.instance_id) || compareCodePoints(b.id, a.id));
    expect(
      "8.L2245e",
      following,
      matchesSyncOrder(nextRows, expected),
      "The next session did not order records and tombstones by instance, then canonical key.",
      earlierPages
    );
  }
}

/** The case's own per-record observation; a missing one is a suite defect, not a target gap. */
function ownObservation(observations: Readonly<Record<string, Observation>>, id: string): Observation {
  const observation = observations[id];
  if (observation === undefined) {
    throw new MissingFamilyInput(`The case's own sync-horizon observation for ${id}`, { owner: "suite" });
  }
  return observation;
}

/**
 * What an undecodable continuation page leaves unobserved. Core 321 and 2599 let a server expire change history and
 * fail the session with 410 cursor_expired, with no minimum retention period. That answer is allowed, but it serves
 * no later page, so the horizon is unobserved, not failed.
 */
function continuationGap(continuation: PdppResponse): string {
  return continuation.status === 410 && errorOf(continuation).code === "cursor_expired"
    ? "a continuation page of the session; the server expired it with 410 cursor_expired, which Core allows (lines 321, 2599), so no later page was served"
    : "a decoded continuation page";
}

async function judgeHorizon(family: ResourcesFamily) {
  const { records, instances, streams } = family.fixture.cast;
  const path = `/streams/${streams.primary}/records`;
  const secondStored = (family.fixture.storedInstances ?? [instances.second]).includes(instances.second);
  const instanceIds = secondStored ? [instances.first, instances.second] : [instances.first];
  const write = input(family.controls?.write, "Write control for the synthetic sync fixture");
  const grant = await grantOf(family, [{ name: streams.primary, fields: ["id", "title"], instanceIds }]);
  const { token } = grant;
  // Writes name the owner's instances; the client's rows carry the handles its grant is served (Core 2183).
  const served = { first: servedHandle(grant, instances.first), second: servedHandle(grant, instances.second) };
  const witness = new Observation("Client exchanges under one authorized sync context", true);
  const observations = Object.fromEntries(
    HORIZON_RECORDS.map((id) => [id, new Observation("Paginated incremental sync", true)])
  );
  function result(incomplete?: string) {
    return {
      byRecord: Object.fromEntries(
        HORIZON_RECORDS.map((id) => {
          const observation = ownObservation(observations, id);
          if (incomplete) {
            observation.unresolved(incomplete);
          } else if (id === "8.L2245e" && !secondStored) {
            observation.unresolved("A second authorized instance with interleaved keys");
          }
          return [id, observation.outcome()];
        })
      ),
    };
  }
  function expect(
    id: (typeof HORIZON_RECORDS)[number],
    reply: PdppResponse,
    holds: boolean,
    message: string,
    preceding: readonly PdppResponse[] = []
  ) {
    const observation = ownObservation(observations, id);
    for (const page of preceding) {
      observation.adopt(witness, page);
      observation.expect(true, "A preceding sync page was captured.", "", [page]);
    }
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
  const upsert = (id: string, title: string, instanceId = instances.first) =>
    write({ kind: "upsert", stream: streams.primary, instanceId, id, data: { id, title } });
  const row = (reply: PdppResponse, id: string) =>
    dataOf(reply).find((entry) => entry.instance_id === served.first && entry.id === id);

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
  if (row(initial, records.added)) {
    return result("an initially absent record for the post-page-one insert");
  }
  await patch(ordinary, PRE_PAGE);
  await patch(deleted, PRE_PAGE);
  await upsert(reinserted, WITHHELD);
  await patch(leading, STABLE);

  const first = await get(h0, "1");
  let cursor: unknown = leadingCursor(first, !!row(first, leading));
  if (cursor === undefined) {
    return result("the first paginated resumed exchange with the expected leading record");
  }
  await upsert(records.added, NEW_ROW);
  await patch(ordinary, POST_PAGE);
  await remove(deleted);
  await remove(reinserted);
  await upsert(reinserted, WITHHELD);
  // Reuse two keys across instances so a global key sort necessarily interleaves them.
  const peerKeys = secondStored ? [ordinary, records.added] : [];
  for (const id of peerKeys) {
    // biome-ignore lint/performance/noAwaitInLoops: fixture writes advance the same store's revisions.
    await upsert(id, PEER_ROW, instances.second);
  }

  const lateWrites = [
    { id: records.added, instanceId: served.first, title: NEW_ROW },
    ...peerKeys.map((id) => ({ id, instanceId: served.second, title: PEER_ROW })),
  ];
  let terminal: PdppResponse | undefined;
  const seenCursors = new Set<string>();
  let witnessedOrdinary = false;
  while (typeof cursor === "string" && seenCursors.size < 10 && !seenCursors.has(cursor)) {
    seenCursors.add(cursor);
    // biome-ignore lint/performance/noAwaitInLoops: the cursor from each exchange selects the next page.
    const continuation = await get(h0, "1", cursor);
    if (!decodedListReply(continuation)) {
      return result(continuationGap(continuation));
    }
    expect(
      "8.L2255a",
      continuation,
      !dataOf(continuation).some((entry) => lateWrites.some((expected) => matchesWrite(entry, expected))),
      "A continuation returned a post-page-one write before the next session."
    );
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
    expect(
      "RS-21b",
      continuation,
      !row(continuation, deleted),
      "A record deleted after the session's first page was served on a later page."
    );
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
  const next = await readFollowingSession(get, h1);
  if (!next) {
    return result("a decoded terminal page of the next session");
  }
  judgeFollowingSession(
    next,
    {
      ...served,
      added: records.added,
      ordinary,
      deleted,
      reinserted,
      peerKeys,
      lateWrites,
    },
    expect
  );
  return result();
}

export const horizonCase: FamilyCase<"resources"> = {
  ...defineCase("resumed-sync-freezes-writes-and-tracks-deletions", HORIZON_RECORDS, judgeHorizon),
  verdict: "per-record",
};
