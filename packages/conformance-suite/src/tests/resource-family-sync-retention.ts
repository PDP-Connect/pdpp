// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { established, needed } from "../harness/case-stop.ts";
import type { ResourceSyncHistory, ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import { cannotDecideFromWire } from "../harness/verdict-policy.ts";
import { reason } from "../report/verdict.ts";
import { MARGIN_MS, sleepUntil, usableLifetime } from "./real-lifetime.ts";
import {
  dataOf,
  decodedListReply,
  decodedStreamListReply,
  defineCase,
  grantOf,
  matchesResourceError,
  Observation,
  object,
  servedHandle,
  settleResourceRequests,
} from "./resource-family-kit.ts";

interface Context {
  readonly query?: Record<string, string>;
  readonly stream: string;
  readonly token: string;
}
type InventoryStream = ResourceSyncHistory["inventory"][number];

function read(family: ResourcesFamily, seen: Observation, context: Context, since: string, cursor?: string) {
  return seen.get(family, `/streams/${encodeURIComponent(context.stream)}/records`, {
    token: context.token,
    query: { ...context.query, changes_since: since, limit: "2", cursor },
  });
}

async function walk(family: ResourcesFamily, seen: Observation, context: Context, since: string) {
  const replies: PdppResponse[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 100; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each page supplies the cursor for the next.
    const reply = await read(family, seen, context, since, cursor);
    replies.push(reply);
    if (!decodedListReply(reply)) {
      break;
    }
    const { has_more: more, next_changes_since: checkpoint, next_cursor: next } = object(reply.json);
    if (more === false && typeof checkpoint === "string" && checkpoint.length > 0 && next === undefined) {
      return { checkpoint, rows: replies.flatMap(dataOf), replies, complete: true };
    }
    if (more !== true || typeof next !== "string" || !next || cursors.has(next) || checkpoint !== undefined) {
      break;
    }
    cursors.add(next);
    cursor = next;
  }
  return { checkpoint: undefined, rows: replies.flatMap(dataOf), replies, complete: false };
}

async function history(family: ResourcesFamily, allowUnbounded = false) {
  const open = needed(
    family.openSyncHistory,
    reason.control(
      "resources.openSyncHistory",
      "The target supplies no independent stream inventory and horizon-retention controls."
    )
  );
  const fixture = await open();
  established(
    ((allowUnbounded && fixture.retentionSeconds === Number.POSITIVE_INFINITY) ||
      (Number.isFinite(fixture.retentionSeconds) && fixture.retentionSeconds > 4)) &&
      Number.isFinite(fixture.now()),
    reason.fixture(
      "attributable-retention-window-clock-fixture",
      "The target supplies no attributable retention window and clock for the fixture."
    )
  );
  return fixture;
}

const identity = (id: unknown, instance: unknown) => JSON.stringify([instance, id]);

/** Every live row the owner's ordinary list of one stream serves; `undefined` when no complete decoded listing arrived. */
async function liveIdentities(
  family: ResourcesFamily,
  seen: Observation,
  context: Context
): Promise<string[] | undefined> {
  const rows: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 100; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each page supplies the cursor for the next.
    const reply = await seen.get(family, `/streams/${encodeURIComponent(context.stream)}/records`, {
      token: context.token,
      query: { limit: "50", cursor },
    });
    if (!decodedListReply(reply)) {
      return undefined;
    }
    rows.push(...dataOf(reply));
    const { has_more: more, next_cursor: next } = object(reply.json);
    if (more === false) {
      return rows.map(({ id, instance_id }) => identity(id, instance_id)).sort(compareCodePoints);
    }
    if (typeof next !== "string" || !next) {
      return undefined;
    }
    cursor = next;
  }
  return undefined;
}

function inventoryMatches(stream: string, rows: readonly Record<string, unknown>[], expected: readonly string[]) {
  return (
    rows.every((row) => row.object === "record" && row.stream === stream && row.deleted !== true) &&
    isDeepStrictEqual(rows.map(({ id, instance_id }) => identity(id, instance_id)).sort(compareCodePoints), expected)
  );
}

/** Core 321: an owner's tombstone for a deletion names `removal: deleted` with `deleted_at` and `emitted_at`. */
const timestamp = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));

