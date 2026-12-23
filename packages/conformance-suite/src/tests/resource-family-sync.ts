// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 3: incremental sync, tombstones, session order and continuation tokens.

import { decidingRun } from "../harness/case-exchanges.ts";
import { established, needed } from "../harness/case-stop.ts";
import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isCursorExpired, isNonDecision } from "../harness/http.ts";
import { observeOwnerRemoval } from "../harness/owner-removal-observation.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { isConsentTimeValue } from "../source/consent-time.ts";
import {
  carriedValues,
  POSITION_NAMES,
  readableTokenPosition,
  timeMarkers,
  tokenDisclosure,
} from "./record-continuation.ts";
import { lateInsert } from "./resource-family-horizon.ts";
import {
  dataOf,
  defineCase,
  expiredGap,
  grantOf,
  idsOf,
  joinOutcomes,
  matchesResourceError,
  Observation,
  object,
  observeLeg,
  rows,
  servedHandle,
  worst,
} from "./resource-family-kit.ts";

const primaryGrant = (family: ResourcesFamily) =>
  ({
    name: family.fixture.cast.streams.primary,
    fields: ["id", "title"],
    instanceIds: [family.fixture.cast.instances.first],
  }) as const;
const FULL_INSTANT = /^\d{4}-\d{2}-\d{2}T/u;
const next = (response: { json?: unknown }) => object(response.json).next_changes_since;
/** What a page answered, for a failure message: the status and the error code when there is one. */
const answered = (response: PdppResponse) => response.status;
const isSessionList = (response: PdppResponse) =>
  response.status === 200 &&
  object(response.json).object === "list" &&
  Array.isArray(object(response.json).data) &&
  typeof object(response.json).has_more === "boolean";

/** The members a client tombstone carries, sorted, as one string. */
const clientTombstoneShape = (row: Record<string, unknown>) =>
  Object.keys(row)
    .sort((a, b) => Number(a > b) - Number(a < b))
    .join(",");
const CLIENT_TOMBSTONE = "deleted,id,instance_id,object,stream";

/** Every record the resumed-session case judges, when the session never got far enough to judge them. */
const unresolvedDelta = (outcome: AssertionOutcome) => ({
  byRecord: {
    "RS-7b": outcome,
    "8.L2251d": outcome,
    "8.L2226b": outcome,
    "8.L2251a": outcome,
    "8.L2226a": outcome,
  },
});

const delta: FamilyCase<"resources"> = {
  ...defineCase(
    "session-returns-only-changes-in-the-projection",
    ["RS-7b", "8.L2251d", "8.L2226b", "8.L2251a", "8.L2226a"],
    async (family) => {
      const { instances, records, streams: names } = family.fixture.cast;
      const seen = new Observation("Incremental sync after owner and store changes", true);
      const unchanged = new Observation("Record visible at both horizons in a resumed session", true);
      // Judged apart from `seen`: a record newly visible at the new horizon (8.L2251a) and the tombstone (8.L2226a).
      const arrived = new Observation("Records newly visible in a resumed session", true);
      const vanished = new Observation("Tombstones in a resumed session", true);
      const write = needed(
        family.controls?.write,
        reason.control("resources.controls.write", "A control that changes the store's records")
      );
      const grant = await grantOf(family, [primaryGrant(family)]);
      const { token } = grant;
      // The session carries the grant's handle for the instance (Core 2183), which a pairwise server names apart.
      const handle = servedHandle(grant, instances.first);
      const first = await seen.get(family, `/streams/${names.primary}/records`, {
        token,
        query: { changes_since: "beginning", limit: "100" },
      });
      const resume = next(first);
      if (!isSessionList(first) || typeof resume !== "string" || resume.length === 0) {
        seen.unresolved("A successful opening sync page with a terminal checkpoint before the fixture changes");
        return unresolvedDelta(seen.outcome());
      }
      await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.deletable });
      await write({
        kind: "patch",
        stream: names.primary,
        instanceId: instances.first,
        id: records.shared,
        data: { title: "Alpha again" },
      });
      await write({
        kind: "patch",
        stream: names.primary,
        instanceId: instances.first,
        id: records.blobbed,
        data: { body: "hidden text changed" },
      });
      await write({
        kind: "upsert",
        stream: names.primary,
        instanceId: instances.first,
        id: records.added,
        data: { title: "Seventh", created_at: "2026-04-01T00:00:00Z" },
      });
      const second = await seen.get(family, `/streams/${names.primary}/records`, {
        token,
        query: { changes_since: resume, limit: "100" },
      });
      unchanged.adopt(seen, second);
      arrived.adopt(seen, second);
      vanished.adopt(seen, second);
      const recordsInDelta = dataOf(second);
      const ids = idsOf(second);
      const matching = (id: string) => recordsInDelta.filter((row) => row.id === id && row.instance_id === handle);
      const liveWithTitle = (id: string, title: string) => {
        const [row] = matching(id);
        return matching(id).length === 1 && row?.deleted !== true && object(row?.data).title === title;
      };
      if (isCursorExpired(second)) {
        seen.unresolved(expiredGap("a resumed session from the opening checkpoint"));
        return unresolvedDelta(seen.outcome());
      }
      if (!isSessionList(second)) {
        seen.expectResponse(
          second,
          false,
          "",
          "The resumed session returned no valid changes page after the opening checkpoint.",
          "A deciding sync page after resuming from the opening checkpoint"
        );
        return unresolvedDelta(seen.outcome());
      }
      seen.expect(
        liveWithTitle(records.shared, "Alpha again") && recordsInDelta.length === 3,
        "The resumed session contained the expected three changes and the updated title.",
        "The resumed session returned the wrong change set or omitted the updated title.",
        [second]
      );
      arrived.expect(
        liveWithTitle(records.added, "Seventh"),
        "A newly visible record was returned.",
        "A newly visible record was not returned.",
        [second]
      );
      vanished.expect(
        matching(records.deletable).length === 1 && matching(records.deletable)[0]?.deleted === true,
        "The deleted record appeared as a tombstone.",
        "The deleted record did not appear.",
        [second]
      );
      // An absence shows nothing from a session that also drops changes it must return, so the omission is read only
      // against a page that returned the in-projection change. Returning the unchanged record fails either way.
      const returnedAgain = ids.includes(`${handle}/${records.blobbed}`);
      if (returnedAgain || liveWithTitle(records.shared, "Alpha again")) {
        unchanged.expect(
          !returnedAgain,
          "A record visible at both horizons with an unchanged projection was omitted, beside the in-projection change the same page returned.",
          "A record visible at both horizons whose projection did not change was returned again.",
          [second]
        );
      } else {
        unchanged.unresolved(
          "a resumed session that returns the in-projection change, against which the unchanged record's absence is read"
        );
      }
      return {
        byRecord: {
          "RS-7b": worst(seen.outcome(), unchanged.outcome(), arrived.outcome(), vanished.outcome()),
          "8.L2251d": unchanged.outcome(),
          "8.L2226b": unchanged.outcome(),
          "8.L2251a": arrived.outcome(),
          "8.L2226a": worst(arrived.outcome(), vanished.outcome()),
        },
      };
    }
  ),
  verdict: "per-record",
};

