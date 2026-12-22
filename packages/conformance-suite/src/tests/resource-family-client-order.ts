// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { reason } from "../report/verdict.ts";
import { isDeepStrictEqual } from "node:util";
import type { ResourceCast, ResourceGrant, ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { compareConsentTimes, isConsentTimeValue } from "../source/consent-time.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  grantsOf,
  joinOutcomes,
  Observation,
  object,
  servedHandle,
} from "./resource-family-kit.ts";

const CASE = "RS-33a/list-order-follows-the-frozen-sort-field";
type Identity = readonly [handle: string, key: string];
interface ObservedList {
  readonly identities: readonly Identity[];
  readonly rows: readonly Record<string, unknown>[];
  readonly responses: readonly PdppResponse[];
}
type ListRead = { readonly list: ObservedList } | { readonly why: string };
type SortMode = "key" | "date";

const identityOrder = ([aHandle, aKey]: Identity, [bHandle, bKey]: Identity) =>
  compareCodePoints(aHandle, bHandle) || compareCodePoints(aKey, bKey);

function witness(
  cast: ResourceCast,
  order: readonly string[],
  grant: ResourceGrant,
  covered: readonly string[] = [cast.instances.first, cast.instances.second]
): readonly Identity[] | undefined {
  const instances = [cast.instances.first, cast.instances.second];
  if (new Set(covered.map((instance) => servedHandle(grant, instance))).size !== covered.length) {
    return undefined;
  }
  const mapped: Identity[] = [];
  for (const value of order) {
    // The legacy cast identifies fixtures as "instance/key"; reject a compiled witness if a prefix is ambiguous.
    const matching = instances.filter((candidate) => value.startsWith(`${candidate}/`));
    const [instance] = matching;
    if (!instance || matching.length !== 1 || value.length <= instance.length + 1) {
      return undefined;
    }
    // A grant that lists one instance (the server may not issue fan-in) is judged on that instance's own rows.
    if (covered.includes(instance)) {
      mapped.push([servedHandle(grant, instance), value.slice(instance.length + 1)]);
    }
  }
  return mapped.length && new Set(mapped.map((entry) => JSON.stringify(entry))).size === mapped.length
    ? mapped
    : undefined;
}

function grantedSort(grant: ResourceGrant, stream: string, mode: SortMode): boolean {
  const { streams } = object(grant.issuedGrant);
  if (!Array.isArray(streams)) {
    return false;
  }
  const frozen = object(streams.find((entry) => object(entry).name === stream));
  return (
    frozen.name === stream &&
    (mode === "date" ? frozen.sort_field === "created_at" : !Object.hasOwn(frozen, "sort_field"))
  );
}

const MAX_ORDER_PAGES = 32;

export async function completeRead(
  request: (cursor?: string) => Promise<PdppResponse>,
  expected: readonly Identity[] | undefined,
  unbound = "The independently known fixture identities are unavailable."
): Promise<ListRead> {
  const rows: Record<string, unknown>[] = [];
  const responses: PdppResponse[] = [];
  const cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_ORDER_PAGES; page++) {
    // biome-ignore lint/performance/noAwaitInLoops: each page supplies the next request cursor.
    const response = await request(cursor);
    const { has_more: hasMore, next_cursor: next } = object(response.json);
    const pageRows = decodedListReply(response) ? dataOf(response) : [];
    const counts = `HTTP ${response.status}; expected ${expected?.length ?? "unknown"}, seen ${rows.length + pageRows.length}; has_more=${typeof hasMore === "boolean" ? hasMore : "unknown"}.`;
    if (!decodedListReply(response)) return { why: `No decodable list page. ${counts}` };
    if (!expected) return { why: `${unbound} ${counts}` };
    responses.push(response);
    rows.push(...pageRows);
    if (hasMore === false) {
      const actual = rows.flatMap(({ id, instance_id: instance }) =>
        typeof instance === "string" && typeof id === "string" ? [[instance, id] as const] : []
      );
      return actual.length === rows.length && isDeepStrictEqual(actual.toSorted(identityOrder), expected.toSorted(identityOrder))
        ? { list: { identities: actual, rows, responses } }
        : { why: `Complete list did not match the fixture identities. ${counts}` };
    }
    if (typeof next !== "string" || next === "" || cursors.has(next)) {
      return { why: `Pagination had no new continuation cursor. ${counts}` };
    }
    cursor = next;
    cursors.add(next);
  }
  return { why: `Pagination did not finish within ${MAX_ORDER_PAGES} pages. Expected ${expected?.length ?? "unknown"}, seen ${rows.length}; has_more=true.` };
}

