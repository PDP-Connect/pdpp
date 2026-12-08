// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 3: incremental sync, tombstones, session order and continuation tokens.

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { timeMarkers, tokenDisclosure } from "./record-continuation.ts";
import { lateInsert } from "./resource-family-horizon.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  errorOf,
  grantOf,
  idsOf,
  input,
  Observation,
  object,
  resourceDecision,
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
      const write = input(family.controls?.write, "A control that changes the store's records");
      const { token } = await grantOf(family, [primaryGrant(family)]);
      const first = await seen.get(family, `/streams/${names.primary}/records`, {
        token,
        query: { changes_since: "beginning", limit: "100" },
      });
      const resume = next(first);
      if (first.status !== 200 || typeof resume !== "string" || resume.length === 0) {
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
      const matching = (id: string) =>
        recordsInDelta.filter((row) => row.id === id && row.instance_id === instances.first);
      const liveWithTitle = (id: string, title: string) => {
        const [row] = matching(id);
        return matching(id).length === 1 && row?.deleted !== true && object(row?.data).title === title;
      };
      const decodedSession =
        second.status === 200 &&
        Array.isArray(object(second.json).data) &&
        typeof object(second.json).has_more === "boolean";
      if (!decodedSession) {
        seen.expectDecision(
          resourceDecision(second, () => false, "decoded resumed session"),
          "Resumed session.",
          "The resumed session returned a decoded refusal."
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
      unchanged.expect(
        !ids.includes(`${instances.first}/${records.blobbed}`),
        "A record visible at both horizons with an unchanged projection was omitted.",
        "A record visible at both horizons whose projection did not change was returned again.",
        [second]
      );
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

const terminalOnly: FamilyCase<"resources"> = {
  ...defineCase(
    "continuation-token-on-the-terminal-page-only",
    ["RS-8", "4.4-14", "8.12-19", "4.4-15"],
    async (family) => {
      const { streams: names } = family.fixture.cast;
      const paging = new Observation("Pages of a changes_since session", true);
      const terminal = new Observation("Terminal page of a changes_since session", true);
      const interim = new Observation("Non-terminal page of a changes_since session", true);
      const { token } = await grantOf(family, [primaryGrant(family)]);
      let cursor: string | undefined;
      let sawTerminal = false;
      let sawInterim = false;
      for (let pages = 0; pages < 10; pages += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
        const page = await paging.get(family, `/streams/${names.primary}/records`, {
          token,
          query: { changes_since: "beginning", limit: "2", ...(cursor ? { cursor } : {}) },
        });
        const body = object(page.json);
        if (
          page.status !== 200 ||
          body.object !== "list" ||
          !Array.isArray(body.data) ||
          typeof body.has_more !== "boolean"
        ) {
          break;
        }
        const more = body.has_more;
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
          sawTerminal = true;
          terminal.adopt(paging, page);
          const checkpoint = next(page);
          terminal.expect(
            typeof checkpoint === "string" && checkpoint.length > 0,
            `Page ${pages + 1} was terminal and carried next_changes_since.`,
            `Page ${pages + 1} was terminal but carried no next_changes_since.`,
            [page]
          );
        }
        const nextCursor = object(page.json).next_cursor;
        if (!more || typeof nextCursor !== "string") {
          break;
        }
        cursor = nextCursor;
      }
      if (!sawTerminal) {
        terminal.unresolved("the terminal page of the session");
      }
      if (!sawInterim) {
        interim.unresolved("a non-terminal page of the session (the session fit on one page)");
      }
      const ending = terminal.outcome();
      const continuing = interim.outcome();
      return {
        byRecord: {
          "RS-8": worst(ending, continuing),
          "4.4-14": ending,
          "8.12-19": ending,
          "4.4-15": continuing,
        },
      };
    }
  ),
  verdict: "per-record",
};

const tombstones = defineCase("tombstones-for-removed-records-only", ["RS-20c", "RS-20a"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Tombstones in a changes_since session", true);
  const write = input(family.controls?.write, "A control that changes the store's records");
  const { token } = await grantOf(family, [primaryGrant(family)]);
  const first = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { changes_since: "beginning", limit: "100" },
  });
  const resume = next(first);
  if (first.status !== 200 || typeof resume !== "string" || resume.length === 0) {
    seen.unresolved("A successful opening client sync page with a terminal checkpoint before deletion");
    return seen.outcome();
  }
  await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.deletable });
  const second = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { changes_since: resume, limit: "100" },
  });
  const gone = dataOf(second).filter((row) => row.deleted === true);
  seen.expectResponse(
    second,
    second.status === 200 &&
      gone.length === 1 &&
      gone[0]?.id === records.deletable &&
      gone[0].instance_id === instances.first &&
      gone[0].stream === names.primary &&
      gone[0].object === "record" &&
      clientTombstoneShape(gone[0]) === CLIENT_TOMBSTONE,
    "Exactly the deleted record produced a client tombstone with the required members and record identity.",
    "The resumed session did not carry exactly one correctly shaped client tombstone for the deleted fixture record.",
    "A resource response to the resumed client sync"
  );
  return seen.outcome();
});