async function observeCheckpoint(family: ResourcesFamily, path: string, token: string, checkpoint: string | undefined) {
  const seen = new Observation("Using the terminal checkpoint in the next changes_since session", true);
  if (checkpoint === undefined) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "terminal-checkpoint-start-next-changes",
        "a terminal checkpoint to start the next changes_since session"
      ),
    } as const;
  }
  const reply = await seen.get(family, path, { token, query: { changes_since: checkpoint, limit: "2" } });
  if (isCursorExpired(reply)) {
    return {
      outcome: "not-run",
      reason: reason.fixture(
        "expiredgap-session-terminal-checkpoint",
        expiredGap("a session from the terminal checkpoint")
      ),
    } as const;
  }
  seen.expectResponse(
    reply,
    isSessionList(reply),
    "The reader started its next session with the terminal checkpoint.",
    "The terminal checkpoint could not start a new session.",
    "a response to the next session using its terminal checkpoint"
  );
  return seen.outcome();
}

/**
 * A session page that carries the very cursor it was asked with, while more remains, did not advance: a client that
 * follows it reads the same page for ever. Core 2247 binds a page cursor to the query context of the first page,
 * including the `changes_since` token, so a client that repeats the token with the cursor is asking for the next page.
 */
export function sessionDidNotAdvance(sentCursor: string | undefined, page: { readonly json?: unknown }): boolean {
  const body = object(page.json);
  return sentCursor !== undefined && body.has_more === true && body.next_cursor === sentCursor;
}

