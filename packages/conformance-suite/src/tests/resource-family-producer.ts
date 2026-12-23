// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { established, needed } from "../harness/case-stop.ts";
import type { ResourceGrant, ResourcesFamily } from "../harness/families/resources.ts";
import { RESOURCE_PROBE_HEADER } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isCursorExpired, request } from "../harness/http.ts";
import type { FixtureRecordWrite } from "../harness/record-operator-fixture.ts";
import { reason } from "../report/verdict.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  errorOf,
  expiredGap,
  grantOf,
  joinOutcomes,
  Observation,
  object,
  resourceDecision,
  rows,
  servedHandle,
} from "./resource-family-kit.ts";

const HEADERS = { [RESOURCE_PROBE_HEADER]: "producer" };
const LIST_LIMIT = "100";
const EMITTED = "2026-03-03T00:00:00Z";

function producer(family: ResourcesFamily) {
  const { instances, streams } = family.fixture.cast;
  const submit = needed(
    family.submitRecord,
    reason.control("resources.submitRecord", "A producer interface that captures the submitted RECORD decision")
  );
  const stream = streams.primary;
  return {
    instance: instances.first,
    path: `/streams/${encodeURIComponent(stream)}/records`,
    stream,
    submit: (record: Omit<FixtureRecordWrite, "stream">) => submit(instances.first, { ...record, stream }),
    /** Submit a valid record and establish, from the suite's own Core read, that the product stored it. */
    stored: async (record: ReturnType<typeof sample>) => {
      const reply = await submit(instances.first, { ...record, stream });
      established(
        reply.status >= 200 && reply.status < 300 && (await heldByOwner(family, stream, instances.first, record)),
        reason.fixture("producer-write-read-back", "The valid synthetic RECORD, read back through Core after the producer took it")
      );
    },
  };
}

/**
 * What the producer's receipt says, when it uses the reference names. The ingest route is the product's own, not Core's,
 * so its receipt is cited and never decides: whether a record was stored is read back through Core by the suite.
 */
function receiptSays(reply: PdppResponse): "accepted" | "rejected" | undefined {
  const body = object(reply.json);
  if (reply.evidence.request.method !== "POST" || reply.status < 200 || reply.status >= 300) {
    return undefined;
  }
  if (body.records_accepted === 1 && body.records_rejected === 0) {
    return "accepted";
  }
  if (body.records_accepted === 0 && body.records_rejected === 1) {
    return "rejected";
  }
  return undefined;
}

/** Whether the owner's own Core list of the stream holds the record with every submitted field, read by the suite. */
async function heldByOwner(family: ResourcesFamily, stream: string, instance: string, record: { readonly key: string; readonly data: Record<string, unknown> }): Promise<boolean> {
  const token = family.ownerToken;
  if (token === undefined) return false;
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: pages are read in order.
    const reply = await request(family.queryBase, `${family.queryBase}/streams/${encodeURIComponent(stream)}/records`, {
      token,
      headers: HEADERS,
      query: { ...family.ownerReadScope, limit: LIST_LIMIT, ...(cursor && { cursor }) },
    });
    const body = object(reply.json);
    if (reply.status !== 200 || !Array.isArray(body.data)) return false;
    // The row is found by its key or by the id inside its data, so a case about how the product spells a key in JSON is
    // not decided here; the owner's list names each row's instance, and a row of another instance is not this write.
    const row = rows(body.data)
      .map(object)
      .find(
        (candidate) =>
          (candidate.id === record.key || object(candidate.data).id === record.data.id) &&
          (candidate.instance_id === undefined || candidate.instance_id === instance)
      );
    if (row) {
      const held = object(row.data);
      return Object.entries(record.data).every(([field, value]) => isDeepStrictEqual(held[field], value));
    }
    cursor = typeof body.next_cursor === "string" && body.has_more === true ? body.next_cursor : undefined;
    if (cursor === undefined) return false;
  }
  return false;
}

/**
 * Whether the producer took an arranged record: the product's own ingest answered success and the owner's Core list holds the
 * record as written. The receipt's member names are the product's own, so they do not decide it; the read-back does.
 */