const ownerTombstones: FamilyCase<"resources"> = {
  ...defineCase("owner-tombstones-say-why", ["RS-20d", "RS-20c"], async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const owned = new Observation("Owner tombstones", true);
    const clients = new Observation("Client tombstones after an owner removal", true);
    const write = input(family.controls?.write, "A control that changes the store's records");
    // The client's tombstone is observed through its own grant and the write control, so a store that
    // names no owner token leaves only the owner's tombstone (RS-20d) unobserved.
    const owner = family.ownerToken;
    const { token } = await grantOf(family, [primaryGrant(family)]);
    const path = `/streams/${names.primary}/records`;
    const sync = (observation: Observation, bearer: string, since: string) =>
      observation.get(family, path, { token: bearer, query: { changes_since: since, limit: "100" } });
    // Both readers see the record before the owner removes it, so each tombstone is the removal of a record they saw.
    const ownerFirst = owner ? await sync(owned, owner, "beginning") : undefined;
    const clientFirst = await sync(clients, token, "beginning");
    const ownerResume = next(ownerFirst ?? {});
    const clientResume = next(clientFirst);
    await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.deletable });
    if (owner && ownerFirst?.status === 200 && typeof ownerResume === "string" && ownerResume.length > 0) {
      const second = await sync(owned, owner, ownerResume);
      const gone = dataOf(second).find((row) => row.deleted === true);
      owned.expect(
        gone?.removal === "deleted",
        "The owner tombstone named the removal as deleted.",
        "The owner tombstone did not name the required removal reason.",
        second.status === 200 && Array.isArray(object(second.json).data) ? [second] : []
      );
      owned.expect(
        typeof gone?.deleted_at === "string" && typeof gone?.emitted_at === "string",
        "A deletion carried deleted_at and emitted_at.",
        "A deletion did not carry deleted_at and emitted_at."
      );
    } else if (ownerFirst) {
      owned.unresolved("A successful opening owner sync page with a terminal checkpoint before deletion");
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
            row.instance_id === instances.first &&
            row.stream === names.primary,
          "The client tombstone of the removed record carried only object, id, instance_id, stream and deleted.",
          "The client tombstone carried unexpected members."
        );
      }
    } else {
      clients.unresolved("A successful opening client sync page with a terminal checkpoint before deletion");
    }
    const ownerOutcome: AssertionOutcome = owner
      ? owned.outcome()
      : { outcome: "not-verified", missingInput: "Owner token for the store" };
    return { byRecord: { "RS-20d": ownerOutcome, "RS-20c": clients.outcome() } };
  }),
  verdict: "per-record",
};

