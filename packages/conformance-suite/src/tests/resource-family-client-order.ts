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
  readonly response: PdppResponse;
}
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

function completeRead(response: PdppResponse, expected: readonly Identity[] | undefined): ObservedList | undefined {
  if (!(expected && decodedListReply(response) && object(response.json).has_more === false)) {
    return undefined;
  }
  const actual = dataOf(response).flatMap(({ id, instance_id: instance }) =>
    typeof instance === "string" && typeof id === "string" ? [[instance, id] as const] : []
  );
  return actual.length === dataOf(response).length &&
    isDeepStrictEqual(actual.toSorted(identityOrder), expected.toSorted(identityOrder))
    ? { response, identities: actual }
    : undefined;
}

function keyJudgement(
  seen: Observation,
  response: PdppResponse,
  listed: ObservedList | undefined,
  expected: readonly Identity[] | undefined,
  label: string
) {
  if (listed && expected) {
    seen.expect(
      isDeepStrictEqual(listed.identities, expected),
      `The ${label} list followed served instance and canonical key in the selected direction.`,
      `The ${label} list did not follow served instance and canonical key in the selected direction.`,
      [response]
    );
  } else {
    seen.unresolved(`A complete ${label} list of the same independently known records under its own grant handles`);
  }
  return seen.sampledOutcome(CASE, `A ${label} client list with no frozen sort field.`);
}

function directionJudgement(
  fetched: Observation,
  defaultList: ObservedList | undefined,
  ascending: ObservedList | undefined,
  descending: ObservedList | undefined
) {
  const seen = new Observation("Client list order direction", true);
  if (defaultList && ascending && descending) {
    const reads = [defaultList.response, ascending.response, descending.response];
    for (const read of reads) {
      seen.adopt(fetched, read);
    }
    seen.expect(
      isDeepStrictEqual(defaultList.identities, descending.identities) &&
        isDeepStrictEqual(ascending.identities, descending.identities.toReversed()),
      "The default matched explicit descending and explicit ascending reversed it.",
      "The default and explicit directions disagreed.",
      reads
    );
  } else {
    seen.unresolved("Complete default, explicit ascending and explicit descending reads of the same grant");
  }
  return seen.sampledOutcome(CASE, "Default, ascending and descending requests under the same client grant.");
}

function tailSamples(
  nulls: Observation,
  unsortable: Observation,
  response: PdppResponse,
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
      [response]
    );
  } else {
    nulls.unresolved("A null or absent fixture sort-field value and valid dates on the same list");
  }
  if (validFixtures && nullWitness && invalidWitness) {
    unsortable.expect(
      nullAt > lastValid && invalidAt > lastValid,
      "The null and malformed fixtures sorted after every valid value.",
      "A null, absent or malformed fixture sorted before a valid value.",
      [response]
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

function dateSamples(
  family: ResourcesFamily,
  grant: ResourceGrant,
  fetched: Observation,
  response: PdppResponse,
  covered?: readonly string[]
) {
  const { cast } = family.fixture;
  const expected = grantedSort(grant, cast.streams.primary, "date")
    ? witness(cast, cast.orders.time, grant, covered)
    : undefined;
  const read = completeRead(response, expected);
  const dates = new Observation("Client list with a frozen date sort field", true);
  const nulls = new Observation("Null or absent frozen sort-field placement", true);
  const unsortable = new Observation("Invalid, null or absent frozen sort-field placement", true);
  for (const seen of [dates, nulls, unsortable]) {
    seen.adopt(fetched, response);
  }
  if (!(read && expected)) {
    for (const seen of [dates, nulls, unsortable]) {
      seen.unresolved(
        "A complete list under a grant confirmed to freeze the fixture date sort field and its own instance handles"
      );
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
  const rows = dataOf(response);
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
      [response]
    );
  } else {
    dates.unresolved(
      "At least two independently ranked fixture records whose frozen dates agree with the seeded date ranks"
    );
  }
  tailSamples(nulls, unsortable, response, { rows, nullAt, invalidAt, validFixtures, lastValid });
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

export function withObservedOrderContrast(
  outcome: AssertionOutcome,
  date: AssertionOutcome | undefined,
  fixtureContrast: boolean
): AssertionOutcome {
  if (outcome.outcome !== "pass") return outcome;
  if (fixtureContrast && date?.outcome === "pass") return joinOutcomes([outcome, date]);
  return {
    outcome: "not-run",
    reason: reason.fixture(
      "independent-fallback-key-order-contrast",
      "The same covered instances must have a deciding date read whose independent rank differs from key order."
    ),
    evidence: outcome.evidence,
    ...(outcome.exchanges && { exchanges: outcome.exchanges }),
  };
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
        const request = async (seen: Observation, grant: ResourceGrant, order?: "asc" | "desc") => {
          const reply = await seen.get(family, path, {
            token: grant.token,
            query: { limit: "100", ...(order && { order }) },
          });
          fetched.adopt(seen, reply);
          return reply;
        };
        const expected = grantedSort(byKey, streams.primary, "key")
          ? witness(family.fixture.cast, orders.key, byKey, covered)?.toSorted((a, b) => identityOrder(b, a))
          : undefined;
        // biome-ignore lint/performance/noAwaitInLoops: each grant's reads are captured in order.
        const defaultReply = await request(keyed, byKey);
        const ascReply = await request(asc, byKey, "asc");
        const descReply = await request(desc, byKey, "desc");
        const defaultList = completeRead(defaultReply, expected);
        const ascending = completeRead(ascReply, expected);
        const descending = completeRead(descReply, expected);
        const fallback = keyJudgement(keyed, defaultReply, defaultList, expected, "default");
        const direction = directionJudgement(fetched, defaultList, ascending, descending);
        const allDirections = joinOutcomes([
          fallback,
          keyJudgement(asc, ascReply, ascending, expected?.toReversed(), "ascending"),
          keyJudgement(desc, descReply, descending, expected, "descending"),
        ]);
        const dateLegs = !byDateFor.fanInRefused || covered.includes(instances.first);
        const date =
          dateLegs && byDate
            ? dateSamples(family, byDate, dated, await request(dated, byDate), dateFor?.selections[0]?.instanceIds)
            : undefined;
        const dateCovered = dateFor?.selections[0]?.instanceIds ?? instanceIds;
        const contrast =
          isDeepStrictEqual([...covered].sort(), [...dateCovered].sort()) &&
          distinguishesKeyOrderFromDateOrder(
            expected ?? [],
            witness(family.fixture.cast, orders.time, byKey, covered) ?? [],
            covered.length
          );
        const observedFallback = withObservedOrderContrast(fallback, date?.dates, contrast);
        judged.push({
          "RS-33a": observedFallback,
          "8.L2245d": withObservedOrderContrast(allDirections, date?.dates, contrast),
          "8.L2220a": direction,
          ...(date && {
            "8.L2245b": date.dates,
            "8.L2245c": date.nulls,
            "8.L2245h": date.unsortable,
            "RS-33b": date.dates,
          }),
          "7-1401-5": observedFallback,
        });
      }
      const [only] = judged;
      if (judged.length === 1 && only) {
        return { byRecord: only };
      }
      return {
        byRecord: Object.fromEntries(
          Object.keys(judged[0] ?? {}).map((key) => {
            const joined = joinOutcomes(
              judged.flatMap((record) => (record[key] ? [record[key] as AssertionOutcome] : []))
            );
            return [key, joined];
          })
        ),
      };
    }
  ),
  verdict: "per-record",
};
