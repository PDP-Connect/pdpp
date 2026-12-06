// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 3: incremental sync, tombstones, session order and continuation tokens.

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { expansionValidationUnavailable } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { timeMarkers, tokenDisclosure } from "./record-continuation.ts";
import {
  dataOf,
  defineCase,
  errorOf,
  grantOf,
  idsOf,
  input,
  Observation,
  object,
  resourceDecision,
} from "./resource-family-kit.ts";

const primaryGrant = (family: ResourcesFamily) =>
  ({
    name: family.fixture.cast.streams.primary,
    fields: ["id", "title"],
    instanceIds: [family.fixture.cast.instances.first],
  }) as const;
const FULL_INSTANT = /^\d{4}-\d{2}-\d{2}T/u;
const next = (response: { json?: unknown }) => object(response.json).next_changes_since;
/** Only typed HTTP status belongs in the public diagnostic. */
const answered = (response: PdppResponse) => response.status;

/** The members a client tombstone carries, sorted, as one string. */
const clientTombstoneShape = (row: Record<string, unknown>) =>
  Object.keys(row)
    .sort((a, b) => Number(a > b) - Number(a < b))
    .join(",");
const CLIENT_TOMBSTONE = "deleted,id,instance_id,object,stream";

const delta = defineCase("session-returns-only-changes-in-the-projection", ["RS-7b"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Incremental sync after owner and store changes");
  const write = input(family.controls?.write, "A control that changes the store's records");
  const { token } = await grantOf(family, [primaryGrant(family)]);
  const first = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { changes_since: "beginning", limit: "100" },
  });
  const opening = new Set(idsOf(first));
  const resume = next(first);
  if (
    first.status !== 200 ||
    typeof resume !== "string" ||
    ![records.shared, records.blobbed, records.deletable].every((id) => opening.has(`${instances.first}/${id}`)) ||
    opening.has(`${instances.first}/${records.added}`)
  ) {
    return seen.unobservable("A decoded opening sync page with the expected seeded records and a resume token.");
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
  const ids = idsOf(second);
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
    return seen.outcome();
  }
  const changed = dataOf(second);
  const expected = new Set([records.shared, records.added, records.deletable].map((id) => `${instances.first}/${id}`));
  seen.expect(
    ids.length === expected.size && new Set(ids).size === expected.size && ids.every((id) => expected.has(id)),
    "The resumed session returned exactly the three changed records.",
    "The resumed session omitted a changed record or returned an extra or repeated record."
  );
  const shared = changed.find((row) => row.instance_id === instances.first && row.id === records.shared);
  const added = changed.find((row) => row.instance_id === instances.first && row.id === records.added);
  const deleted = changed.find((row) => row.instance_id === instances.first && row.id === records.deletable);
  seen.expect(
    object(shared?.data).title === "Alpha again" &&
      shared?.deleted !== true &&
      object(added?.data).title === "Seventh" &&
      added?.deleted !== true &&
      deleted?.deleted === true,
    "Both live projections contained their committed titles and the deleted record was a tombstone.",
    "A live projection differed from the committed fixture, or the deleted record was not a tombstone."
  );
  return seen.outcome();
});

const terminalOnly = defineCase("continuation-token-on-the-terminal-page-only", ["RS-8"], async (family) => {
  const { streams: names } = family.fixture.cast;
  const seen = new Observation("Pages of a changes_since session");
  const { token } = await grantOf(family, [primaryGrant(family)]);
  let cursor: string | undefined;
  let pages = 0;
  for (; pages < 10; pages += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
    const page = await seen.get(family, `/streams/${names.primary}/records`, {
      token,
      query: { changes_since: "beginning", limit: "2", ...(cursor ? { cursor } : {}) },
    });
    const more = object(page.json).has_more === true;
    seen.expect(
      more ? next(page) === undefined : typeof next(page) === "string",
      `Page ${pages + 1} ${more ? "carried no next_changes_since" : "was terminal and carried next_changes_since"}.`,
      `Page ${pages + 1} ${more ? "was not terminal but carried next_changes_since" : `was terminal but carried no next_changes_since (it answered ${answered(page)})`}.`
    );
    const nextCursor = object(page.json).next_cursor;
    if (!more || typeof nextCursor !== "string") {
      break;
    }
    cursor = nextCursor;
  }
  seen.expect(
    pages >= 1,
    "The session took more than one page.",
    "The session fit on one page, so no non-terminal page was observed."
  );
  return seen.outcome();
});