function hasKnownTombstone(stream: InventoryStream, walkResult: Awaited<ReturnType<typeof walk>>): boolean {
  const [gone] = walkResult.rows;
  return (
    walkResult.complete &&
    walkResult.rows.length === 1 &&
    gone?.object === "record" &&
    gone.stream === stream.stream &&
    gone.id === stream.disposable.id &&
    gone.instance_id === stream.disposable.instanceId &&
    gone.deleted === true &&
    gone.removal === "deleted" &&
    timestamp(gone.deleted_at) &&
    timestamp(gone.emitted_at)
  );
}

type SyncWalk = Awaited<ReturnType<typeof walk>>;

function judgeInventoryWalks(
  seen: Observation,
  {
    stream,
    beginning,
    delta,
    aged,
    restart,
    liveBefore,
    liveAfter,
  }: {
    stream: InventoryStream;
    beginning: SyncWalk;
    delta: SyncWalk | undefined;
    aged: SyncWalk | undefined;
    restart: SyncWalk;
    /** The live identities the product's own list served with and without the disposable record. */
    liveBefore: readonly string[] | undefined;
    liveAfter: readonly string[] | undefined;
  },
  finiteWindow: boolean
): void {
  const first = beginning.replies.at(-1);
  if (first && !liveBefore) {
    seen.unresolved("a complete owner list of every stream while its disposable record was live");
  } else if (first && liveBefore) {
    seen.expectResponse(
      first,
      beginning.complete && inventoryMatches(stream.stream, beginning.rows, liveBefore),
      "Beginning pagination returned exactly the rows the product's own list served.",
      "Beginning pagination did not return the rows the product's own list served.",
      "an opening sync walk on an inventoried stream"
    );
  }
  const last = delta?.replies.at(-1);
  if (!(delta && last) || cannotDecideFromWire(last.status)) {
    seen.unresolved("a decided sync walk after the known deletion on every inventoried stream");
  } else {
    seen.expectResponse(
      last,
      hasKnownTombstone(stream, delta),
      "The resumed walk returned the known deletion as its only tombstone within retention.",
      matchesResourceError(last, "cursor_expired")
        ? "An inventoried stream expired its checkpoint inside the declared retention window."
        : "An inventoried stream omitted its known tombstone or returned unrelated rows.",
      "a sync walk after the known deletion"
    );
  }
  if (finiteWindow) {
    const agedLast = aged?.replies.at(-1);
    if (!(aged && agedLast) || cannotDecideFromWire(agedLast.status)) {
      seen.unresolved("a decided reply for the aged checkpoint on every inventoried stream");
    } else {
      // Core 321 permits expiry after retention; it does not require it. If retained, the same valid delta still applies.
      seen.expectResponse(
        agedLast,
        matchesResourceError(agedLast, "cursor_expired") || hasKnownTombstone(stream, aged),
        "The aged checkpoint returned its known tombstone or a valid 410 cursor_expired.",
        "The aged checkpoint neither returned its known tombstone nor reported 410 cursor_expired.",
        "a replay of the aged checkpoint"
      );
    }
  }
  const restarted = restart.replies.at(-1);
  if (restarted && !liveAfter) {
    seen.unresolved("a complete owner list of every stream after its disposable record was removed");
  } else if (restarted && liveAfter) {
    seen.expectResponse(
      restarted,
      restart.complete && inventoryMatches(stream.stream, restart.rows, liveAfter),
      "Beginning still returned the rows the product's own list served on restart.",
      "Restarting from beginning omitted live rows or served tombstones.",
      "the restarted beginning walk"
    );
  }
}