const terminalOnly: FamilyCase<"resources"> = {
  ...defineCase(
    "continuation-token-on-the-terminal-page-only",
    ["RS-8", "4.4-14", "8.12-19", "4.4-15"],
    async (family) => {
      const { streams: names } = family.fixture.cast;
      const paging = new Observation("Pages of a changes_since session", true);
      const terminal = new Observation("Terminal page of a changes_since session", true);
      const interim = new Observation("Non-terminal page of a changes_since session", true);
      const path = `/streams/${names.primary}/records`;
      const { token } = await grantOf(family, [primaryGrant(family)]);
      let cursor: string | undefined;
      let terminalCheckpoint: string | undefined;
      let sawInterim = false;
      let stalled = false;
      for (let pages = 0; pages < 10; pages += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
        const page = await paging.get(family, path, {
          token,
          query: { changes_since: "beginning", limit: "2", ...(cursor ? { cursor } : {}) },
        });
        if (isCursorExpired(page)) {
          // The session ended in the server's retention decision: no page after this one decides a record of the group.
          const gap = expiredGap(`page ${pages + 1} of the session`);
          terminal.unresolved(gap);
          interim.unresolved(gap);
          sawInterim = true;
          break;
        }
        if (!isSessionList(page)) {
          terminal.adopt(paging, page);
          terminal.expectResponse(
            page,
            false,
            "",
            "A changes_since session under the issued grant returned no valid page.",
            "A deciding changes_since page under the issued grant"
          );
          break;
        }
        const more = object(page.json).has_more;
        if (more) {
          sawInterim = true;
          interim.adopt(paging, page);
          interim.expect(
            next(page) === undefined,
            `Page ${pages + 1} carried no next_changes_since.`,
            `Page ${pages + 1} was not terminal but carried next_changes_since.`,
            [page]
          );
        } else {
          terminal.adopt(paging, page);
          const checkpoint = next(page);
          terminalCheckpoint = typeof checkpoint === "string" && checkpoint.length > 0 ? checkpoint : undefined;
          terminal.expect(
            terminalCheckpoint !== undefined,
            `Page ${pages + 1} was terminal and carried next_changes_since.`,
            `Page ${pages + 1} was terminal but carried no next_changes_since.`,
            [page]
          );
        }
        const nextCursor = object(page.json).next_cursor;
        if (sessionDidNotAdvance(cursor, page)) {
          stalled = true;
          paging.expect(
            false,
            "",
            "A session page asked for with its cursor and the changes_since token that opened the session was the same page again, so the session never reached its terminal page.",
            [page]
          );
          break;
        }
        if (!more || typeof nextCursor !== "string") {
          break;
        }
        cursor = nextCursor;
      }
      if (terminalCheckpoint === undefined && !terminal.failed) {
        terminal.unresolved("the terminal page of the session");
      }
      if (!sawInterim) {
        interim.unresolved("a non-terminal page of the session (the session fit on one page)");
      }
      const ending = terminal.outcome();
      const continuing = interim.outcome();
      return {
        byRecord: {
          "RS-8": worst(
            ...(stalled ? [paging.outcome()] : []),
            ending,
            continuing,
            await observeCheckpoint(family, path, token, terminalCheckpoint)
          ),
          "4.4-14": ending,
          "8.12-19": ending,
          "4.4-15": continuing,
        },
      };
    }
  ),
  verdict: "per-record",
};

// One deletion between two sessions. RS-20a is the set of tombstones (exactly one, for the deleted record); RS-20c is
// the shape of the client tombstone. A tombstone with extra members is a shape defect only.
const tombstones = {
  ...defineCase("tombstones-for-removed-records-only", ["RS-20c", "RS-20a"], async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const count = new Observation("Tombstones in a changes_since session", true);
    const shape = new Observation("Client tombstone shape in a changes_since session", true);
    const write = needed(
      family.controls?.write,
      reason.control("resources.controls.write", "A control that changes the store's records")
    );
    const grant = await grantOf(family, [primaryGrant(family)]);
    const { token } = grant;
    // The session carries the grant's handle for the instance (Core 2183), which a pairwise server names apart.
    const handle = servedHandle(grant, instances.first);
    const first = await count.get(family, `/streams/${names.primary}/records`, {
      token,
      query: { changes_since: "beginning", limit: "100" },
    });
    const resume = next(first);
    if (first.status !== 200 || typeof resume !== "string" || resume.length === 0) {
      count.unresolved("A successful opening client sync page with a terminal checkpoint before deletion");
      const opening = count.outcome();
      return { byRecord: { "RS-20a": opening, "RS-20c": opening } };
    }
    await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.deletable });
    const second = await count.get(family, `/streams/${names.primary}/records`, {
      token,
      query: { changes_since: resume, limit: "100" },
    });
    shape.adopt(count, second);
    if (isCursorExpired(second)) {
      count.unresolved(expiredGap("the resumed client sync after the deletion"));
      shape.unresolved(expiredGap("the resumed client sync after the deletion"));
      return { byRecord: { "RS-20a": count.outcome(), "RS-20c": shape.outcome() } };
    }
    const gone = dataOf(second).filter((row) => row.deleted === true);
    const [tombstone] = gone;
    // The grant names one instance, so a tombstone without an instance_id still identifies the deleted record;
    // the missing member is RS-20c's to judge.
    const identifies = (row: Record<string, unknown>) =>
      row.id === records.deletable &&
      (row.instance_id === undefined || row.instance_id === handle) &&
      (row.stream === undefined || row.stream === names.primary);
    count.expectResponse(
      second,
      second.status === 200 && gone.length === 1 && tombstone !== undefined && identifies(tombstone),
      "Exactly the deleted record produced a tombstone.",
      `The resumed session carried ${gone.length} tombstones where exactly one, for the deleted fixture record, was due.`,
      "A resource response to the resumed client sync"
    );
    if (second.status !== 200 || gone.length === 0) {
      shape.unresolved("A client tombstone in a successful resumed session");
    } else {
      shape.expect(
        gone.every(
          (row) =>
            clientTombstoneShape(row) === CLIENT_TOMBSTONE &&
            row.object === "record" &&
            row.instance_id === handle &&
            row.stream === names.primary
        ),
        "The client tombstone carried exactly the required members with the record's identity.",
        "The client tombstone did not carry exactly deleted, id, instance_id, object and stream with the record's identity.",
        [second]
      );
    }
    return { byRecord: { "RS-20a": count.outcome(), "RS-20c": shape.outcome() } };
  }),
  verdict: "per-record" as const,
};

