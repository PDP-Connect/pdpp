// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 3: incremental sync, tombstones, session order and continuation tokens.

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { timeMarkers, tokenDisclosure } from "./record-continuation.ts";
import { dataOf, defineCase, errorOf, grantOf, idsOf, input, Observation, object } from "./resource-family-kit.ts";

const primaryGrant = (family: ResourcesFamily) =>
  ({
    name: family.fixture.cast.streams.primary,
    fields: ["id", "title"],
    instanceIds: [family.fixture.cast.instances.first],
  }) as const;
const FULL_INSTANT = /^\d{4}-\d{2}-\d{2}T/u;
const next = (response: { json?: unknown }) => object(response.json).next_changes_since;
/** What a page answered, for a failure message: the status and the error code when there is one. */
const answered = (response: PdppResponse) =>
  `${response.status}${errorOf(response).code ? ` ${String(errorOf(response).code)}` : ""}`;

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
  const resume = next(first);
  if (typeof resume !== "string") {
    seen.expect(
      false,
      "",
      `The first sync page (changes_since=beginning) returned ${answered(first)} and carried no next_changes_since to resume from.`
    );
    return seen.outcome();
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
  seen.expect(
    second.status === 200,
    "The resumed session returned 200.",
    `The resumed session returned ${second.status}.`
  );
  seen.expect(
    ids.includes(`${instances.first}/${records.shared}`),
    "A record whose projection changed was returned.",
    "A record whose projection changed was not returned."
  );
  seen.expect(
    ids.includes(`${instances.first}/${records.added}`),
    "A newly visible record was returned.",
    "A newly visible record was not returned."
  );
  seen.expect(
    ids.includes(`${instances.first}/${records.deletable}`),
    "The deleted record appeared as a tombstone.",
    "The deleted record did not appear."
  );
  seen.expect(
    !ids.includes(`${instances.first}/${records.blobbed}`),
    "A record visible at both horizons with an unchanged projection was omitted.",
    "A record visible at both horizons whose projection did not change was returned again."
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
  const owner = input(family.ownerToken, "Owner token for the store");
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
  const shape = clientTombstoneShape(gone[0] ?? {});
  seen.expect(
    shape === CLIENT_TOMBSTONE,
    "The client tombstone carried only object, id, instance_id, stream and deleted.",
    `The client tombstone carried ${shape}.`
  );
  const ownerSession = await seen.get(family, `/streams/${names.primary}/records`, {
    token: owner,
    query: { changes_since: "beginning", limit: "100" },
  });
  const ownerResume = next(ownerSession);
  seen.expect(
    typeof ownerResume === "string",
    "The owner session returned a token.",
    "The owner session carried no next_changes_since."
  );
  return seen.outcome();
});

const ownerTombstones: FamilyCase<"resources"> = {
  ...defineCase("owner-tombstones-say-why", ["RS-20d", "RS-20c"], async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const owned = new Observation("Owner tombstones");
    const clients = new Observation("Client tombstones after an owner removal");
    const write = input(family.controls?.write, "A control that changes the store's records");
    const owner = input(family.ownerToken, "Owner token for the store");
    const { token } = await grantOf(family, [primaryGrant(family)]);
    const path = `/streams/${names.primary}/records`;
    const sync = (observation: Observation, bearer: string, since: string) =>
      observation.get(family, path, { token: bearer, query: { changes_since: since, limit: "100" } });
    // Both readers see the record before the owner removes it, so each tombstone is the removal of a record they saw.
    const ownerFirst = await sync(owned, owner, "beginning");
    const clientFirst = await sync(clients, token, "beginning");
    const ownerResume = next(ownerFirst);
    const clientResume = next(clientFirst);
    await write({ kind: "remove", stream: names.primary, instanceId: instances.first, id: records.deletable });
    if (typeof ownerResume === "string") {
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
    } else {
      owned.expect(
        false,
        "",
        `The owner's first sync page (changes_since=beginning) returned ${answered(ownerFirst)} and carried no next_changes_since to resume from.`
      );
    }
    if (typeof clientResume === "string") {
      const second = await sync(clients, token, clientResume);
      const gone = dataOf(second).find((row) => row.deleted === true && row.id === records.deletable);
      clients.expect(
        gone !== undefined && clientTombstoneShape(gone) === CLIENT_TOMBSTONE,
        "The client tombstone of the removed record carried only object, id, instance_id, stream and deleted.",
        gone
          ? `The client tombstone carried ${clientTombstoneShape(gone)}, not the client shape (${CLIENT_TOMBSTONE}).`
          : `The client session served no tombstone for ${records.deletable} after the owner removed it.`
      );
    } else {
      clients.expect(
        false,
        "",
        `The client's first sync page (changes_since=beginning) returned ${answered(clientFirst)} and carried no next_changes_since to resume from.`
      );
    }
    return { byRecord: { "RS-20d": owned.outcome(), "RS-20c": clients.outcome() } };
  }),
  verdict: "per-record",
};