function keyJudgement(
  seen: Observation,
  result: ListRead,
  expected: readonly Identity[] | undefined,
  label: string
) {
  if ("list" in result && expected) {
    seen.expect(
      isDeepStrictEqual(result.list.identities, expected),
      `The ${label} list followed served instance and canonical key in the selected direction.`,
      `The ${label} list did not follow served instance and canonical key in the selected direction.`,
      result.list.responses
    );
  } else {
    seen.unresolved("why" in result ? result.why : `Independent fixture order is missing for the ${label} list.`);
  }
  return seen.sampledOutcome(CASE, `A ${label} client list with no frozen sort field.`);
}

function directionJudgement(fetched: Observation, defaultRead: ListRead, ascRead: ListRead, descRead: ListRead) {
  const seen = new Observation("Client list order direction", true);
  if ("list" in defaultRead && "list" in ascRead && "list" in descRead) {
    const reads = [...defaultRead.list.responses, ...ascRead.list.responses, ...descRead.list.responses];
    for (const read of reads) seen.adopt(fetched, read);
    seen.expect(
      isDeepStrictEqual(defaultRead.list.identities, descRead.list.identities) &&
        isDeepStrictEqual(ascRead.list.identities, descRead.list.identities.toReversed()),
      "The default matched explicit descending and explicit ascending reversed it.",
      "The default and explicit directions disagreed.",
      reads
    );
  } else {
    for (const result of [defaultRead, ascRead, descRead]) if ("why" in result) seen.unresolved(result.why);
  }
  return seen.sampledOutcome(CASE, "Default, ascending and descending requests under the same client grant.");
}

function tailSamples(
  nulls: Observation,
  unsortable: Observation,
  replies: readonly PdppResponse[],
  {
    rows,
    nullAt,
    invalidAt,
    validFixtures,
    lastValid,
  }: {
    readonly rows: readonly Record<string, unknown>[];
    readonly nullAt: number;
    readonly invalidAt: number;
    readonly validFixtures: boolean;
    readonly lastValid: number;
  }
) {
  const nullValue = nullAt >= 0 && object(rows[nullAt]?.data).created_at;
  const nullWitness = nullAt >= 0 && (nullValue === null || nullValue === undefined);
  const invalidValue = invalidAt >= 0 && object(rows[invalidAt]?.data).created_at;
  const invalidWitness =
    invalidAt >= 0 && typeof invalidValue === "string" && !isConsentTimeValue(invalidValue, "date-time");
  if (validFixtures && nullWitness) {
    nulls.expect(
      nullAt > lastValid,
      "The null or absent fixture sorted after dated records.",
      "The null or absent fixture sorted before a dated record.",
      replies
    );
  } else {
    nulls.unresolved("A null or absent fixture sort-field value and valid dates on the same list");
  }
  if (validFixtures && nullWitness && invalidWitness) {
    unsortable.expect(
      nullAt > lastValid && invalidAt > lastValid,
      "The null and malformed fixtures sorted after every valid value.",
      "A null, absent or malformed fixture sorted before a valid value.",
      replies
    );
  } else {
    unsortable.unresolved("Observed null and malformed fixture values beside valid dates on the same list");
  }
}

/** Keep the fixture's independent date ranks; only ties use the actual grant handles' key order. */
function validDateOrder(
  ranked: readonly Identity[],
  observed: readonly Identity[],
  rows: readonly Record<string, unknown>[]
): readonly Identity[] | undefined {
  const dates = new Map(
    observed.map((identity, index) => [JSON.stringify(identity), object(rows[index]?.data).created_at])
  );
  const groups: Identity[][] = [];
  for (const identity of ranked) {
    const priorGroup = groups.at(-1);
    const prior = priorGroup?.at(-1);
    if (!(priorGroup && prior)) {
      groups.push([identity]);
      continue;
    }
    const order = compareConsentTimes(
      dates.get(JSON.stringify(prior)),
      dates.get(JSON.stringify(identity)),
      "date-time"
    );
    if (order === undefined || order < 0) {
      return undefined;
    }
    if (order === 0) {
      priorGroup.push(identity);
    } else {
      groups.push([identity]);
    }
  }
  return groups.flatMap((group) => group.toSorted((a, b) => identityOrder(b, a)));
}