/** An observed pass keeps its evidence and leaves the record Not run for the part only the implementer can state. */
function withStatementPart(outcome: AssertionOutcome, statementPart: string): AssertionOutcome {
  return outcome.outcome === "pass"
    ? {
        outcome: "not-run" as const,
        reason: reason.input(INPUT.statementList, statementPart),
        evidence: outcome.evidence,
        observedPass: true as const,
      }
    : outcome;
}

/**
 * The part of an owner tombstone that needs a record to leave an owner query. `rangeAbsent` is set only when the owner
 * stream metadata (a 200 answer) declares no `gte` range for created_at: the case then has no ordinary change that moves
 * a record out of an owner query, and the leg is not arranged.
 */
function ownerLeftQuery(
  family: ResourcesFamily,
  owner: string
): Promise<{
  readonly outcome: AssertionOutcome;
  readonly rangeAbsent: () => boolean;
  readonly syncRefusal: () => PdppResponse | undefined;
}> {
  let absent = false;
  let refused: PdppResponse | undefined;
  const { instances, records, streams } = family.fixture.cast;
  const seen = new Observation("Owner tombstone after a record leaves its original query", true);
  const write = needed(
    family.controls?.write,
    reason.control(
      "resources.controls.write",
      "A control that can change a stored field under an unchanged owner query"
    )
  );
  const path = `/streams/${streams.primary}/records`;
  const leg = observeLeg(seen, async () => {
    const metadata = await seen.get(family, `/streams/${streams.primary}`, { token: owner });
    const range = object(object(object(metadata.json).query).range_filters).created_at;
    absent = metadata.status === 200 && !rows(range).includes("gte");
    established(
      metadata.status === 200 && rows(range).includes("gte"),
      reason.fixture("current-owner-query-declaring-range", "A current owner query declaring a range over created_at")
    );
    const baseline = await seen.get(family, path, { token: owner, query: { limit: "100" } });
    const record = dataOf(baseline).find((row) => row.id === records.blobbed);
    const original = object(record?.data).created_at;
    const ownerHandle = established(
      isSessionList(baseline) && typeof record?.instance_id === "string" && record.instance_id,
      reason.fixture(
        "owner-instance-handle-stored-record",
        "The owner instance handle of a stored record for the range probe"
      )
    );
    established(
      isConsentTimeValue(original, "date-time") && Number.isFinite(Date.parse(original)),
      reason.fixture("record-s-observed-original-range", "The record's observed original range value")
    );
    const at = String(original);
    const query = { "filter[created_at][gte]": at, limit: "100" };
    const start = await seen.get(family, path, { token: owner, query: { ...query, changes_since: "beginning" } });
    // Core 2241 offers owner range filters on current-capability reads and 2588 makes them optional: the target's own
    // invalid_request to a range filter on a sync read means no owner sync query can be narrowed, so no record can leave one.
    if (matchesResourceError(start, "invalid_request")) {
      refused = start;
      return;
    }
    const checkpoint = next(start);
    established(
      isSessionList(start) &&
        dataOf(start).some(({ id, instance_id }) => id === records.blobbed && instance_id === ownerHandle) &&
        typeof checkpoint === "string" &&
        checkpoint.length > 0,
      reason.fixture(
        "terminal-owner-checkpoint-known-record",
        "A terminal owner checkpoint with the known record inside its original range"
      )
    );
    const patch = (createdAt: string) =>
      write({
        kind: "patch",
        stream: streams.primary,
        instanceId: instances.first,
        id: records.blobbed,
        data: { created_at: createdAt },
      });
    const earlier = new Date(Date.parse(at) - 86_400_000).toISOString();
    try {
      // Inside the try: a store can apply the change and lose its reply, and the restore must still run.
      await patch(earlier);
      const detail = await seen.get(family, `${path}/${encodeURIComponent(records.blobbed)}`, {
        token: owner,
        query: { instance_id: ownerHandle },
      });
      established(
        detail.status === 200 && object(object(detail.json).data).created_at === earlier,
        reason.fixture(
          "independent-unfiltered-read-showing-record",
          "An independent unfiltered read showing the record still exists outside the original range"
        )
      );
      const nextSession = await seen.get(family, path, {
        token: owner,
        query: { ...query, changes_since: String(checkpoint) },
      });
      const gone = dataOf(nextSession).filter(
        ({ id, instance_id }) => id === records.blobbed && instance_id === ownerHandle
      );
      seen.expectResponse(
        nextSession,
        isSessionList(nextSession) &&
          observeOwnerRemoval(
            { id: records.blobbed, instanceId: ownerHandle, stream: streams.primary },
            gone,
            "left_query"
          ).matches,
        "The owner session returned a left_query tombstone without deletion times.",
        "A record that left the unchanged owner range did not produce the required left_query tombstone.",
        "a resumed owner response under the unchanged range"
      );
    } finally {
      await patch(at);
    }
  });
  return leg.then((outcome) => ({ outcome, rangeAbsent: () => absent, syncRefusal: () => refused }));
}