export async function producerKept(
  family: ResourcesFamily,
  stream: string,
  instance: string,
  reply: PdppResponse,
  record: { readonly key: string; readonly data: Record<string, unknown> }
): Promise<boolean> {
  return reply.status >= 200 && reply.status < 300 && (await heldByOwner(family, stream, instance, record));
}

function sample(id: string, fields: Record<string, unknown> = {}) {
  return { key: id, emitted_at: EMITTED, data: { id, title: id, ...fields } };
}



function issuedStream(grant: ResourceGrant, name: string) {
  const raw = object(grant.issuedGrant);
  return raw.grant_id === grant.grantId
    ? rows(raw.streams)
        .map(object)
        .find((stream) => stream.name === name)
    : undefined;
}

function matchesRow(row: Record<string, unknown>, id: string, stream: string, instance: string): boolean {
  return (
    row.object === "record" &&
    row.id === id &&
    row.stream === stream &&
    row.instance_id === instance &&
    object(row.data).id === id
  );
}

function listDecision(seen: Observation, reply: PdppResponse, matches: boolean, detail: string) {
  seen.expectDecision(
    resourceDecision(reply, () => matches, "A decoded Core list reply", decodedListReply(reply)),
    "The list matched the independent producer inputs and granted scope.",
    detail
  );
}

const identity = defineCase("producer-rejects-mismatched-record-identity", ["4.6-9b"], async (family) => {
  const { instance, path, stream, stored, submit } = producer(family);
  const id = "producer-valid-identity";
  const invalid = "producer-conflicting-identity";
  await stored(sample(id));
  const grant = await grantOf(family, [{ name: stream, fields: ["id", "title"], instanceIds: [instance] }]);
  const { token } = grant;
  // A client reads the handle its grant serves (Core 1429), not the cast's own handle.
  const served = servedHandle(grant, instance);
  const seen = new Observation("Mismatched producer identity and independent record readback", true);
  const query = { limit: LIST_LIMIT };
  const before = await seen.get(family, path, { token, query });
  const beforeRows = dataOf(before);
  established(
    decodedListReply(before) &&
      beforeRows.some((row) => matchesRow(row, id, stream, served)) &&
      !beforeRows.some((row) => row.id === invalid),
    reason.fixture(
      "complete-baseline-list-containing-valid",
      "A complete baseline list containing the valid control and no conflicting identity"
    )
  );
  established(
    object(before.json).has_more === false,
    reason.fixture("complete-baseline-list-disposable-instance", "A complete baseline list of the disposable instance")
  );
  const write = await submit(sample(invalid, { id }));
  const after = await seen.get(family, path, { token, query });
  // The receipt is the product's own word on its own route; it is cited, and the suite's Core read below decides.
  const said = receiptSays(write);
  seen.cite(`Producer POST returned HTTP ${write.status}${said ? `; its receipt says one record ${said}` : ""}.`);
  listDecision(
    seen,
    after,
    object(after.json).has_more === false && isDeepStrictEqual(dataOf(after), beforeRows),
    "The mismatched producer request introduced a conflicting key or removed the valid control."
  );
  return seen.outcome();
});

const MAX_PAGES = 50;

function bothSeen(
  collected: readonly Record<string, unknown>[],
  stream: string,
  served: string,
  ids: readonly string[]
): boolean {
  return ids.every((id) => collected.some((row) => matchesRow(row, id, stream, served)));
}