async function dateSamples(
  family: ResourcesFamily,
  grant: ResourceGrant,
  fetched: Observation,
  request: (cursor?: string) => Promise<PdppResponse>,
  covered?: readonly string[]
) {
  const { cast } = family.fixture;
  const frozen = grantedSort(grant, cast.streams.primary, "date");
  const expected = frozen ? witness(cast, cast.orders.time, grant, covered) : undefined;
  const result = await completeRead(request, expected, frozen ? undefined : "The issued grant did not evidence the required frozen date sort field.");
  const read = "list" in result ? result.list : undefined;
  const dates = new Observation("Client list with a frozen date sort field", true);
  const nulls = new Observation("Null or absent frozen sort-field placement", true);
  const unsortable = new Observation("Invalid, null or absent frozen sort-field placement", true);
  for (const seen of [dates, nulls, unsortable]) for (const response of read?.responses ?? []) seen.adopt(fetched, response);
  if (!(read && expected)) {
    for (const seen of [dates, nulls, unsortable]) {
      seen.unresolved("why" in result ? result.why : "Independent fixture order is missing.");
    }
    return { dates: dates.outcome(), nulls: nulls.outcome(), unsortable: unsortable.outcome() };
  }

  const firstHandle = servedHandle(grant, cast.instances.first);
  const classify = ([handle, id]: Identity) => {
    if (handle !== firstHandle) {
      return "valid";
    }
    if (id === cast.records.nullTime) {
      return "null";
    }
    return id === cast.records.invalidTime ? "invalid" : "valid";
  };
  const observed = read.identities.map(classify);
  const expectedValid = expected.filter((row) => classify(row) === "valid");
  const observedValid = read.identities.filter((row) => classify(row) === "valid");
  // Independently seeded time order is not rebuilt from the target's response. An observation that does not
  // actually carry the relevant fixture value cannot distinguish the sorting rule for that value.
  const rows = read.rows;
  const lastValid = observed.lastIndexOf("valid");
  const nullAt = observed.indexOf("null");
  const invalidAt = observed.indexOf("invalid");
  const validFixtures =
    expectedValid.length > 1 &&
    observed.every(
      (kind, index) => kind !== "valid" || isConsentTimeValue(object(rows[index]?.data).created_at, "date-time")
    );
  const order = validFixtures ? validDateOrder(expectedValid, read.identities, rows) : undefined;
  if (order) {
    dates.expect(
      isDeepStrictEqual(observedValid, order),
      "Records with valid dates followed the fixture's frozen date order using the issued handles.",
      "Records with valid dates did not follow the frozen date order.",
      read.responses
    );
  } else {
    dates.unresolved(
      "At least two independently ranked fixture records whose frozen dates agree with the seeded date ranks"
    );
  }
  tailSamples(nulls, unsortable, read.responses, { rows, nullAt, invalidAt, validFixtures, lastValid });
  return {
    dates: dates.sampledOutcome(
      CASE,
      "Valid frozen dates in independent rank order, with equal dates ordered by served instance and key."
    ),
    nulls: nulls.sampledOutcome(CASE, "A null or absent fixture date beside valid dates."),
    unsortable: unsortable.sampledOutcome(CASE, "Null and malformed fixture dates beside valid dates."),
  };
}

/** Require independent rank evidence that can actually distinguish the two orders. */
export function distinguishesKeyOrderFromDateOrder(
  keys: readonly Identity[],
  dates: readonly Identity[],
  /** Instances the read spans. A server that refuses fan-in lists one instance per grant, so each such read spans one. */
  instancesRead = 2
): boolean {
  const handles = new Set(keys.map(([instance]) => instance));
  if (handles.size < Math.min(2, instancesRead)) return false;
  let differs = false;
  for (const instance of handles) {
    const keyRank = keys.filter(([handle]) => handle === instance).map(([, key]) => key);
    const timeRank = dates.filter(([handle, key]) => handle === instance && keyRank.includes(key)).map(([, key]) => key);
    if (keyRank.length < 2 || timeRank.length !== keyRank.length || new Set(timeRank).size !== keyRank.length) return false;
    differs ||= keyRank.some((key, index) => key !== timeRank[index]);
  }
  return differs;
}