const ownerTombstones: FamilyCase<"resources"> = {
  ...defineCase("owner-tombstones-say-why", ["RS-20d", "RS-20c"], async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const owned = new Observation("Owner tombstones", true);
    const clients = new Observation("Client tombstones after an owner removal", true);
    const write = needed(
      family.controls?.write,
      reason.control("resources.controls.write", "A control that changes the store's records")
    );
    // The client's tombstone is observed through its own grant and the write control, so a store that
    // names no owner token leaves only the owner's tombstone (RS-20d) unobserved.
    const owner = family.ownerToken;
    const grant = await grantOf(family, [primaryGrant(family)]);
    const { token } = grant;
    const path = `/streams/${names.primary}/records`;
    const sync = (observation: Observation, bearer: string, since: string) =>
      observation.get(family, path, { token: bearer, query: { changes_since: since, limit: "100" } });
    // Both readers see the record before the owner removes it, so each tombstone is the removal of a record they saw.
    const ownerFirst = owner ? await sync(owned, owner, "beginning") : undefined;
    const clientFirst = await sync(clients, token, "beginning");
    const ownerResume = next(ownerFirst ?? {});
    const clientResume = next(clientFirst);
    const ownerRecord =
      ownerFirst &&
      dataOf(ownerFirst).find(
        (row) => row.id === records.deletable && row.stream === names.primary && row.deleted !== true
      );
    await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.deletable });
    if (
      owner &&
      ownerFirst &&
      isSessionList(ownerFirst) &&
      typeof ownerRecord?.instance_id === "string" &&
      typeof ownerResume === "string" &&
      ownerResume.length > 0
    ) {
      const second = await sync(owned, owner, ownerResume);
      const gone = dataOf(second).filter((row) => row.deleted === true && row.id === records.deletable);
      owned.expectResponse(
        second,
        isSessionList(second) &&
          observeOwnerRemoval(
            { id: ownerRecord.id, instanceId: ownerRecord.instance_id, stream: names.primary },
            gone,
            "deleted"
          ).matches,
        "The deleted record produced an owner tombstone, with the same identity and both deletion times.",
        "The owner deletion did not produce a correctly shaped tombstone for the same record.",
        "a resumed owner session after deleting a record visible at its opening horizon"
      );
    } else if (ownerFirst) {
      owned.unresolved("An opening owner session with the record to be deleted and a terminal checkpoint");
    }
    if (clientFirst.status === 200 && typeof clientResume === "string" && clientResume.length > 0) {
      const second = await sync(clients, token, clientResume);
      const served = dataOf(second).filter((row) => row.deleted === true && row.id === records.deletable);
      clients.expect(
        served.length === 1,
        "The client session served a tombstone of the removed record.",
        "The client session did not serve exactly one tombstone for the removed fixture record.",
        second.status === 200 && Array.isArray(object(second.json).data) ? [second] : []
      );
      // Every tombstone of the removed record is judged, not the first one served.
      for (const row of served) {
        clients.expect(
          clientTombstoneShape(row) === CLIENT_TOMBSTONE &&
            row.object === "record" &&
            row.instance_id === servedHandle(grant, instances.first) &&
            row.stream === names.primary,
          "The client tombstone of the removed record carried only object, id, instance_id, stream and deleted.",
          "The client tombstone carried unexpected members."
        );
      }
    } else {
      clients.unresolved("A successful opening client sync page with a terminal checkpoint before deletion");
    }
    const left = owner ? await ownerLeftQuery(family, owner) : undefined;
    const syncRefusal = left?.syncRefusal();
    if (syncRefusal) {
      owned.expect(
        true,
        "The left_query half does not apply: the target answered invalid_request to a created_at range filter on an owner changes_since read, so no owner sync query can move a record out of its result (Core 2241, 2588).",
        "",
        [syncRefusal]
      );
    }
    const observed = owned.sampledOutcome(
      "RS-20d",
      "Owner tombstone after deletion of a record visible at the previous horizon"
    );
    // The stream metadata the owner reads declares no range filter, so no ordinary change moves a record out of an owner
    // query: the left_query tombstone is not arranged, the deletion tombstone stays an observed pass, and the rest is the
    // implementer's to state.
    const ownerOutcome: AssertionOutcome = left
      ? syncRefusal
        ? observed
        : left.rangeAbsent()
          ? withStatementPart(
              observed,
              "That a record leaving an owner query is served as a left_query tombstone without deletion times. The owner stream metadata declares no range filter, so the case could not move a record out of an owner query."
            )
          : joinOutcomes([observed, left.outcome])
      : { outcome: "not-run", reason: reason.fixture("owner-token-store", "Owner token for the store") };
    return { byRecord: { "RS-20d": ownerOutcome, "RS-20c": clients.outcome() } };
  }),
  verdict: "per-record",
};

async function rejectReuse(
  seen: Observation,
  family: ResourcesFamily,
  path: string,
  what: string,
  request: Parameters<Observation["get"]>[2]
) {
  // The refusal of the reused token is what the verdict rests on; the control reads before it are set-up.
  const response = await decidingRun(() => seen.get(family, path, request));
  seen.expectResponse(
    response,
    matchesResourceError(response, "invalid_cursor"),
    `The server refused the token reused ${what} as invalid_cursor.`,
    `The server did not answer invalid_cursor for the token reused ${what}.`,
    `a reply to the token reused ${what}`
  );
}