const binding = defineCase("tokens-bind-to-their-query-context", ["RS-21a"], async (family) => {
  const { streams: names } = family.fixture.cast;
  const seen = new Observation("Reusing continuation tokens");
  const path = `/streams/${names.primary}/records`;
  const selection = { ...primaryGrant(family), fields: ["id", "title", "created_at"] };
  const { token } = await grantOf(family, [selection]);
  const refused = (response: PdppResponse) => response.status === 400 && errorOf(response).code === "invalid_cursor";
  /** One request that differs from the token's issuing context in exactly one dimension, and must be refused. */
  const mismatch = async (what: string, request: Parameters<typeof seen.get>[2]) => {
    const response = await seen.get(family, path, request);
    seen.expect(
      refused(response),
      `A token reused ${what} was refused as invalid_cursor.`,
      `A token reused ${what} returned ${answered(response)}, not 400 invalid_cursor.`
    );
  };
  const firstPage = await seen.get(family, path, { token, query: { limit: "2" } });
  const cursor = object(firstPage.json).next_cursor;
  if (typeof cursor === "string") {
    // The control: the same context continues, so a refusal below is a decision about the changed dimension.
    const same = await seen.get(family, path, { token, query: { limit: "2", cursor } });
    seen.expect(
      same.status === 200 && dataOf(same).length > 0,
      "The same page cursor in the same context continued the list.",
      `The same page cursor in its own context returned ${answered(same)}, so a refusal of a changed context shows nothing.`
    );
    await mismatch("under another order", { token, query: { limit: "2", cursor, order: "asc" } });
    await mismatch("with other fields", { token, query: { limit: "2", cursor, fields: "id" } });
    await mismatch("as a changes_since token", { token, query: { limit: "2", changes_since: cursor } });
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
    seen.expect(false, "", "The first page carried no next_cursor.");
  }
  const session = await seen.get(family, path, { token, query: { changes_since: "beginning", limit: "100" } });
  const resume = next(session);
  if (typeof resume === "string") {
    const same = await seen.get(family, path, { token, query: { changes_since: resume, limit: "100" } });
    seen.expect(
      same.status === 200,
      "The same changes_since token in the same context continued the session.",
      `The same changes_since token in its own context returned ${answered(same)}, so a refusal of a changed context shows nothing.`
    );
    await mismatch("with other fields", { token, query: { changes_since: resume, fields: "id", limit: "100" } });
    await mismatch("as a page cursor", { token, query: { cursor: resume, limit: "100" } });
    const other = await grantOf(family, [selection]);
    await mismatch("under another grant", { token: other.token, query: { changes_since: resume, limit: "100" } });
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
  const order = idsOf(session).join(" ");
  const expected = idsOf(session).slice().sort().reverse().join(" ");
  seen.expect(order === expected, "The session followed key order, descending.", `The session order was ${order}.`);
  const expanded = await seen.get(family, `/streams/${names.primary}/records`, {
    token,
    query: { changes_since: "beginning", "expand[]": "folder" },
  });
  seen.expect(
    expanded.status === 400,
    "expand[] on changes_since was refused.",
    `expand[] on changes_since returned ${expanded.status}.`
  );
  const resume = String(next(session));
  const plain = await seen.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "2" } });
  // The instants this store actually holds, read from what it returned: a bare year is not a disclosure.
  const stamps = [...dataOf(session), ...dataOf(plain)]
    .map((row) => object(row.data).created_at)
    .filter((at): at is string => typeof at === "string" && FULL_INSTANT.test(at) && !Number.isNaN(Date.parse(at)))
    .flatMap((at) => timeMarkers("created_at", at));
  const cursor = String(object(plain.json).next_cursor);
  for (const [name, value] of [
    ["next_changes_since", resume],
    ["next_cursor", cursor],
  ] as const) {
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