const everyStream = defineCase("complete-sync-walk-and-expiry-on-every-stream", ["RS-7a"], async (family) => {
  const fixture = await history(family, true);
  const token = needed(
    family.ownerToken,
    reason.control(
      "resources.ownerToken",
      "The target supplies no owner credential covering the independent stream inventory."
    )
  );
  const write = needed(
    family.controls?.write,
    reason.control(
      "resources.controls.write",
      "The target supplies no operator control for creating and removing a fixture record per stream."
    )
  );
  const seen = new Observation(
    "Beginning, tombstones, retention, and restart across the independently inventoried streams",
    true
  );
  // A finite retention window is crossed in real time, so the deployment must have been started with a short one.
  // Without it the aged-checkpoint leg stays unresolved and every other leg is still judged.
  const finiteWindow = Number.isFinite(fixture.retentionSeconds);
  const declared = fixture.lifetimes?.checkpointRetentionSeconds;
  const retentionSeconds = finiteWindow && usableLifetime(declared) ? declared : undefined;
  if (finiteWindow && retentionSeconds === undefined) {
    seen.unresolved("the aged checkpoint: needs settable lifetime checkpointRetentionSeconds");
  }
  const listing = await seen.get(family, "/streams", { token });
  // The streams to walk come from the product's own owner listing. The fixture only names a disposable record to write
  // and remove on each of them.
  const disposables = new Map(fixture.inventory.map((entry) => [entry.stream, entry]));
  const decodedListing = decodedStreamListReply(listing);
  const names = decodedListing ? dataOf(listing).map(({ name }) => String(name)) : [];
  established(
    decodedListing && names.length > 0 && names.length === new Set(names).size,
    reason.fixture(
      "nonempty-complete-stream-inventory",
      "An ordinary owner stream listing that names at least one stream."
    )
  );
  const streams = names.map((name) => disposables.get(name));
  established(
    streams.every((entry) => entry !== undefined),
    reason.fixture(
      "disposable-record-control-for-every-listed-stream",
      "A disposable record the operator control can write and remove on every stream the owner listing names."
    )
  );

  const startedAt = Date.now();
  const controls = await settleResourceRequests(
    streams.map(async (stream) => {
      if (!stream) {
        throw new Error("unreachable: every listed stream has a disposable record");
      }
      const scope = { ...stream.disposable, stream: stream.stream };
      await write({ ...scope, kind: "upsert" });
      return { stream, scope, context: { stream: stream.stream, token } };
    })
  );
  // The arrangement is confirmed from the product's own list: the disposable record is live on every stream.
  const withDisposable = await settleResourceRequests(
    controls.map(async (control) => ({ ...control, liveBefore: await liveIdentities(family, seen, control.context) }))
  );
  for (const { stream, liveBefore } of withDisposable) {
    established(
      liveBefore === undefined || liveBefore.includes(identity(stream.disposable.id, stream.disposable.instanceId)),
      reason.fixture(
        "disposable-record-served-by-owner-list",
        "The operator's upsert of the disposable record served by the product's own owner list."
      )
    );
  }
  const opens = await settleResourceRequests(
    withDisposable.map(async (control) => ({
      ...control,
      beginning: await walk(family, seen, control.context, "beginning"),
    }))
  );
  const openedAt = Date.now();
  await settleResourceRequests(controls.map(({ scope }) => write({ ...scope, kind: "remove" })));
  const afterRemoval = await settleResourceRequests(
    opens.map(async (control) => ({ ...control, liveAfter: await liveIdentities(family, seen, control.context) }))
  );
  for (const { stream, liveAfter } of afterRemoval) {
    established(
      liveAfter === undefined || !liveAfter.includes(identity(stream.disposable.id, stream.disposable.instanceId)),
      reason.fixture(
        "disposable-record-removed-from-owner-list",
        "The operator's removal of the disposable record confirmed by the product's own owner list."
      )
    );
  }
  const deltas = await settleResourceRequests(
    afterRemoval.map(async (control) => ({
      ...control,
      delta:
        control.beginning.checkpoint === undefined
          ? undefined
          : await walk(family, seen, control.context, control.beginning.checkpoint),
    }))
  );
  if (retentionSeconds !== undefined) {
    established(
      Date.now() < startedAt + retentionSeconds * 1000 - MARGIN_MS,
      reason.fixture(
        "opening-resumed-reads-within-independent",
        "Opening and resumed reads within the deployment's own retention window, with the margin kept."
      )
    );
    // Real time: every checkpoint was issued before openedAt, so each has expired by then plus the retention.
    await sleepUntil(openedAt + retentionSeconds * 1000 + MARGIN_MS);
  }
  const final = await settleResourceRequests(
    deltas.map(async (control) => ({
      ...control,
      aged:
        retentionSeconds === undefined || control.beginning.checkpoint === undefined
          ? undefined
          : await walk(family, seen, control.context, control.beginning.checkpoint),
      restart: await walk(family, seen, control.context, "beginning"),
    }))
  );

  for (const observations of final) {
    judgeInventoryWalks(seen, observations, finiteWindow);
  }
  seen.cite(
    `Compared complete walks with the product's own owner lists of ${names.length} streams${finiteWindow ? " before and after waiting out the retention window in real time" : " with no finite retention window"}.`
  );
  return seen.outcome();
});