const binding: FamilyCase<"resources"> = {
  ...defineCase(
    "tokens-bind-to-their-query-context",
    ["RS-21a", "8.L2247e", "8.L2253c", "8.L2253a"],
    async (family) => {
      const path = `/streams/${family.fixture.cast.streams.primary}/records`;
      const page = new Observation("Reusing a page cursor", true);
      const sync = new Observation("Reusing an incremental sync checkpoint", true);
      const selection = { ...primaryGrant(family), fields: ["id", "title", "created_at"] };
      const { related } = family.fixture.cast.streams;
      const stream = family.fixture.streams.find(({ name }) => name === related);
      const relatedPath = `/streams/${related}/records`;
      const secondStream = stream?.instanceIds.includes(family.fixture.cast.instances.first)
        ? {
            name: related,
            fields: [...new Set([...stream.requiredFields, "id"])],
            instanceIds: [family.fixture.cast.instances.first],
          }
        : undefined;
      const selections = secondStream ? [selection, secondStream] : [selection];
      const { token } = await grantOf(family, selections);
      await observeLeg(page, async () => {
        const query = { limit: "2" };
        const first = await page.get(family, path, { token, query });
        const value = object(first.json).next_cursor;
        if (!isSessionList(first) || typeof value !== "string" || value.length === 0) {
          page.unresolved("an opening client list with a page cursor");
          return;
        }
        const cursor = value;
        const control = await page.get(family, path, { token, query: { ...query, cursor } });
        const firstIds = new Set(idsOf(first));
        if (!(isSessionList(control) && dataOf(control).length) || idsOf(control).some((id) => firstIds.has(id))) {
          page.unresolved("a same-context page cursor that reaches a subsequent page");
          return;
        }
        const mismatch = (what: string, request: Parameters<Observation["get"]>[2]) =>
          rejectReuse(page, family, path, what, request);
        await mismatch("under another order", { token, query: { ...query, cursor, order: "asc" } });
        await mismatch("with other fields", { token, query: { ...query, cursor, fields: "id" } });
        await mismatch("as a changes_since token", { token, query: { ...query, changes_since: cursor } });
        if (secondStream) {
          const relatedPage = await page.get(family, relatedPath, { token, query });
          if (isSessionList(relatedPage)) {
            await rejectReuse(page, family, relatedPath, "on another stream of the same grant", {
              token,
              query: { ...query, cursor },
            });
          } else {
            page.unresolved("A working records list on the other stream of the same grant");
          }
        }
        const other = await grantOf(family, selections);
        await mismatch("under another grant", { token: other.token, query: { ...query, cursor } });
        const owner = family.ownerToken;
        const ownerFirst = owner ? await page.get(family, path, { token: owner, query }) : undefined;
        const ownerCursor = object(ownerFirst?.json).next_cursor;
        if (owner && ownerFirst && isSessionList(ownerFirst) && typeof ownerCursor === "string") {
          const ownerControl = await page.get(family, path, { token: owner, query: { ...query, cursor: ownerCursor } });
          const ownerIds = new Set(idsOf(ownerFirst));
          if (
            isSessionList(ownerControl) &&
            dataOf(ownerControl).length &&
            idsOf(ownerControl).every((id) => !ownerIds.has(id))
          ) {
            await mismatch("under the owner's scope", { token: owner, query: { ...query, cursor } });
            await mismatch("by a client, from the owner's scope", { token, query: { ...query, cursor: ownerCursor } });
          }
        }
      });
      await observeLeg(sync, async () => {
        const query = { limit: "100" };
        const first = await sync.get(family, path, { token, query: { ...query, changes_since: "beginning" } });
        const resume = next(first);
        if (!isSessionList(first) || typeof resume !== "string" || resume.length === 0) {
          sync.unresolved("an opening client sync list with a terminal checkpoint");
          return;
        }
        const control = await sync.get(family, path, { token, query: { ...query, changes_since: resume } });
        if (!isSessionList(control) || typeof next(control) !== "string") {
          sync.unresolved("a same-context checkpoint that starts a subsequent changes_since session");
          return;
        }
        const mismatch = (what: string, request: Parameters<Observation["get"]>[2]) =>
          rejectReuse(sync, family, path, what, request);
        await mismatch("with other fields", { token, query: { ...query, changes_since: resume, fields: "id" } });
        await mismatch("as a page cursor", { token, query: { ...query, cursor: resume } });
        if (secondStream) {
          const relatedSession = await sync.get(family, relatedPath, {
            token,
            query: { ...query, changes_since: "beginning" },
          });
          if (isSessionList(relatedSession)) {
            await rejectReuse(sync, family, relatedPath, "on another stream of the same grant", {
              token,
              query: { ...query, changes_since: resume },
            });
          } else {
            sync.unresolved("A working sync session on the other stream of the same grant");
          }
        }
        const other = await grantOf(family, selections);
        await mismatch("under another grant", { token: other.token, query: { ...query, changes_since: resume } });
      });
      const streamExample = secondStream ? ", stream" : "";
      const pageOutcome = page.sampledOutcome(
        "RS-21a",
        `Page cursor reuse with changed order, fields, token space${streamExample}, and grant`
      );
      const syncOutcome = sync.sampledOutcome(
        "RS-21a",
        `Sync checkpoint reuse with changed fields, token space${streamExample}, and grant`
      );
      return {
        byRecord: {
          "RS-21a": worst(pageOutcome, syncOutcome),
          "8.L2247e": pageOutcome,
          "8.L2253a": syncOutcome,
          "8.L2253c": syncOutcome,
        },
      };
    }
  ),
  verdict: "per-record",
};