export const CLIENT_ORDER_CASE: FamilyCase<"resources"> = {
  ...defineCase(
    "list-order-follows-the-frozen-sort-field",
    ["RS-33a", "8.L2245d", "8.L2220a", "8.L2245b", "8.L2245c", "8.L2245h", "7-1401-5", "RS-33b"],
    async (family) => {
      const { instances, streams, orders } = family.fixture.cast;
      const instanceIds = [instances.first, instances.second];
      const path = `/streams/${streams.primary}/records`;
      // The server may not issue fan-in (Core 1184, 1398). On that named refusal each instance is read under its own
      // grant: its rows must follow the same key and date order, which the response spanning both instances would
      // also show; only the interleaving of the two instances in one response is not arranged. Date legs, whose
      // null and malformed fixtures live in the first instance, are read there.
      const byKeyFor = await grantsOf(family, [{ name: streams.primary, fields: ["id", "title"], instanceIds }]);
      const byDateFor = await grantsOf(family, [
        { name: streams.primary, fields: ["id", "title", "created_at"], instanceIds },
      ]);
      const judged: Record<string, AssertionOutcome>[] = [];
      // Core 2245's fallback order is judged against an independent date order only where that order differs from the
      // key order inside what one read spans: a list sorted by date cannot then pass as a list sorted by key.
      let contrasts = false;
      const withContrast = (outcome: AssertionOutcome): AssertionOutcome =>
        outcome.outcome === "pass" && !contrasts
          ? {
              outcome: "not-run",
              reason: reason.fixture(
                "independent-fallback-key-order-contrast",
                "At least two records per independently authorized instance, with an independent date order that differs from key order."
              ),
            }
          : outcome;
      for (const [index, keyed_] of byKeyFor.issued.entries()) {
        const byKey = keyed_.grant;
        const covered = keyed_.selections[0]?.instanceIds ?? instanceIds;
        const dateFor = byDateFor.issued[index];
        const byDate = dateFor?.grant;
        const keyed = new Observation("Default client key order", true);
        const asc = new Observation("Ascending client key order", true);
        const desc = new Observation("Descending client key order", true);
        const dated = new Observation("Frozen client date order", true);
        const fetched = new Observation("Client list direction reads", true);
        const request = async (seen: Observation, grant: ResourceGrant, order?: "asc" | "desc", cursor?: string) => {
          const reply = await seen.get(family, path, {
            token: grant.token,
            query: { limit: "100", ...(order && { order }), ...(cursor !== undefined && { cursor }) },
          });
          fetched.adopt(seen, reply);
          return reply;
        };
        const frozen = grantedSort(byKey, streams.primary, "key");
        const expected = frozen
          ? witness(family.fixture.cast, orders.key, byKey, covered)?.toSorted((a, b) => identityOrder(b, a))
          : undefined;
        const need = frozen ? undefined : "The issued grant did not evidence a frozen key-order stream.";
        // biome-ignore lint/performance/noAwaitInLoops: each grant's reads are captured in order.
        const defaultRead = await completeRead((cursor) => request(keyed, byKey, undefined, cursor), expected, need);
        const ascending = await completeRead((cursor) => request(asc, byKey, "asc", cursor), expected, need);
        const descending = await completeRead((cursor) => request(desc, byKey, "desc", cursor), expected, need);
        const fallback = keyJudgement(keyed, defaultRead, expected, "default");
        const direction = directionJudgement(fetched, defaultRead, ascending, descending);
        const allDirections = joinOutcomes([
          fallback,
          keyJudgement(asc, ascending, expected?.toReversed(), "ascending"),
          keyJudgement(desc, descending, expected, "descending"),
        ]);
        const dateLegs = !byDateFor.fanInRefused || covered.includes(instances.first);
        const date =
          dateLegs && byDate
            ? await dateSamples(family, byDate, dated, (cursor) => request(dated, byDate, undefined, cursor), dateFor?.selections[0]?.instanceIds)
            : undefined;
        contrasts ||= distinguishesKeyOrderFromDateOrder(
          expected ?? [],
          witness(family.fixture.cast, orders.time, byKey, covered) ?? [],
          covered.length
        );
        judged.push({
          "RS-33a": fallback,
          "8.L2245d": allDirections,
          "8.L2220a": direction,
          ...(date && {
            "8.L2245b": date.dates,
            "8.L2245c": date.nulls,
            "8.L2245h": date.unsortable,
            "RS-33b": date.dates,
          }),
          "7-1401-5": fallback,
        });
      }
      const [only] = judged;
      if (judged.length === 1 && only) {
        return { byRecord: { ...only, "8.L2245d": withContrast(only["8.L2245d"] as AssertionOutcome) } };
      }
      return {
        byRecord: Object.fromEntries(
          Object.keys(judged[0] ?? {}).map((key) => {
            const joined = joinOutcomes(
              judged.flatMap((record) => (record[key] ? [record[key] as AssertionOutcome] : []))
            );
            return [key, key === "8.L2245d" ? withContrast(joined) : joined];
          })
        ),
      };
    }
  ),
  verdict: "per-record",
};