const horizonRetention = defineCase(
  "unexpired-sync-horizons-and-controlled-history-loss",
  ["RS-20b"],
  async (family) => {
    const fixture = await history(family);
    const owner = needed(
      family.ownerToken,
      reason.control("resources.ownerToken", "The target supplies no owner credential for horizon-retention checks.")
    );
    const view = needed(
      family.fixture.ownerQuery?.view,
      reason.fixture("owner-query-view", "The target supplies no resolved owner view for horizon retention.")
    );
    const write = needed(
      family.controls?.write,
      reason.control(
        "resources.controls.write",
        "The target supplies no operator control for a visible field edit between horizons."
      )
    );
    const { instances, records, streams } = family.fixture.cast;
    const grant = await grantOf(family, [
      { name: streams.primary, instanceIds: [instances.first], fields: ["id", "title"] },
    ]);
    const { token } = grant;
    const client = { stream: streams.primary, token };
    const currentOwner = { stream: streams.primary, token: owner };
    const contexts = [
      client,
      { ...client, query: { fields: "title", order: "asc" } },
      currentOwner,
      {
        ...currentOwner,
        query: { fields: "id,title", "filter[created_at][gte]": "2026-01-01T00:00:00Z", order: "asc" },
      },
      { ...currentOwner, query: { view } },
    ];
    // A client's rows name the handle its grant serves (Core 1429); an owner's rows name the owner's own instance.
    const handles = [
      servedHandle(grant, instances.first),
      servedHandle(grant, instances.first),
      ...Array.from({ length: 3 }, () => instances.first),
    ];
    const seen = new Observation("Unexpired retained and explicitly pruned visibility horizons", true);
    const scope = { kind: "patch", stream: streams.primary, instanceId: instances.first, id: records.shared } as const;
    const opening = () => settleResourceRequests(contexts.map((context) => walk(family, seen, context, "beginning")));
    const start = fixture.now();
    const keep = await opening();
    const titleAtLostHorizon = "Visible title at the later horizon";
    await write({ ...scope, data: { title: titleAtLostHorizon } });
    const lose = await opening();
    const title = "Visible title after the later horizon";
    await write({ ...scope, data: { title } });
    const pairs = contexts.map((context, index) => {
      const kept = keep[index];
      const lost = lose[index];
      const retainedToken = needed(
        kept?.checkpoint,
        reason.fixture(
          "complete-retained-beginning-checkpoint-context",
          "A complete retained beginning checkpoint for each context."
        )
      );
      const lostToken = needed(
        lost?.checkpoint,
        reason.fixture("complete-later-checkpoint-context", "A complete later checkpoint for each context.")
      );
      const before = (rows: readonly Record<string, unknown>[] | undefined) =>
        rows?.find((row) => row.instance_id === handles[index] && row.id === records.shared);
      established(
        retainedToken !== lostToken &&
          typeof object(before(kept?.rows)?.data).title === "string" &&
          object(before(lost?.rows)?.data).title === titleAtLostHorizon,
        reason.fixture(
          "independently-visible-data-two-distinct",
          "Independently visible before and after data with two distinct same-context horizons."
        )
      );
      return { context, retainedToken, lostToken };
    });
    await fixture.advance(fixture.retentionSeconds - 2);
    established(
      fixture.now() - start < fixture.retentionSeconds,
      reason.fixture(
        "retained-horizons-remaining-inside-their",
        "Retained horizons remaining inside their independently declared retention window."
      )
    );
    await settleResourceRequests(pairs.map(({ lostToken }) => fixture.loseHistory(lostToken)));
    const trials = await settleResourceRequests(
      pairs.map(async ({ context, retainedToken, lostToken }) => ({
        retained: await walk(family, seen, context, retainedToken),
        lost: await read(family, seen, context, lostToken),
      }))
    );
    for (const [index, { retained, lost }] of trials.entries()) {
      const [row] = retained.rows;
      const last = retained.replies.at(-1);
      if (last) {
        seen.expectResponse(
          last,
          retained.complete &&
            retained.rows.length === 1 &&
            row?.id === records.shared &&
            row.instance_id === handles[index] &&
            row.deleted !== true &&
            object(row.data).title === title,
          "The unexpired retained horizon returned the independently written change.",
          "An unexpired retained horizon could not determine the known change.",
          "a resume from the retained horizon"
        );
      }
      seen.expectResponse(
        lost,
        matchesResourceError(lost, "cursor_expired"),
        "The separately pruned horizon returned 410 cursor_expired.",
        "The server did not refuse the separately pruned horizon as 410 cursor_expired.",
        "a resume from the pruned horizon"
      );
    }
    seen.cite("The clock remained inside retention while the operator pruned only the later checkpoints.");
    return seen.outcome();
  }
);

export const SYNC_RETENTION_CASES = [everyStream, horizonRetention];