const SESSION_SHAPE_CASE = "RS-21b/session-order-expansion-and-opaque-tokens";
const tokenSample = (token: string) =>
  `The ${token} token, read raw and through percent, base64, base64url and hex decodings, checked for the fixture's record ids, a title and the instance handle (a short one only in readable form, including an exact id and decimal position), the stored created_at instants, and a numeric ${POSITION_NAMES.join(", ")} member.`;

interface ExpansionArm {
  readonly bearer: string;
  readonly name: string;
  readonly since: string;
}

/** Each arm asks both expansion parameters on a changes_since request; every one must be refused with invalid_request. */
/**
 * The relation the case asks to expand: the one the fixture declares expandable on the primary stream (from the
 * fixture's own seed, not from the product's reply). A fixture that declares none gets a relation name that no
 * declaration holds, which the refusal still has to cover (Core 2261: every token kind, whatever the relation).
 */
function expandableRelation(family: ResourcesFamily): string {
  const declared = family.fixture.streams.find(({ name }) => name === family.fixture.cast.streams.primary);
  const [first] = Array.isArray(declared?.expectedOwnerMetadata?.query.expand) ? declared.expectedOwnerMetadata.query.expand : [];
  const name = typeof first === "object" && first !== null ? (first as { name?: unknown }).name : undefined;
  return typeof name === "string" ? name : "folder";
}

async function refuseExpansion(
  family: ResourcesFamily,
  expansion: Observation,
  path: string,
  arms: readonly ExpansionArm[]
): Promise<void> {
  const relation = expandableRelation(family);
  for (const { name, bearer, since } of arms) {
    for (const query of [{ "expand[]": relation }, { [`expand_limit[${relation}]`]: "1" }]) {
      // biome-ignore lint/performance/noAwaitInLoops: keep each independent exchange in receipt order.
      const expanded = await expansion.get(family, path, { token: bearer, query: { changes_since: since, ...query } });
      const parameter = `${Object.keys(query).join("")} on ${name}`;
      if (isCursorExpired(expanded) || expanded.status >= 500) {
        expansion.unresolved(`A protocol decision for ${parameter}`);
        continue;
      }
      expansion.expectResponse(
        expanded,
        matchesResourceError(expanded, "invalid_request"),
        `${parameter} was refused.`,
        `${parameter} did not return invalid_request.`,
        `a reply to ${parameter}`
      );
    }
  }
}

