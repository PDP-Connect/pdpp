// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { established, needed } from "../harness/case-stop.ts";
import { publishedCode } from "../harness/published-failure.ts";
import { disruptiveCase, arrange } from "../harness/runner.ts";
import type { ResourceSyncHistory, ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import { cannotDecideFromWire } from "../harness/verdict-policy.ts";
import { reason } from "../report/verdict.ts";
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
function inventoryMatches(
  inventory: InventoryStream,
  rows: readonly Record<string, unknown>[],
  includeDisposable: boolean
) {
  const expected = [...inventory.records, ...(includeDisposable ? [inventory.disposable] : [])]
    .map(({ id, instanceId }) => identity(id, instanceId))
    .sort(compareCodePoints);
  return (
    rows.every((row) => row.object === "record" && row.stream === inventory.stream && row.deleted !== true) &&
    isDeepStrictEqual(rows.map(({ id, instance_id }) => identity(id, instance_id)).sort(compareCodePoints), expected)
  );
}

function hasKnownTombstone(stream: InventoryStream, walkResult: Awaited<ReturnType<typeof walk>>): boolean {
  const [gone] = walkResult.rows;
  return (
    walkResult.complete &&
    walkResult.rows.length === 1 &&
    gone?.object === "record" &&
    gone.stream === stream.stream &&
    gone.id === stream.disposable.id &&
    gone.instance_id === stream.disposable.instanceId &&
    gone.deleted === true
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
  }: {
    stream: InventoryStream;
    beginning: SyncWalk;
    delta: SyncWalk | undefined;
    aged: SyncWalk | undefined;
    restart: SyncWalk;
  },
  finiteWindow: boolean
): void {
  const first = beginning.replies.at(-1);
  if (first) {
    seen.expectResponse(
      first,
      beginning.complete && inventoryMatches(stream, beginning.rows, true),
      "Beginning pagination returned exactly the independent live inventory.",
      "Beginning pagination did not return the complete independent live inventory.",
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
  if (restarted) {
    seen.expectResponse(
      restarted,
      restart.complete && inventoryMatches(stream, restart.rows, false),
      "Beginning still returned the independent live inventory on restart.",
      "Restarting from beginning omitted live rows or served tombstones.",
      "the restarted beginning walk"
    );
  }
}

/** Each inventoried stream listed once, and nothing else but a stream written later, itself listed at most once. */
export function listsInventoryOnce(
  listed: readonly string[],
  inventory: readonly string[],
  writtenLater: readonly string[]
): boolean {
  return (
    listed.length === new Set(listed).size &&
    isDeepStrictEqual(
      listed.filter((name) => !writtenLater.includes(name)).sort(compareCodePoints),
      [...inventory].sort(compareCodePoints)
    )
  );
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
  const listing = await seen.get(family, "/streams", { token });
  const names = fixture.inventory.map(({ stream }) => stream);
  established(
    names.length > 0 && names.length === new Set(names).size,
    reason.fixture("nonempty-complete-stream-inventory", "A nonempty complete stream inventory.")
  );
  // A stream the suite fills only while other cases run has no fixed inventory: it may be listed, and its walk is not judged.
  const writtenLater = (family.fixture.ownerStreamsWrittenLater ?? []).filter((name) => !names.includes(name));
  const listed = decodedStreamListReply(listing) ? dataOf(listing).map(({ name }) => String(name)) : [];
  const unjudged = listed.filter((name) => writtenLater.includes(name));
  established(
    decodedStreamListReply(listing) && listsInventoryOnce(listed, names, writtenLater),
    reason.fixture(
      "ordinary-owner-stream-listing-matching",
      `An ordinary owner stream listing matching the independently established inventory (listed: ${
        decodedStreamListReply(listing) ? dataOf(listing).map(({ name }) => String(name)).sort(compareCodePoints).join(", ") : `status ${listing.status}, not a stream list`
      }; inventory: ${[...names].sort(compareCodePoints).join(", ")}).`
    )
  );

  const start = fixture.now();
  const controls = await settleResourceRequests(
    fixture.inventory.map(async (stream) => {
      const scope = { ...stream.disposable, stream: stream.stream };
      await write({ ...scope, kind: "upsert" });
      return { stream, scope, context: { stream: stream.stream, token } };
    })
  );
  const opens = await settleResourceRequests(
    controls.map(async (control) => ({
      ...control,
      beginning: await walk(family, seen, control.context, "beginning"),
    }))
  );
  await settleResourceRequests(controls.map(({ scope }) => write({ ...scope, kind: "remove" })));
  const deltas = await settleResourceRequests(
    opens.map(async (control) => ({
      ...control,
      delta:
        control.beginning.checkpoint === undefined
          ? undefined
          : await walk(family, seen, control.context, control.beginning.checkpoint),
    }))
  );
  established(
    fixture.now() - start < fixture.retentionSeconds,
    reason.fixture(
      "opening-resumed-reads-within-independent",
      "Opening and resumed reads within the independent retention window."
    )
  );
  const finiteWindow = Number.isFinite(fixture.retentionSeconds);
  if (finiteWindow) {
    const beforeAdvance = fixture.now();
    await fixture.advance(fixture.retentionSeconds + 1);
    established(
      fixture.now() - beforeAdvance > fixture.retentionSeconds,
      reason.fixture(
        "target-clock-past-fixture-checkpoint",
        "The target clock past the fixture checkpoint retention window."
      )
    );
  }
  const final = await settleResourceRequests(
    deltas.map(async (control) => ({
      ...control,
      aged:
        !finiteWindow || control.beginning.checkpoint === undefined
          ? undefined
          : await walk(family, seen, control.context, control.beginning.checkpoint),
      restart: await walk(family, seen, control.context, "beginning"),
    }))
  );

  for (const observations of final) {
    judgeInventoryWalks(seen, observations, finiteWindow);
  }
  seen.cite(
    `Compared complete walks with an independent inventory of ${names.length} streams${unjudged.length > 0 ? ` (not judged, filled by the suite while other cases run: ${unjudged.join(", ")})` : ""}${finiteWindow ? " before and after advancing the retention clock" : " with no finite retention window"}.`
  );
  return seen.outcome();
});

const horizonRetention = disruptiveCase(defineCase(
  "unexpired-sync-horizons-and-controlled-history-loss",
  ["RS-20b"],
  async (family) => {
    const fixture = await history(family, true);
    // An unbounded horizon never ages, so the only history loss left is the operator's whole-store restore.
    if (!Number.isFinite(fixture.retentionSeconds)) {
      needed(
        fixture.wholeStore,
        reason.control(
          "restart",
          "Losing history needs a whole-store backup taken before the checkpoint and restored afterwards; the deployment offers no such control. Partial history loss is not allowed under the restore ruling."
        )
      );
    }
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
    const seen = new Observation("Unexpired retained and explicitly pruned visibility horizons", true);
    // An owner read may take a range filter only on a field the stream's current metadata declares (Core 2241, 2234);
    // where it declares none, that context does not exist and the others still judge the horizon.
    const metadata = await seen.get(family, `/streams/${encodeURIComponent(streams.primary)}`, { token: owner });
    const rangeOperators = object(object(object(metadata.json).query).range_filters).created_at;
    const declaresRange = metadata.status === 200 && Array.isArray(rangeOperators) && rangeOperators.includes("gte");
    // Core 2241 offers owner range filters on current-capability reads, not on a sync session. A server that refuses the
    // filter on a `changes_since` read with its own invalid_request has not offered that context; one that serves it is judged.
    const rangeProbe = declaresRange
      ? await seen.get(family, `/streams/${encodeURIComponent(streams.primary)}/records`, {
          token: owner,
          query: { "filter[created_at][gte]": "2026-01-01T00:00:00Z", changes_since: "beginning", limit: "1" },
        })
      : undefined;
    const rangeDeclared = declaresRange && !(rangeProbe && matchesResourceError(rangeProbe, "invalid_request"));
    if (rangeProbe && !rangeDeclared) {
      seen.expect(
        true,
        `The range filter context does not apply: the target answered invalid_request to a created_at range filter on a changes_since read of ${streams.primary}, and Core 2241 offers range filters on owner current-capability reads only.`,
        "",
        [rangeProbe]
      );
    }
    if (metadata.status === 200 && !declaresRange) {
      seen.expect(
        true,
        `The range filter context does not apply: the owner metadata of ${streams.primary} declares no created_at range filter, and Core 2241 says range filters "apply only to fields declared in \`query.range_filters\`".`,
        "",
        [metadata]
      );
    }
    // A client's rows name the handle its grant serves (Core 1429); an owner's rows name the owner's own instance.
    const clientHandle = servedHandle(grant, instances.first);
    const entries: readonly { readonly context: Context; readonly handle: string }[] = [
      { context: client, handle: clientHandle },
      { context: { ...client, query: { fields: "title", order: "asc" } }, handle: clientHandle },
      { context: currentOwner, handle: instances.first },
      ...(rangeDeclared
        ? [
            {
              context: {
                ...currentOwner,
                query: { fields: "id,title", "filter[created_at][gte]": "2026-01-01T00:00:00Z", order: "asc" },
              },
              handle: instances.first,
            },
          ]
        : []),
      { context: { ...currentOwner, query: { view } }, handle: instances.first },
    ];
    const contexts = entries.map((entry) => entry.context);
    const handles = entries.map((entry) => entry.handle);
    const scope = { kind: "patch", stream: streams.primary, instanceId: instances.first, id: records.shared } as const;
    const opening = () => settleResourceRequests(contexts.map((context) => walk(family, seen, context, "beginning")));
    const start = fixture.now();
    const keep = await opening();
    // A whole-store copy taken after the retained horizons and before the later ones is a store that holds the retained
    // horizons and never held the later ones (Core 315, 2599).
    const { wholeStore } = fixture;
    const backup = wholeStore ? await arrange("copy the whole store", () => wholeStore.capture()) : undefined;
    const titleAtLostHorizon = "Visible title at the later horizon";
    await write({ ...scope, data: { title: titleAtLostHorizon } });
    const lose = await opening();
    const title = "Visible title after the later horizon";
    // The restore removes this write with the rest of the later history, so it is made again after the restore.
    if (!wholeStore) {
      await write({ ...scope, data: { title } });
    }
    const pairs = contexts.map((context, index) => {
      const kept = keep[index];
      const lost = lose[index];
      const retainedToken = needed(
        kept?.checkpoint,
        reason.fixture(
          "complete-retained-beginning-checkpoint-context",
          `A complete retained beginning checkpoint for each context (context ${index} of ${contexts.length}: ${JSON.stringify(Object.keys((contexts[index]?.query as object | undefined) ?? {}))}, last reply status ${kept?.replies.at(-1)?.status ?? "none"} ${publishedCode(object(kept?.replies.at(-1)?.json).error)}).`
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
    // An unbounded horizon has no window to age: only a finite one is advanced.
    if (Number.isFinite(fixture.retentionSeconds)) {
      await fixture.advance(fixture.retentionSeconds - 2);
    }
    established(
      fixture.now() - start < fixture.retentionSeconds,
      reason.fixture(
        "retained-horizons-remaining-inside-their",
        "Retained horizons remaining inside their independently declared retention window."
      )
    );
    if (wholeStore && backup !== undefined) {
      await arrange("restore the whole store copy", () => wholeStore.restore(backup));
    } else {
      await settleResourceRequests(pairs.map(({ lostToken }) => fixture.loseHistory(lostToken)));
    }
    // After a restore the later checkpoints are read first: a write now would give the restored store a horizon of the
    // same number, which is not the history the later checkpoints named.
    const lostReads = wholeStore
      ? await settleResourceRequests(pairs.map(({ context, lostToken }) => read(family, seen, context, lostToken)))
      : undefined;
    if (wholeStore) {
      await write({ ...scope, data: { title } });
    }
    const trials = await settleResourceRequests(
      pairs.map(async ({ context, retainedToken, lostToken }, index) => ({
        retained: await walk(family, seen, context, retainedToken),
        lost: lostReads?.[index] ?? (await read(family, seen, context, lostToken)),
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
        wholeStore
          ? "The horizon the restored store never held returned 410 cursor_expired."
          : "The separately pruned horizon returned 410 cursor_expired.",
        wholeStore
          ? "The server did not refuse the horizon the restored store never held as 410 cursor_expired."
          : "The server did not refuse the separately pruned horizon as 410 cursor_expired.",
        wholeStore ? "a resume from the horizon the restored store lost" : "a resume from the pruned horizon"
      );
    }
    seen.cite(
      wholeStore
        ? "The operator restored a whole-store copy taken after the retained horizons and before the later ones, with the retention window unaged."
        : "The clock remained inside retention while the operator pruned only the later checkpoints."
    );
    return seen.outcome();
  }
));

export const SYNC_RETENTION_CASES = [everyStream, horizonRetention];