const binding = defineCase(
  "tokens-bind-to-their-query-context",
  ["RS-21a", "8.L2247e", "8.L2253c", "8.L2253a"],
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Keep independent cursor and sync decisions in one ordered Observation.
  async (family) => {
    const { streams: names } = family.fixture.cast;
    const seen = new Observation("Reusing continuation tokens", true);
    const path = `/streams/${names.primary}/records`;
    const selection = { ...primaryGrant(family), fields: ["id", "title", "created_at"] };
    const { token } = await grantOf(family, [selection]);
    /** Only attributable list/error replies may decide comparisons. */
    const isList = (response: PdppResponse) =>
      response.status === 200 &&
      Array.isArray(object(response.json).data) &&
      typeof object(response.json).has_more === "boolean";
    const isError = (response: PdppResponse) =>
      response.status >= 400 &&
      response.status < 500 &&
      ![408, 429].includes(response.status) &&
      typeof errorOf(response).code === "string" &&
      typeof errorOf(response).type === "string";
    const compare = (response: PdppResponse, matches: boolean, label: string) =>
      seen.expectDecision(
        isList(response) || isError(response)
          ? { decision: "decoded", matches, reply: response }
          : { decision: "missing", missingInput: `a decoded ${label} reply` },
        `The ${label} matched its protocol requirement.`,
        `The decoded ${label} contradicted its protocol requirement.`
      );
    const mismatch = async (what: string, request: Parameters<typeof seen.get>[2]) => {
      const response = await seen.get(family, path, request);
      compare(response, response.status === 400 && errorOf(response).code === "invalid_cursor", `token reused ${what}`);
    };
    const firstPage = await seen.get(family, path, { token, query: { limit: "2" } });
    const cursor = object(firstPage.json).next_cursor;
    if (typeof cursor === "string") {
      // The control: the same context continues, so a refusal below is a decision about the changed dimension.
      const same = await seen.get(family, path, { token, query: { limit: "2", cursor } });
      // A continuation is a decoded list that goes on from the first page, not an empty page or a repeat of it.
      const firstIds = new Set(idsOf(firstPage));
      const continued = isList(same) && dataOf(same).length > 0 && idsOf(same).every((id) => !firstIds.has(id));
      compare(same, continued, "same-context page continuation");
      if (!continued) {
        return seen.outcome();
      }
      await mismatch("under another order", { token, query: { limit: "2", cursor, order: "asc" } });
      await mismatch("with other fields", { token, query: { limit: "2", cursor, fields: "id" } });
      await mismatch("as a changes_since token", { token, query: { limit: "2", changes_since: cursor } });
      if (seen.failed) {
        return seen.outcome();
      }
      const other = await grantOf(family, [selection]);
      await mismatch("under another grant", { token: other.token, query: { limit: "2", cursor } });
      // The owner scope is judged only where the owner can read the list at all; that is RS-13's subject.
      const ownerPage = family.ownerToken
        ? await seen.get(family, path, { token: family.ownerToken, query: { limit: "2" } })
        : undefined;
      const ownerCursor = object(ownerPage?.json).next_cursor;
      if (family.ownerToken && ownerPage?.status === 200 && typeof ownerCursor === "string") {
        await mismatch("under the owner's scope", { token: family.ownerToken, query: { limit: "2", cursor } });
        await mismatch("by a client, from the owner's scope", { token, query: { limit: "2", cursor: ownerCursor } });
      }
    } else {
      if (!isList(firstPage)) {
        return seen.unobservable("a decoded opening client page");
      }
      seen.expect(false, "", "The decoded first page carried no next_cursor.");
    }
    const session = await seen.get(family, path, { token, query: { changes_since: "beginning", limit: "100" } });
    const resume = next(session);
    if (typeof resume === "string") {
      const same = await seen.get(family, path, { token, query: { changes_since: resume, limit: "100" } });
      // A continued session is a decoded list that ends in a checkpoint of its own; a bare 200 shows neither.
      const continued = isList(same) && typeof next(same) === "string";
      compare(same, continued, "same-context sync continuation");
      if (!continued) {
        return seen.outcome();
      }
      await mismatch("with other fields", { token, query: { changes_since: resume, fields: "id", limit: "100" } });
      await mismatch("as a page cursor", { token, query: { cursor: resume, limit: "100" } });
      if (seen.failed) {
        return seen.outcome();
      }
      const other = await grantOf(family, [selection]);
      await mismatch("under another grant", { token: other.token, query: { changes_since: resume, limit: "100" } });
    } else {
      // No sync token to reuse: what was seen on the page cursors stands, and otherwise the sync binding is unobserved.
      return seen.unobservable(
        `A first changes_since page that carries next_changes_since (the first sync page returned ${answered(session)})`
      );
    }
    return seen.outcome();
  }
);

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
      // The order is judged on a decoded list that holds records; an empty or undecodable answer orders nothing.
      const listed = idsOf(session);
      const order = listed.join(" ");
      const expected = listed.slice().sort().reverse().join(" ");
      sessionSeen.expectResponse(
        session,
        session.status === 200 && listed.length > 0 && order === expected,
        "The session followed key order, descending.",
        `The session order was ${order || `empty (${answered(session)})`}.`,
        "A protocol decision for the session resource-server reply"
      );
      const expanded = await expansion.get(family, `/streams/${names.primary}/records`, {
        token,
        query: { changes_since: "beginning", "expand[]": "folder" },
      });
      expansion.expectDecision(
        resourceDecision(
          expanded,
          () =>
            expanded.status === 400 &&
            errorOf(expanded).code === "invalid_request" &&
            errorOf(expanded).type === "invalid_request_error",
          "decoded expansion refusal or returned session",
          decodedListReply(expanded)
        ),
        "expand[] on changes_since was refused.",
        `expand[] on changes_since returned ${expanded.status}.`
      );
      const resume = next(session);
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
          ...[records.shared, records.blobbed, records.deletable, titles.sharedFirst, instances.first].filter((word) =>
            resume.includes(word)
          ),
          ...(decoded ? [decoded] : []),
        ];
        syncToken.expect(
          leaks.length === 0,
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
          ...[records.shared, records.blobbed, records.deletable, titles.sharedFirst, instances.first].filter((word) =>
            cursor.includes(word)
          ),
          ...(decoded ? [decoded] : []),
        ];
        pageCursor.expect(
          leaks.length === 0,
          "next_cursor carried no readable position or value.",
          "next_cursor revealed readable position or value.",
          [plain]
        );
      } else {
        pageCursor.unresolved(`A next_cursor issued to the client (the page answered ${answered(plain)})`);
      }
      const expansionOutcome = expansion.outcome();
      const syncOutcome = syncToken.outcome();
      const cursorOutcome = pageCursor.outcome();
      return {
        byRecord: {
          "RS-21b": worst(sessionSeen.outcome(), expansionOutcome, syncOutcome, cursorOutcome),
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