// One exchange, four observations: the session's order decides RS-21b; its refusal of expand[] decides
// 8.12-27; the readable-position check on each token decides 4.4-1 and 4.4-3.
const sessionShape: FamilyCase<"resources"> = {
  ...defineCase(
    "session-order-expansion-and-opaque-tokens",
    ["RS-21b", "8.12-27", "4.4-1", "4.4-3"],
    async (family) => {
      const { instances, records, streams: names, titles } = family.fixture.cast;
      const sessionSeen = new Observation("A changes_since session", true);
      const expansion = new Observation("expand[] on a changes_since session", true);
      const syncToken = new Observation("next_changes_since of the session", true);
      const pageCursor = new Observation("next_cursor of a page", true);
      const { token } = await grantOf(family, [{ ...primaryGrant(family), fields: ["id", "title", "created_at"] }]);
      const session = await sessionSeen.get(family, `/streams/${names.primary}/records`, {
        token,
        query: { changes_since: "beginning", limit: "100" },
      });
      const recordsInOrder = dataOf(session);
      const tuples = recordsInOrder.flatMap(({ id, instance_id }) =>
        typeof id === "string" && typeof instance_id === "string" ? [{ key: id, instance: instance_id }] : []
      );
      if (
        isCursorExpired(session) ||
        isNonDecision(session.status) ||
        session.status >= 500 ||
        (isSessionList(session) && tuples.length === recordsInOrder.length && tuples.length < 2)
      ) {
        sessionSeen.unresolved("A decided changes_since list with at least two observable record-key tuples");
      } else {
        sessionSeen.expectResponse(
          session,
          isSessionList(session) &&
            tuples.length === recordsInOrder.length &&
            tuples.every((current, index) => {
              const prior = tuples[index - 1];
              return (
                !prior ||
                (compareCodePoints(prior.instance, current.instance) || compareCodePoints(prior.key, current.key)) >= 0
              );
            }),
          "The session followed descending instance and key order by Unicode code point.",
          "The session did not follow descending instance and key order.",
          "A protocol decision for the session order"
        );
      }
      // An explicit `order` on a changes_since session. Core 2220 defines `order` (`desc` default) with no exception for
      // `changes_since`; 2245 gives the session one key order and 2292 shows it descending by default; 2247 binds a page
      // cursor to `order` and to `changes_since` together, and 2600-21 names only `expand[]` as refused on a session.
      // So `order=desc`, the value the default already means, must be answered with the same descending session.
      // The direction `asc` gives a session is not stated and is not judged.
      const explicit = await sessionSeen.get(family, `/streams/${names.primary}/records`, {
        token,
        query: { changes_since: "beginning", limit: "100", order: "desc" },
      });
      const explicitRows = dataOf(explicit);
      if (isCursorExpired(explicit) || isNonDecision(explicit.status) || explicit.status >= 500) {
        sessionSeen.unresolved("A decided changes_since list for an explicit order=desc");
      } else {
        const explicitTuples = explicitRows.flatMap(({ id, instance_id }) =>
          typeof id === "string" && typeof instance_id === "string" ? [{ key: id, instance: instance_id }] : []
        );
        sessionSeen.expectResponse(
          explicit,
          isSessionList(explicit) &&
            explicitTuples.length === explicitRows.length &&
            explicitTuples.every((current, index) => {
              const prior = explicitTuples[index - 1];
              return (
                !prior ||
                (compareCodePoints(prior.instance, current.instance) || compareCodePoints(prior.key, current.key)) >= 0
              );
            }),
          "An explicit order=desc on a changes_since session was answered with the descending session.",
          `An explicit order=desc on a changes_since session was answered HTTP ${explicit.status} and not with the descending session.`,
          "A protocol decision for an explicit order on a session"
        );
      }
      const resume = next(session);
      // Core 8.12-27 refuses expand[] "for every token kind": the client's first session, the resume token the
      // store issued, and the owner's session each get both parameters; an arm with no token to ask is not run.
      const arms: readonly ExpansionArm[] = [
        { name: "a client session", bearer: token, since: "beginning" },
        ...(typeof resume === "string" ? [{ name: "an issued resume token", bearer: token, since: resume }] : []),
        ...(family.ownerToken ? [{ name: "an owner session", bearer: family.ownerToken, since: "beginning" }] : []),
      ];
      if (arms.length < 3) {
        expansion.unresolved(
          `A client session, an issued resume token and an owner session to refuse expand[] under (had ${arms
            .map(({ name }) => name)
            .join(", ")})`
        );
      }
      await refuseExpansion(family, expansion, `/streams/${names.primary}/records`, arms);
      const plain = await pageCursor.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "2" } });
      // The instants this store actually holds, read from what it returned: a bare year is not a disclosure.
      const stamps = [...dataOf(session), ...dataOf(plain)]
        .map((row) => object(row.data).created_at)
        .filter((at): at is string => typeof at === "string" && FULL_INSTANT.test(at) && !Number.isNaN(Date.parse(at)))
        .flatMap((at) => timeMarkers("created_at", at));
      const cursor = object(plain.json).next_cursor;
      // A token that was not issued is not an opaque one: it is judged on nothing, and the case says so.
      if (typeof resume === "string") {
        syncToken.adopt(sessionSeen, session);
        const decoded = tokenDisclosure(resume, stamps);
        const leaks = [
          ...carriedValues(resume, [
            records.shared,
            records.blobbed,
            records.deletable,
            titles.sharedFirst,
            instances.first,
          ]),
          ...(decoded ? [decoded] : []),
        ];
        syncToken.expect(
          leaks.length === 0 && !readableTokenPosition(resume),
          "next_changes_since carried no readable position or value.",
          "next_changes_since revealed readable position or value.",
          [session]
        );
      } else {
        syncToken.unresolved(`A next_changes_since issued to the client (the session answered ${answered(session)})`);
      }
      if (typeof cursor === "string") {
        const decoded = tokenDisclosure(cursor, stamps);
        const leaks = [
          ...carriedValues(cursor, [
            records.shared,
            records.blobbed,
            records.deletable,
            titles.sharedFirst,
            instances.first,
          ]),
          ...(decoded ? [decoded] : []),
        ];
        pageCursor.expect(
          leaks.length === 0 && !readableTokenPosition(cursor),
          "next_cursor carried no readable position or value.",
          "next_cursor revealed readable position or value.",
          [plain]
        );
      } else {
        pageCursor.unresolved(`A next_cursor issued to the client (the page answered ${answered(plain)})`);
      }
      const expansionOutcome = expansion.outcome();
      // Core 294 forbids any readable position, time or value; the check reads only the markers it knows.
      const syncOutcome = syncToken.sampledOutcome(SESSION_SHAPE_CASE, tokenSample("next_changes_since"));
      const cursorOutcome = pageCursor.sampledOutcome(SESSION_SHAPE_CASE, tokenSample("next_cursor"));
      return {
        byRecord: {
          "RS-21b": worst(sessionSeen.outcome(), expansionOutcome),
          "8.12-27": expansionOutcome,
          "4.4-1": syncOutcome,
          "4.4-3": cursorOutcome,
        },
      };
    }
  ),
  verdict: "per-record",
};

export const SYNC_CASES: readonly FamilyCase<"resources">[] = [
  delta,
  lateInsert,
  terminalOnly,
  tombstones,
  ownerTombstones,
  binding,
  sessionShape,
];