const jsonAndPathKeys = {
  ...defineCase("producer-keys-stay-literal-in-json-and-decode-once-in-paths", ["4.6-7b", "RS-2c"], async (family) => {
    const { instance, path, stream, stored } = producer(family);
    const literal = "producer-key/%?# é";
    const escaped = encodeURIComponent(literal);
    await stored(sample(literal));
    await stored(sample(escaped));
    const selection = { name: stream, fields: ["id", "title"], instanceIds: [instance] };
    const [both, exact] = await Promise.all([
      grantOf(family, [selection]),
      grantOf(family, [{ ...selection, resources: [escaped] }]),
    ]);
    // Each grant is read under the handle its own client is served (Core 1429); the two grants are not shown to share one.
    const served = servedHandle(both, instance);
    const servedExact = servedHandle(exact, instance);
    const json = new Observation("Canonical record keys in JSON grant scopes and response IDs", true);
    const httpPath = new Observation("HTTP path keys against two distinct stored literal spellings", true);
    // Core 2218 pages a list (max 100): follow next_cursor with the same request context until both keys are seen.
    const broadRows: Record<string, unknown>[] = [];
    let broad = await json.get(family, path, { token: both.token, headers: HEADERS, query: { limit: LIST_LIMIT } });
    for (let page = 0; page < MAX_PAGES; page += 1) {
      if (!decodedListReply(broad)) {
        break;
      }
      broadRows.push(...dataOf(broad));
      const { has_more: hasMore, next_cursor: next } = object(broad.json);
      if (
        hasMore !== true ||
        typeof next !== "string" ||
        !next ||
        bothSeen(broadRows, stream, served, [literal, escaped])
      ) {
        break;
      }
      // biome-ignore lint/performance/noAwaitInLoops: each page's cursor comes from the previous page.
      broad = await json.get(family, path, {
        token: both.token,
        headers: HEADERS,
        query: { limit: LIST_LIMIT, cursor: next },
      });
    }
    const narrow = await json.get(family, path, { token: exact.token, headers: HEADERS, query: { limit: LIST_LIMIT } });
    const read = (id: string, token: string, handle: string) =>
      httpPath.get(family, `${path}/${encodeURIComponent(id)}`, {
        token,
        headers: HEADERS,
        query: { instance_id: handle },
      });
    const [plain, encodedTwice, denied] = await Promise.all([
      read(literal, both.token, served),
      read(escaped, both.token, served),
      read(literal, exact.token, servedExact),
    ]);
    established(
      isDeepStrictEqual(issuedStream(exact, stream)?.resources, [escaped]),
      reason.fixture(
        "issued-grant-preserved-literal-percent",
        "An issued grant that preserved the literal percent-containing JSON resource key"
      )
    );
    listDecision(
      json,
      broad,
      bothSeen(broadRows, stream, served, [literal, escaped]),
      "The broad read decoded or encoded a stored JSON key."
    );
    listDecision(
      json,
      narrow,
      dataOf(narrow).length === 1 && dataOf(narrow).some((row) => matchesRow(row, escaped, stream, servedExact)),
      "The JSON resources restriction did not match the exact stored percent-containing key."
    );
    for (const [reply, id] of [
      [plain, literal],
      [encodedTwice, escaped],
    ] as const) {
      const body = object(reply.json);
      httpPath.expectDecision(
        resourceDecision(
          reply,
          () => matchesRow(body, id, stream, served),
          "A decoded detail reply",
          body.object === "record"
        ),
        "The URL-encoded path selected the exact canonical key.",
        "The path selected a different record or rejected a stored key."
      );
    }
    httpPath.expectDecision(
      resourceDecision(
        denied,
        () => denied.status === 404 && errorOf(denied).code === "not_found",
        "A decoded reply when the requested path is outside the JSON resource scope",
        object(denied.json).object === "record"
      ),
      "A path for the other stored key could not widen the JSON restriction.",
      "A path for the other stored key bypassed the JSON restriction."
    );
    const jsonResult = json.outcome();
    return { byRecord: { "4.6-7b": jsonResult, "RS-2c": joinOutcomes([jsonResult, httpPath.outcome()]) } };
  }),
  verdict: "per-record",
} as const;

