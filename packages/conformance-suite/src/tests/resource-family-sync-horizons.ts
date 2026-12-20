// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { needed, stop } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isCursorExpired } from "../harness/http.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  expiredGap,
  type GrantFor,
  grantsOf,
  Observation,
  object,
  observeLeg,
  resourceDecision,
  servedHandle,
} from "./resource-family-kit.ts";

// 8.12-17 (Core 2255, "MUST NOT serve a record on a later page if the record was deleted after page 1") and RS-21b's
// deletion clause (Core 2600) are observed here, where a record is deleted after page one; RS-21b's order and expansion
// clauses are observed by the session-order case. The sessions here send no `order`: Core 2220 makes `desc` the default,
// so a product that refuses an explicit `order` on `changes_since` still gets these records decided. What a server does
// with an explicit `order` is judged once, in RS-21b. 8.L2255e is the next session's tombstone (Core 2255, fourth sentence).
export const HORIZON_RECORDS = [
  "8.L2255a",
  "8.12-17",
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

const OWNER_SETUP_ROW = "Owner sync order setup";
const OWNER_ORDER_ROW = "Owner sync order witness";

/**
 * Core 2245: `changes_since` always uses the instance, then canonical-key order for records and tombstones. A client
 * grant over two instances may be refused (Core 1398), so the owner's own scope, which covers the two instances the
 * owner holds, is the sync context. Four keys are written in both instances; after the owner's checkpoint two are
 * removed and two are written again, so the next session carries four tombstones and four records that interleave
 * under a key-major or a records-first order and only fall in one sequence under the instance, then key order.
 */
async function observeOwnerSyncOrder(family: ResourcesFamily): Promise<AssertionOutcome> {
  const { records, instances, streams } = family.fixture.cast;
  const observed = new Observation("Owner sync session over two authorized instances", true);
  return await observeLeg(observed, async () => {
    const token = needed(
      family.ownerToken,
      reason.control("resources.ownerToken", "An owner bearer for the owner sync order probe")
    );
    const authorized = family.fixture.ownerAuthorizedInstances?.[streams.primary];
    needed(
      authorized?.includes(instances.first) && authorized.includes(instances.second) ? authorized : undefined,
      reason.fixture(
        "two-independently-authorized-owner-instance",
        "Two independently authorized owner instance handles for the stream"
      )
    );
    const write = needed(
      family.controls?.write,
      reason.control("resources.controls.write", "Write control for the synthetic sync fixture")
    );
    const path = `/streams/${streams.primary}/records`;
    const keys = ["a", "b", "c", "d"].map((suffix) => `${records.added}-owner-order-${suffix}`);
    const [removed, rewritten] = [keys.slice(0, 2), keys.slice(2)] as const;
    const both = [instances.first, instances.second];
    const upsert = async (id: string, title: string, instanceId: string) =>
      await write({ kind: "upsert", stream: streams.primary, instanceId, id, data: { id, title } });
    const remove = async (id: string, instanceId: string) =>
      await write({ kind: "remove", stream: streams.primary, instanceId, id });
    // One owner session read to its terminal page, every page kept.
    const session = async (since: string): Promise<readonly PdppResponse[] | undefined> => {
      const pages: PdppResponse[] = [];
      let cursor: string | undefined;
      for (let index = 0; index < 25; index += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: each page needs the cursor of the page before it.
        const page = await observed.get(family, path, {
          token,
          query: { changes_since: since, limit: "100", ...(cursor && { cursor }) },
        });
        if (!decodedListReply(page)) {
          observed.unresolved("A decoded page of the owner's sync session");
          return undefined;
        }
        pages.push(page);
        if (object(page.json).has_more === false) {
          return pages;
        }
        const next = object(page.json).next_cursor;
        if (typeof next !== "string") {
          observed.unresolved("A continuation cursor on a sync page that has more");
          return undefined;
        }
        cursor = next;
      }
      observed.unresolved("The terminal page of the owner's sync session");
      return undefined;
    };
    for (const id of removed) {
      for (const instanceId of both) {
        // biome-ignore lint/performance/noAwaitInLoops: fixture writes advance the same store's revisions in order.
        await upsert(id, OWNER_SETUP_ROW, instanceId);
      }
    }
    const before = await session("beginning");
    const checkpoint = before && object(before.at(-1)?.json).next_changes_since;
    if (typeof checkpoint !== "string") {
      observed.unresolved("A terminal owner session with its resume token");
      return;
    }
    for (const id of removed) {
      for (const instanceId of both) {
        // biome-ignore lint/performance/noAwaitInLoops: fixture writes advance the same store's revisions in order.
        await remove(id, instanceId);
      }
    }
    for (const id of rewritten) {
      for (const instanceId of both) {
        // biome-ignore lint/performance/noAwaitInLoops: fixture writes advance the same store's revisions in order.
        await upsert(id, OWNER_ORDER_ROW, instanceId);
      }
    }
    const after = await session(checkpoint);
    if (!after) {
      return;
    }
    const expected = keys
      .flatMap((id) => both.map((instance_id) => ({ instance_id, id })))
      .sort((a, b) => compareCodePoints(b.instance_id, a.instance_id) || compareCodePoints(b.id, a.id));
    const seen = after
      .flatMap(dataOf)
      .filter((row) => expected.some(({ id, instance_id }) => row.id === id && row.instance_id === instance_id));
    observed.expect(
      matchesSyncOrder(seen, expected) &&
        seen.every((row) => (row.deleted === true) === removed.includes(String(row.id))),
      "The owner's resumed session listed each tombstone and record by instance, then canonical key.",
      "The owner's resumed session did not order its records and tombstones by instance, then canonical key.",
      after
    );
    for (const id of rewritten) {
      for (const instanceId of both) {
        // biome-ignore lint/performance/noAwaitInLoops: the witness rows are removed in order so a rerun starts clean.
        await remove(id, instanceId);
      }
    }
  });
}

/** The case's own per-record observation; a missing one is a suite defect, not a target gap. */
function ownObservation(observations: Readonly<Record<string, Observation>>, id: string): Observation {
  const observation = observations[id];
  if (observation === undefined) {
    throw stop.suiteError(`The case's own sync-horizon observation for ${id}`);
  }
  return observation;
}

/** What an undecodable continuation page leaves unobserved: the expired session (Core 321, 2599) or an undecodable page. */
const continuationGap = (continuation: PdppResponse): string =>
  isCursorExpired(continuation) ? expiredGap("a continuation page of the session") : "a decoded continuation page";

type ReadAttempt = {
  expiredContinuation: boolean;
  shortestContinuationMs: number;
};

async function judgeHorizonAttempt(family: ResourcesFamily, read: ReadAttempt) {
  const { records, instances, streams } = family.fixture.cast;
  const path = `/streams/${streams.primary}/records`;
  const secondStored = (family.fixture.storedInstances ?? [instances.second]).includes(instances.second);
  const instanceIds = secondStored ? [instances.first, instances.second] : [instances.first];
  const write = needed(
    family.controls?.write,
    reason.control("resources.controls.write", "Write control for the synthetic sync fixture")
  );
  // The server may not issue fan-in (Core 1184, 1398). Every leg but the interleaved keys of two instances reads
  // the first instance alone, so on that named refusal the case reads under the first instance's own grant.
  const issuedFor = await grantsOf(family, [{ name: streams.primary, fields: ["id", "title"], instanceIds }]);
  const grant = (issuedFor.issued[0] as GrantFor).grant;
  const { token } = grant;
  // Writes name the owner's instances; the client's rows carry the handles its grant is served (Core 2183).
  const served = { first: servedHandle(grant, instances.first), second: servedHandle(grant, instances.second) };
  const witness = new Observation("Client exchanges under one authorized sync context", true);
  const observations = Object.fromEntries(
    HORIZON_RECORDS.map((id) => [id, new Observation("Paginated incremental sync", true)])
  );
  // No client session can carry the interleaved keys of two instances: the second instance is not stored, or the server
  // refused the grant over two instances.
  const clientOrderUnobservable = !secondStored || issuedFor.fanInRefused === true;
  function result(incomplete?: string) {
    return {
      clientOrderUnobservable,
      byRecord: Object.fromEntries(
        HORIZON_RECORDS.map((id) => {
          const observation = ownObservation(observations, id);
          if (incomplete) {
            observation.unresolved(incomplete);
          } else if (id === "8.L2245e" && clientOrderUnobservable) {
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
  const get: ReadSync = async (changes_since, limit, pageCursor) => {
    const started = performance.now();
    const reply = await witness.get(family, path, {
      token,
      query: { changes_since, cursor: pageCursor, limit },
    });
    if (pageCursor !== undefined) {
      read.shortestContinuationMs = Math.min(read.shortestContinuationMs, performance.now() - started);
      read.expiredContinuation ||= isCursorExpired(reply);
    }
    return reply;
  };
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
  // These mutations are the control for Core 2255 and must happen after page one, before any continuation.
  // Once they are complete, fetch continuation pages back to back, with no further setup or waits.
  await upsert(records.added, NEW_ROW);
  await patch(ordinary, POST_PAGE);
  await remove(deleted);
  await remove(reinserted);
  await upsert(reinserted, WITHHELD);
  // Reuse two keys across instances so a global key sort necessarily interleaves them.
  // Under a one-instance grant (the server refused fan-in), a second instance's rows are never served to this client,
  // so writing them tests nothing the grant can read; the freeze duty is judged on the first instance alone.
  const peerKeys = secondStored && !issuedFor.fanInRefused ? [ordinary, records.added] : [];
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
    expect("8.12-17", continuation, !row(continuation, deleted), "A deleted record appeared in the old session.");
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
    return result(
      read.expiredContinuation
        ? expiredGap("a continuation page of the next session")
        : "a decoded terminal page of the next session"
    );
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

async function observeHorizon(family: ResourcesFamily) {
  const read: ReadAttempt = { expiredContinuation: false, shortestContinuationMs: Number.POSITIVE_INFINITY };
  const result = await judgeHorizonAttempt(family, read);
  return { read, result, lifetimeMs: family.resumedSyncCursorLifetimeMs };
}

type HorizonAttempt = Awaited<ReturnType<typeof observeHorizon>>;

async function replayHorizon(family: ResourcesFamily): Promise<HorizonAttempt | undefined> {
  if (family.beforeCase) {
    await family.beforeCase();
    return observeHorizon(family);
  }
  if (family.openRecordReads) {
    const reopened = await family.openRecordReads();
    try {
      return await observeHorizon(reopened.family);
    } finally {
      await reopened.close();
    }
  }
  // The first attempt mutated the fixture. Starting a second session now would not test the original horizon.
  return undefined;
}

function withShortWindow(first: HorizonAttempt, second: HorizonAttempt) {
  const window = first.lifetimeMs;
  const roundTrip = Math.floor(Math.min(first.read.shortestContinuationMs, second.read.shortestContinuationMs));
  if (
    window === undefined ||
    !Number.isFinite(window) ||
    window <= 0 ||
    window !== second.lifetimeMs ||
    !Number.isFinite(roundTrip) ||
    roundTrip <= window
  ) {
    return second.result;
  }
  const text = `The independently observed sync cursor lifetime (${window} ms) is shorter than the shortest measured continuation round trip (${roundTrip} ms).`;
  const need = reason.input("sync-cursor-lifetime", text);
  return {
    byRecord: Object.fromEntries(
      Object.entries(second.result.byRecord).map(([id, outcome]): [string, AssertionOutcome] => [
        id,
        outcome.outcome === "inconclusive"
          ? {
              outcome: "not-run",
              reason: need,
              evidence: [...(outcome.evidence ?? []), { source: "Sync cursor lifetime", observation: text }],
            }
          : outcome,
      ])
    ),
  };
}

/**
 * Core 1398 lets a server refuse a client grant over two instances, and then no client session carries the interleaved
 * keys of two instances. The record that the order holds across instances is then read from the owner's own session.
 */
async function withOwnerSyncOrder(
  family: ResourcesFamily,
  result: { readonly byRecord: Readonly<Record<string, AssertionOutcome>> },
  clientOrderUnobservable: boolean
) {
  if (!clientOrderUnobservable || result.byRecord["8.L2245e"]?.outcome !== "inconclusive") {
    return result;
  }
  return { byRecord: { ...result.byRecord, "8.L2245e": await observeOwnerSyncOrder(family) } };
}

async function judgeHorizon(family: ResourcesFamily) {
  const first = await observeHorizon(family);
  if (!first.read.expiredContinuation || Object.values(first.result.byRecord).some(({ outcome }) => outcome === "fail")) {
    return withOwnerSyncOrder(family, first.result, first.result.clientOrderUnobservable);
  }
  // Core 321, 2249, 2599 and 2624 allow expiry and require a fresh beginning. Rebuild the staged
  // horizon from the same initial fixture; do not reuse an expired cursor or mix replies across sessions.
  const second = await replayHorizon(family);
  if (!second) {
    return withOwnerSyncOrder(family, first.result, first.result.clientOrderUnobservable);
  }
  return withOwnerSyncOrder(
    family,
    second.read.expiredContinuation ? withNamedExpiry(withShortWindow(first, second)) : second.result,
    second.result.clientOrderUnobservable
  );
}

/**
 * Both attempts met 410 cursor_expired on a continuation page, which Core allows (321, 2599). A third attempt would
 * meet the same answer, so a leg left open by it is a named skip, not a rerun. Records already decided keep their outcome.
 */
function withNamedExpiry(result: { readonly byRecord: Readonly<Record<string, AssertionOutcome>> }) {
  const text =
    "The server expired a continuation page of the resumed sync session with 410 cursor_expired on a first attempt and again on a fresh one (Core 321 and 2599 allow it), so what the later pages hold is not observed.";
  return {
    byRecord: Object.fromEntries(
      Object.entries(result.byRecord).map(([id, outcome]): [string, AssertionOutcome] => [
        id,
        outcome.outcome === "inconclusive"
          ? {
              outcome: "not-run",
              reason: reason.input("sync-continuation-retained", text),
              evidence: [...(outcome.evidence ?? []), { source: "Sync continuation retention", observation: text }],
            }
          : outcome,
      ])
    ),
  };
}

export const horizonCase: FamilyCase<"resources"> = {
  ...defineCase("resumed-sync-freezes-writes-and-tracks-deletions", HORIZON_RECORDS, judgeHorizon),
  verdict: "per-record",
};