const tombstones = defineCase("tombstones-for-removed-records-only", ["RS-20c"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Tombstones in a changes_since session");
  const write = input(family.controls?.write, "A control that changes the store's records");
  const { token } = await grantOf(family, [primaryGrant(family)]);
  const first = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { changes_since: "beginning", limit: "100" },
  });
  const resume = next(first);
  if (typeof resume !== "string") {
    seen.expect(
      false,
      "",
      `The first sync page (changes_since=beginning) returned ${answered(first)} and carried no next_changes_since.`
    );
    return seen.outcome();
  }
  await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.deletable });
  const second = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { changes_since: resume, limit: "100" },
  });
  const gone = dataOf(second).filter((row) => row.deleted === true);
  seen.expect(
    gone.length === 1 && gone[0]?.id === records.deletable,
    "Exactly the deleted record produced a tombstone.",
    `The session carried ${gone.length} tombstones.`
  );
  // Every tombstone is judged: a second one that carries an owner-only member must not hide behind a clean first.
  for (const row of gone) {
    const shape = clientTombstoneShape(row);
    seen.expect(
      shape === CLIENT_TOMBSTONE,
      "The client tombstone carried only object, id, instance_id, stream and deleted.",
      `The client tombstone carried ${shape}.`
    );
  }
  // The owner's own session is a courtesy check: a store without an owner token is judged on the client's tombstones alone.
  if (family.ownerToken) {
    const ownerSession = await seen.get(family, `/streams/${names.primary}/records`, {
      token: family.ownerToken,
      query: { changes_since: "beginning", limit: "100" },
    });
    seen.expect(
      typeof next(ownerSession) === "string",
      "The owner session returned a token.",
      "The owner session carried no next_changes_since."
    );
  }
  return seen.outcome();
});

const ownerTombstones: FamilyCase<"resources"> = {
  ...defineCase("owner-tombstones-say-why", ["RS-20d", "RS-20c"], async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const owned = new Observation("Owner tombstones");
    const clients = new Observation("Client tombstones after an owner removal");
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
    if (owner && typeof ownerResume === "string") {
      const second = await sync(owned, owner, ownerResume);
      const gone = dataOf(second).find((row) => row.deleted === true);
      owned.expect(
        gone?.removal === "deleted",
        "The owner tombstone named the removal as deleted.",
        `The owner tombstone's removal was ${String(gone?.removal)}.`
      );
      owned.expect(
        typeof gone?.deleted_at === "string" && typeof gone?.emitted_at === "string",
        "A deletion carried deleted_at and emitted_at.",
        "A deletion did not carry deleted_at and emitted_at."
      );
    } else if (ownerFirst) {
      owned.expect(
        false,
        "",
        `The owner's first sync page (changes_since=beginning) returned ${answered(ownerFirst)} and carried no next_changes_since to resume from.`
      );
    }
    if (typeof clientResume === "string") {
      const second = await sync(clients, token, clientResume);
      const served = dataOf(second).filter((row) => row.deleted === true && row.id === records.deletable);
      clients.expect(
        served.length > 0,
        "The client session served a tombstone of the removed record.",
        `The client session served no tombstone for ${records.deletable} after the owner removed it.`
      );
      // Every tombstone of the removed record is judged, not the first one served.
      for (const row of served) {
        clients.expect(
          clientTombstoneShape(row) === CLIENT_TOMBSTONE,
          "The client tombstone of the removed record carried only object, id, instance_id, stream and deleted.",
          `The client tombstone carried ${clientTombstoneShape(row)}, not the client shape (${CLIENT_TOMBSTONE}).`
        );
      }
    } else {
      clients.expect(
        false,
        "",
        `The client's first sync page (changes_since=beginning) returned ${answered(clientFirst)} and carried no next_changes_since to resume from.`
      );
    }
    const ownerOutcome: AssertionOutcome = owner
      ? owned.outcome()
      : { outcome: "not-verified", missingInput: "Owner token for the store" };
    return { byRecord: { "RS-20d": ownerOutcome, "RS-20c": clients.outcome() } };
  }),
  verdict: "per-record",
};

// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Keep independent cursor and sync decisions in one ordered Observation.
const binding = defineCase("tokens-bind-to-their-query-context", ["RS-21a"], async (family) => {
  const { streams: names } = family.fixture.cast;
  const seen = new Observation("Reusing continuation tokens");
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
        ? { decision: "decoded", matches }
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
});

const sessionShape = defineCase("session-order-expansion-and-opaque-tokens", ["RS-21b", "RS-21a"], async (family) => {
  const { instances, records, streams: names, titles } = family.fixture.cast;
  const seen = new Observation("A changes_since session");
  const { token } = await grantOf(family, [{ ...primaryGrant(family), fields: ["id", "title", "created_at"] }]);
  const session = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { changes_since: "beginning", limit: "100" },
  });
  // The order is judged on a decoded list that holds records; an empty or undecodable answer orders nothing.
  const listed = idsOf(session);
  const order = listed.join(" ");
  const expected = listed.slice().sort().reverse().join(" ");
  seen.expectResponse(
    session,
    session.status === 200 && listed.length > 0 && order === expected,
    "The session followed key order, descending.",
    "The session was empty or did not follow descending key order.",
    "A protocol decision for the session resource-server reply"
  );
  const expansionProbe = async (parameter: string, value: string) => {
    const expanded = await seen.get(family, `/streams/${names.primary}/records`, {
      token,
      query: { changes_since: "beginning", [parameter]: value },
    });
    const missingInput = "A working sync credential and a decoded expansion decision.";
    seen.expectDecision(
      expansionValidationUnavailable(expanded.status)
        ? { decision: "non-decision", missingInput }
        : resourceDecision(
            expanded,
            () => expanded.status === 400 && errorOf(expanded).code === "invalid_request",
            missingInput,
            expanded.status === 200 && Array.isArray(object(expanded.json).data)
          ),
      `${parameter} on changes_since was refused.`,
      `${parameter} on changes_since returned ${expanded.status} instead of the required refusal.`
    );
  };
  await expansionProbe("expand[]", "folder");
  await expansionProbe("expand_limit[folder]", "1");
  const resume = next(session);
  const plain = await seen.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "2" } });
  // The instants this store actually holds, read from what it returned: a bare year is not a disclosure.
  const stamps = [...dataOf(session), ...dataOf(plain)]
    .map((row) => object(row.data).created_at)
    .filter((at): at is string => typeof at === "string" && FULL_INSTANT.test(at) && !Number.isNaN(Date.parse(at)))
    .flatMap((at) => timeMarkers("created_at", at));
  const cursor = object(plain.json).next_cursor;
  const absent: string[] = [];
  for (const [name, value] of [
    ["next_changes_since", resume],
    ["next_cursor", cursor],
  ] as const) {
    // A token that was not issued is not an opaque one: it is judged on nothing, and the case says so.
    if (typeof value !== "string") {
      absent.push(name);
      continue;
    }
    const decoded = tokenDisclosure(value, stamps);
    const leaks = [
      ...[records.shared, records.blobbed, records.deletable, titles.sharedFirst, instances.first].filter((word) =>
        value.includes(word)
      ),
      ...(decoded ? [decoded] : []),
    ];
    seen.expect(
      leaks.length === 0,
      `${name} carried no readable position or value.`,
      `${name} revealed ${leaks.join(", ")}.`
    );
  }
  if (absent.length > 0) {
    return seen.unobservable(
      `A ${absent.join(" and a ")} issued to the client (the sessions answered ${answered(session)} and ${answered(plain)})`
    );
  }
  return seen.outcome();
});

export const SYNC_CASES: readonly FamilyCase<"resources">[] = [
  delta,
  terminalOnly,
  tombstones,
  ownerTombstones,
  binding,
  sessionShape,
];