const exactInstantOrder = defineCase("producer-time-offsets-sort-by-instant", ["8.L2245g"], async (family) => {
  const { instance, path, stream, stored } = producer(family);
  const first = "producer-instant-z";
  const second = "producer-instant-a";
  const earlierOffset = "2026-03-01T10:00:00+03:00";
  const laterOffset = "2026-03-01T08:00:00Z";
  // The later instant arrives first, and its key and string form also sort first, so the expected list (earlier instant
  // first) differs from arrival order, key order and string order: only a sort by instant produces it.
  await stored(sample(second, { created_at: laterOffset }));
  await stored(sample(first, { created_at: earlierOffset }));
  const grant = await grantOf(family, [
    { name: stream, fields: ["id", "created_at"], instanceIds: [instance], resources: [first, second] },
  ]);
  const served = servedHandle(grant, instance);
  const seen = new Observation("RFC 3339 offset order against producer inputs", true);
  const list = await seen.get(family, path, { token: grant.token, headers: HEADERS, query: { order: "asc" } });
  established(
    issuedStream(grant, stream)?.sort_field === "created_at",
    reason.fixture("issued-grant-frozen-date-time", "An issued grant with the frozen date-time sort field")
  );
  const [earliest, latest] = dataOf(list);
  listDecision(
    seen,
    list,
    dataOf(list).length === 2 &&
      earliest !== undefined &&
      latest !== undefined &&
      matchesRow(earliest, first, stream, served) &&
      matchesRow(latest, second, stream, served) &&
      Date.parse(String(object(earliest.data).created_at)) === Date.parse(earlierOffset) &&
      Date.parse(String(object(latest.data).created_at)) === Date.parse(laterOffset),
    "The sort order did not follow the exact instants represented by the two offsets."
  );
  return seen.outcome();
});

function checkpoint(reply: PdppResponse) {
  const body = object(reply.json);
  const next = body.next_changes_since;
  return decodedListReply(reply) && body.has_more === false && typeof next === "string" && next !== ""
    ? next
    : undefined;
}

const hiddenChangeOrder = defineCase("producer-hidden-edits-do-not-order-sync", ["8.L2245f"], async (family) => {
  const { instance, path, stream, stored } = producer(family);
  const [first, hidden, last] = ["producer-sync-a", "producer-sync-b", "producer-sync-c"] as const;
  for (const id of [first, hidden, last]) {
    // biome-ignore lint/performance/noAwaitInLoops: establish a definite producer order.
    await stored(sample(id, { body: "first body" }));
  }
  const grant = await grantOf(family, [
    { name: stream, fields: ["id", "title"], instanceIds: [instance], resources: [first, hidden, last] },
  ]);
  const { token } = grant;
  const served = servedHandle(grant, instance);
  const seen = new Observation("Sync order after an interleaved hidden-only producer update", true);
  const sync = (at: string) =>
    seen.get(family, path, { token, headers: HEADERS, query: { changes_since: at, order: "asc", limit: LIST_LIMIT } });
  const baseline = await sync("beginning");
  const next = needed(
    checkpoint(baseline),
    reason.fixture("complete-baseline-sync-checkpoint", "A complete baseline sync checkpoint")
  );
  established(
    [first, hidden, last].every((id) => dataOf(baseline).some((row) => matchesRow(row, id, stream, served))),
    reason.fixture("baseline-containing-all-three-seeded", "A baseline containing all three seeded records")
  );
  await stored(sample(last, { title: "visible last" }));
  await stored(sample(hidden, { body: "changed hidden body" }));
  await stored(sample(first, { title: "visible first" }));
  const later = await sync(next);
  if (isCursorExpired(later)) {
    // Core 321 lets a server expire change history, so a 410 cursor_expired leaves the order unobserved.
    seen.unresolved(expiredGap("a sync resumed from the baseline checkpoint"));
    return seen.outcome();
  }
  const [a, c] = dataOf(later);
  listDecision(
    seen,
    later,
    checkpoint(later) !== undefined &&
      dataOf(later).length === 2 &&
      a !== undefined &&
      c !== undefined &&
      matchesRow(a, first, stream, served) &&
      matchesRow(c, last, stream, served) &&
      object(a.data).title === "visible first" &&
      object(c.data).title === "visible last",
    "Sync revealed a hidden-only update or disclosed visible changes in producer order instead of key order."
  );
  return seen.outcome();
});

export const PRODUCER_CASES = [identity, jsonAndPathKeys, exactInstantOrder, hiddenChangeOrder] as const;
