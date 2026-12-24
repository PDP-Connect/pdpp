// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 6: freshness (Core section 8.10). Which instances a freshness array names and what each entry may say,
// the granularity a client's view is coarsened to, and the snapshot a sync session repeats on every page.

import { isDeepStrictEqual } from "node:util";
import { needed } from "../harness/case-stop.ts";
import type { ResourceGrant, ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { judgeScopedFreshness, withReviewReceipt } from "../harness/resource-review-receipts.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { parseRfc3339Instant } from "../source/consent-time.ts";
import {
  dataOf,
  defineCase,
  grantOf,
  grantsOf,
  joinOutcomes,
  Observation,
  object,
  observeLeg,
  rows,
  servedHandle,
  worst,
} from "./resource-family-kit.ts";

/** The least granularity Core allows a server to declare (8.L2048a). */
const LEAST_GRANULARITY = 3600;
const FRESHNESS_INSTANCE_CASE = "8.10-1/freshness-lists-each-authorized-instance-once";
const UTC = /(?:Z|[+-]00:00)$/iu;
const ZERO_FRACTION = /^0*$/u;
const FAILURE_MEMBER = /(?:^|[_-])(?:fail(?:ed|ure)?|error|outage|unavailable|down)(?:$|[_-])/iu;
const INSTANT_MEMBER = /(?:^|[_-])(?:at|timestamp|time|since|until)(?:$|[_-])/iu;

type Entry = Readonly<Record<string, unknown>>;
interface Carried {
  readonly label: string;
  readonly response: PdppResponse;
  readonly value: unknown;
}
interface Listed extends Carried {
  readonly entries: readonly Entry[];
}

/** The unix seconds of an RFC 3339 instant, or undefined when the value is not one. */
export function secondsOf(value: unknown): number | undefined {
  const parsed = typeof value === "string" ? parseRfc3339Instant(value) : undefined;
  return parsed === undefined ? undefined : parsed.unixMillis / 1000;
}

export function carriesFailureTime(value: unknown, failureContext = false): boolean {
  if (Array.isArray(value)) {
    return value.some((entry) => carriesFailureTime(entry, failureContext));
  }
  return Object.entries(object(value)).some(([name, entry]) => {
    if (name === "last_failure_at") {
      return true;
    }
    const failure = failureContext || FAILURE_MEMBER.test(name);
    return (
      (failure && (secondsOf(entry) !== undefined || (INSTANT_MEMBER.test(name) && Number.isFinite(entry)))) ||
      carriesFailureTime(entry, failure)
    );
  });
}

export function usesUtcBoundary(value: unknown, granularity: number): boolean {
  if (typeof value !== "string" || !UTC.test(value)) {
    return false;
  }
  const parsed = parseRfc3339Instant(value);
  return (
    parsed !== undefined &&
    !parsed.leap &&
    ZERO_FRACTION.test(parsed.fraction) &&
    parsed.unixMillis % (granularity * 1000) === 0
  );
}

/**
 * The receiver's observed time and a valid HTTP Date give a conservative interval:
 * the HTTP timestamp has whole-second precision and either clock can be ahead.
 * If they do not place the boundary on the same side, do not infer an early value.
 */
function intervalHadEnded(end: number, response: PdppResponse, receivedAt: number): boolean | undefined {
  const field = response.headers.get("date");
  const date = field ? new Date(field) : undefined;
  const serverSecond = date && date.toUTCString() === field ? date.getTime() / 1000 : undefined;
  const earliest = serverSecond === undefined ? receivedAt - 1 : Math.min(receivedAt, serverSecond);
  const latest = serverSecond === undefined ? receivedAt + 1 : Math.max(receivedAt, serverSecond + 1);
  if (end <= earliest) {
    return true;
  }
  return end > latest ? false : undefined;
}

function expectIntervalEnded(
  seen: Observation,
  surface: Listed,
  document: PdppResponse,
  at: number,
  receivedAt: number
): void {
  const ended = intervalHadEnded(at, surface.response, receivedAt);
  if (ended === undefined) {
    seen.unresolved(`An unambiguous publication time for ${surface.label} near the interval boundary.`);
    return;
  }
  seen.expect(
    ended,
    `last_success_at on ${surface.label} denoted an interval that had ended.`,
    `last_success_at on ${surface.label} denoted an interval that had not ended.`,
    [surface.response, document]
  );
}

const floorTo = (seconds: number, granularity: number) => Math.floor(seconds / granularity) * granularity;
const freshnessOf = (response: PdppResponse) => (response.status === 200 ? object(response.json).freshness : undefined);
const byName = (a: string, b: string) => Number(a > b) - Number(a < b);

const INSTANCE_RECORDS: readonly [string, ...string[]] = [
  "8.10-1",
  "8.L2179a",
  "8.L2179b",
  "8.L2179c",
  "8.L2179d",
  "8.L2183a",
  "8.L2185a",
  "8.L2193a",
  "8.10-10",
  "8.L2184a",
  "8.10-8",
];
const GRANULARITY_RECORDS: readonly [string, ...string[]] = [
  "8.L2195a",
  "8.10-5",
  "8.10-6",
  "8.L2195d",
  "8.L2195e",
  "8.L2195f",
  "8.L2048a",
  "RS-16b",
  "8.L2187a",
];
const SNAPSHOT_RECORDS: readonly [string, ...string[]] = ["8.L2197a", "8.L2197b"];

/** The not-run verdict a duty keeps when freshness absence does not excuse it. */
const NEEDS_FRESHNESS = reason.fixture("client-response-carries-freshness", "A client response that carries freshness");

/** A record whose own Core condition is the resource server attaching `freshness` (Core 2175, 2040, 2595). */
const ATTACHES_FRESHNESS = /\battaches `freshness`/u;
type Trigger = ReturnType<typeof requirementRecord>["trigger"];
function conditionedOnFreshness(trigger: Trigger): trigger is Exclude<Trigger, { readonly kind: "unconditional" }> {
  if (trigger.kind === "optional-capability" && trigger.capability === "freshness-metadata") {
    return true;
  }
  return (
    (trigger.kind === "core-condition" || trigger.kind === "optional-capability") &&
    ATTACHES_FRESHNESS.test(trigger.condition)
  );
}

/**
 * Each record is excused by its own planned Core condition, so a record whose trigger is the attaching of freshness
 * (Core 2175, 2040, 2595) takes the not-applicable verdict. A record that holds without freshness stays not run.
 */
export function whenFreshnessAbsent(
  records: readonly string[],
  absent: Omit<Extract<AssertionOutcome, { outcome: "not-applicable" }>, "condition"> & {
    /** Ignored: each record supplies its own planned condition. */
    readonly condition?: { readonly coreLine: number; readonly condition: string };
  }
) {
  return {
    byRecord: Object.fromEntries(
      records.map((id) => {
        const { trigger } = requirementRecord(id);
        return conditionedOnFreshness(trigger)
          ? [id, { ...absent, condition: { coreLine: trigger.coreLine, condition: trigger.condition } }]
          : [id, { outcome: "not-run" as const, reason: NEEDS_FRESHNESS }];
      })
    ),
  };
}

/** A 200 with missing or unusable data is not evidence that a member was omitted. */
export function freshnessAbsenceIsObserved(
  stream: string,
  reads: readonly (readonly [string, Pick<PdppResponse, "status" | "json">])[]
): boolean {
  const [listing, metadata, page] = reads;
  if (!(listing && metadata && page && reads.every(([, response]) => response.status === 200))) return false;
  return (
    rows(object(listing[1].json).data).map(object).some(({ name }) => name === stream) &&
    Object.keys(object(metadata[1].json)).length > 0 &&
    Array.isArray(object(page[1].json).data)
  );
}

/**
 * Only decodable captured replies that omit freshness can support absence.
 * Missing or unrelated replies leave the case undecided.
 */
function freshnessNotAttached(
  fetched: Observation,
  records: readonly string[],
  stream: string,
  reads: readonly (readonly [string, PdppResponse])[]
): ReturnType<typeof whenFreshnessAbsent> {
  const decoded = freshnessAbsenceIsObserved(stream, reads);
  if (!decoded) {
    // `unobservable` stops the case when nothing failed; with a failure already seen, that failure decides it.
    return fetched.unobservable(NEEDS_FRESHNESS) as never;
  }
  return whenFreshnessAbsent(records, {
    outcome: "not-applicable",
    evidence: [
      {
        source: "Client stream listing, stream metadata and records page",
        observation: `${reads.map(([label]) => label).join(", ")} returned 200 and none carries a \`freshness\` member.`,
      },
    ],
    exchanges: reads.map(([, response]) => response.evidence),
  });
}

/** The surfaces whose freshness is an array, with their entries. */
const arraysOf = (carried: readonly Carried[]): readonly Listed[] =>
  carried.flatMap((surface) =>
    Array.isArray(surface.value) ? [{ ...surface, entries: surface.value.map(object) }] : []
  );

/** The surfaces of a client listing row and the responses given that carry a freshness member at all. */
function carriedOn(listing: PdppResponse, stream: string, others: readonly (readonly [string, PdppResponse])[]) {
  const row = rows(object(listing.json).data)
    .map(object)
    .find(({ name }) => name === stream);
  return [
    { label: "the stream listing", response: listing, value: listing.status === 200 ? row?.freshness : undefined },
    ...others.map(([label, response]) => ({ label, response, value: freshnessOf(response) })),
  ].filter(({ value }) => value !== undefined);
}

/** Compare only the per-instance timestamps whose stability Core 2187 specifies. */
function successTimes(entries: readonly unknown[]) {
  return entries
    .map(object)
    .map(({ instance_id: instanceId, last_success_at: value }) => ({ instanceId, value }))
    .sort((a, b) => byName(String(a.instanceId), String(b.instanceId)));
}

/** The scope comparison needs a value on both reads; null is a valid published value. */
export function compareObservedSuccessTimes(
  later: readonly unknown[],
  earlier: readonly unknown[]
): boolean | undefined {
  const after = successTimes(later);
  const before = successTimes(earlier);
  if (!(after.some(({ value }) => value !== undefined) && before.some(({ value }) => value !== undefined))) {
    return undefined;
  }
  return isDeepStrictEqual(after, before);
}

/** The RFC 9728 metadata URL of a resource identifier. */
function metadataUrlOf(resource: string): string {
  const url = new URL(resource);
  const path = url.pathname === "/" ? "" : url.pathname;
  return `${url.origin}/.well-known/oauth-protected-resource${path}`;
}

/** A judge for one record over responses another observation fetched. */
function judge(label: string, from: Observation, responses: readonly PdppResponse[]): Observation {
  const seen = new Observation(label, true);
  for (const response of responses) {
    seen.adopt(from, response);
  }
  return seen;
}

/**
 * Core 2193 permits, and does not require, `last_failure_at` in an owner freshness entry (8.10-10, a MAY whose own
 * condition is the owner response carrying it). Two decoded HTTP 200 owner reads (stream metadata and a sync page)
 * where no freshness entry carries the member show that this deployment does not use the permission (measured).
 */
function ownerFailureTimeUnused(
  metadata: PdppResponse,
  page: PdppResponse,
  freshnessArrays: number
): AssertionOutcome | undefined {
  const decoded =
    metadata.status === 200 &&
    page.status === 200 &&
    Object.keys(object(metadata.json)).length > 0 &&
    Array.isArray(object(page.json).data);
  const { trigger } = requirementRecord("8.10-10");
  if (!decoded || trigger.kind === "unconditional") {
    return undefined;
  }
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [
      {
        source: "Owner stream metadata and owner sync page",
        observation:
          freshnessArrays === 0
            ? "Both owner reads returned 200 and neither carries a `freshness` member, so no owner entry carries `last_failure_at`."
            : "Both owner reads returned 200 and no owner freshness entry carries `last_failure_at`.",
      },
    ],
    exchanges: [metadata.evidence, page.evidence],
  };
}

/**
 * The owner's view: freshness names the owner instance handles (8.L2183a). When last_failure_at is
 * used, the conditional table shape under Core 2185 is separate from permission to include it (8.10-10).
 */
async function ownerFreshness(family: ResourcesFamily): Promise<{
  readonly sameIds: AssertionOutcome;
  readonly failure: AssertionOutcome;
  readonly failureShape?: AssertionOutcome;
}> {
  const { streams: names } = family.fixture.cast;
  const fetched = new Observation("Owner stream metadata and sync page", true);
  const got: { metadata?: PdppResponse; page?: PdppResponse } = {};
  const fetchedOutcome = await observeLeg(fetched, async () => {
    const owner = needed(family.ownerToken, reason.control("resources.ownerToken", "Owner token for the store"));
    got.metadata = await fetched.get(family, `/streams/${names.primary}`, { token: owner });
    // The owner reads records through a session (RS-13); its first page names the instance of a record it holds.
    got.page = await fetched.get(family, `/streams/${names.primary}/records`, {
      token: owner,
      query: { changes_since: "beginning", limit: "1" },
    });
  });
  const { metadata, page } = got;
  if (metadata === undefined || page === undefined) {
    return { sameIds: fetchedOutcome, failure: fetchedOutcome };
  }
  const listed = arraysOf(
    [
      { label: "the owner's stream metadata", response: metadata, value: freshnessOf(metadata) },
      { label: "the owner's sync page", response: page, value: freshnessOf(page) },
    ].filter(({ value }) => value !== undefined)
  );
  const same = judge("Owner freshness instance identifiers", fetched, [metadata, page]);
  const authorized = family.fixture.ownerAuthorizedInstances?.[names.primary];
  if (listed.length === 0 || authorized === undefined) {
    same.unresolved("The complete owner-authorized instance inventory and an owner response carrying freshness");
  } else {
    for (const surface of listed) {
      const actual = new Set(surface.entries.map(({ instance_id }) => instance_id));
      same.expect(
        surface.entries.length === authorized.length && authorized.every((id) => actual.has(id)),
        `Freshness on ${surface.label} named each independently authorized owner instance exactly once.`,
        `Freshness on ${surface.label} omitted, repeated or added an owner instance.`,
        [surface.response]
      );
    }
  }
  const failure = judge("Owner last_failure_at", fetched, [metadata, page]);
  const stated = listed.flatMap((surface) =>
    surface.entries
      .filter((entry) => "last_failure_at" in entry)
      .map((entry) => ({ surface, value: entry.last_failure_at }))
  );
  if (stated.length === 0) {
    const unused = ownerFailureTimeUnused(metadata, page, listed.length);
    if (unused) {
      return { sameIds: same.outcome(), failure: unused };
    }
    failure.unresolved("An owner freshness entry that carries last_failure_at");
  }
  for (const { surface, value } of stated) {
    failure.expect(
      value === null || secondsOf(value) !== undefined,
      `last_failure_at on ${surface.label} was null or an RFC 3339 instant.`,
      `last_failure_at on ${surface.label} was neither null nor an RFC 3339 instant.`,
      [surface.response]
    );
  }
  const shape = failure.outcome();
  return {
    sameIds: same.outcome(),
    failure:
      shape.outcome === "fail"
        ? {
            outcome: "not-run",
            reason: reason.input(
              "optional-owner-failure-timestamp",
              "A decoded optional owner failure timestamp (Core 2193)"
            ),
          }
        : shape,
    ...(stated.length > 0 && { failureShape: shape }),
  };
}

// One grant over two instances, read on the listing, the stream metadata and a records page: what each freshness
// array names (8.L2179a-d), what a client entry may carry (8.L2185a, 8.L2193a), and the owner's view beside it.
const instancesCase: FamilyCase<"resources"> = {
  ...defineCase("freshness-lists-each-authorized-instance-once", INSTANCE_RECORDS, async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const stored = family.fixture.storedInstances ?? [instances.first, instances.second];
    const authorized = stored.includes(instances.second) ? [instances.first, instances.second] : [instances.first];
    // The server may not issue fan-in (Core 1184, 1398). On that named refusal each instance is read under its own
    // grant, which lists that instance alone, and the record is decided by every instance's reads.
    const issuedFor = await grantsOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: authorized },
    ]);
    const observe = async (grant: ResourceGrant, covered: readonly string[]) => {
      const { token } = grant;
      const authorized = covered;
      const authorizedHandles = authorized.map((instance) => servedHandle(grant, instance));
      const fetched = new Observation("Client stream listing, stream metadata and records page", true);
      const listing = await fetched.get(family, "/streams", { token });
      const metadata = await fetched.get(family, `/streams/${names.primary}`, { token });
      const page = await fetched.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "1" } });
      const carried = carriedOn(listing, names.primary, [
        ["the stream metadata", metadata],
        ["the records page", page],
      ]);
      if (carried.length === 0) {
        const reads = [
          ["the stream listing", listing],
          ["the stream metadata", metadata],
          ["the records page", page],
        ] as const;
        const absent = freshnessNotAttached(fetched, INSTANCE_RECORDS, names.primary, reads);
        if (!freshnessAbsenceIsObserved(names.primary, reads)) {
          return absent;
        }
        // Core 2193 is a prohibition on every client-token response, not on the freshness array alone, so it holds
        // without freshness and is judged on what these decoded responses carry (records' own data left out).
        const failureTime = judge("Failure times in client responses", fetched, [listing, metadata, page]);
        const bodies = [
          ["the stream listing", listing.json],
          ["the stream metadata", metadata.json],
          ["the records page envelope", { ...object(page.json), data: undefined }],
        ] as const;
        for (const [label, body] of bodies) {
          failureTime.expect(
            !carriesFailureTime(body),
            `No recognized failure-time member was found on ${label}.`,
            `${label} carried a failure timestamp.`,
            [listing, metadata, page]
          );
        }
        // 8.10-10 is the owner's permission, decided by the owner's own reads, not by client absence.
        const owner = await ownerFreshness(family);
        return { byRecord: { ...absent.byRecord, "8.L2193a": failureTime.outcome(), "8.10-10": owner.failure } };
      }
      const responses = carried.map(({ response }) => response);
      const listed = arraysOf(carried);
      const ids = (entries: readonly Entry[]) => entries.map(({ instance_id }) => instance_id);
      const each = (
        label: string,
        holds: (entries: readonly Entry[]) => boolean,
        success: string,
        failure: string,
        sample?: string
      ) => {
        const seen = judge(label, fetched, responses);
        if (listed.length < carried.length) {
          seen.unresolved("A freshness array on each client response that carries freshness");
        }
        for (const surface of listed) {
          seen.expect(holds(surface.entries), `${success} on ${surface.label}.`, `${failure} on ${surface.label}.`, [
            surface.response,
          ]);
        }
        return sample ? seen.sampledOutcome(FRESHNESS_INSTANCE_CASE, sample) : seen.outcome();
      };
      const kind = judge("The type of each freshness member", fetched, responses);
      for (const surface of carried) {
        kind.expect(
          Array.isArray(surface.value),
          `Freshness was an array on ${surface.label}.`,
          `Freshness was not an array on ${surface.label}.`,
          [surface.response]
        );
      }
      // Core 2175 lets a server attach the array to any of the three surfaces; the handle rule holds on each.
      const named = judge("The instance identifiers of a client record and its freshness", fetched, [
        page,
        ...responses,
      ]);
      const pageInstance = dataOf(page)[0]?.instance_id;
      if (listed.length === 0 || typeof pageInstance !== "string") {
        named.unresolved("A client record and a client response that carries a freshness array");
      } else {
        for (const surface of listed) {
          named.expect(
            authorizedHandles.includes(pageInstance) && ids(surface.entries).includes(pageInstance),
            `The record and freshness on ${surface.label} named the same independently issued client handle.`,
            `The record or freshness on ${surface.label} did not use the independently issued client handle.`,
            [page, surface.response]
          );
        }
      }
      const owned = await ownerFreshness(family);
      const shape = kind.outcome();
      const clientFailureTime = each(
        "last_failure_at in client freshness",
        (entries) => entries.every((entry) => !("last_failure_at" in entry)),
        "No client freshness entry carried last_failure_at",
        "A client freshness entry carried last_failure_at"
      );
      return {
        byRecord: {
          // Core 2175 permits attaching the array. A malformed array is judged by the
          // separate conditional instance-entry contract (Core 2179), not by permission to attach.
          "8.10-1":
            shape.outcome === "fail"
              ? {
                  outcome: "not-run" as const,
                  reason: reason.input("optional-freshness-array", "A decoded optional freshness array (Core 2175)"),
                }
              : shape,
          "8.L2179a": worst(
            shape,
            each(
              "Instances freshness names",
              (entries) => {
                const actual = new Set(ids(entries));
                return entries.length === authorizedHandles.length && authorizedHandles.every((id) => actual.has(id));
              },
              "Freshness named exactly the instances the grant authorizes, once each",
              "Freshness omitted, repeated or added an instance outside the authorized inventory",
              "Authorized handles on the sampled client freshness surfaces."
            )
          ),
          "8.L2179b": each(
            "Authorized instances freshness leaves out",
            (entries) => authorizedHandles.every((id) => ids(entries).includes(id)),
            "Freshness named every authorized instance",
            "Freshness left out an authorized instance",
            "The sampled client freshness arrays list the authorized handles even on a page that holds one record."
          ),
          "8.L2179c": each(
            "Instances freshness repeats",
            (entries) => new Set(ids(entries)).size === entries.length,
            "Freshness named each instance once",
            "Freshness named an instance more than once"
          ),
          "8.L2179d": each(
            "A stream member in freshness entries",
            (entries) => entries.every((entry) => !("stream" in entry)),
            "No freshness entry carried a stream member",
            "A freshness entry carried a stream member"
          ),
          "8.L2185a": owned.failureShape ? worst(clientFailureTime, owned.failureShape) : clientFailureTime,
          "8.L2193a": each(
            "Failure timestamps in client freshness",
            (entries) => entries.every((entry) => !carriesFailureTime(entry)),
            "No recognized failure-time member was found in the observed client freshness",
            "A client freshness entry carried a failure timestamp"
          ),
          "8.L2183a": worst(
            named.sampledOutcome(
              FRESHNESS_INSTANCE_CASE,
              "Pairwise handle equality on the sampled client record and freshness."
            ),
            owned.sameIds
          ),
          "8.10-10": owned.failure,
        },
      };
    };
    const parts: Awaited<ReturnType<typeof observe>>[] = [];
    for (const { grant, selections } of issuedFor.issued) {
      // biome-ignore lint/performance/noAwaitInLoops: each grant's reads are captured in order.
      parts.push(await observe(grant, selections[0]?.instanceIds ?? authorized));
    }
    const [only] = parts;
    if (parts.length === 1 && only) {
      return only;
    }
    const decided = parts.map((part) => part.byRecord);
    const keys = Object.keys(decided[0] ?? {});
    return {
      byRecord: Object.fromEntries(
        keys.map((key) => [
          key,
          joinOutcomes(decided.map((record) => (record as Record<string, AssertionOutcome>)[key] as AssertionOutcome)),
        ])
      ),
    };
  }),
  verdict: "per-record",
};

// One grant over one instance: the declared granularity (RS-16b, 8.L2048a, 8.10-5), what a client value says
// against it (8.L2195a, 8.L2195d, 8.L2195e, 8.10-6), and a change outside the grant that must not move it (8.L2187a).
const granularityCase: FamilyCase<"resources"> = {
  ...defineCase(
    "client-freshness-is-coarsened-to-one-declared-granularity",
    GRANULARITY_RECORDS,
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the per-record checks share the same declared interval and captured surfaces.
    async (family) => {
      const { instances, records, streams: names } = family.fixture.cast;
      const path = `/streams/${names.primary}/records`;
      const fetched = new Observation("Resource metadata, client stream listing and records page", true);
      const document = await fetched.raw(family, metadataUrlOf(family.resource));
      const { token } = await grantOf(family, [
        { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
      ]);
      const listing = await fetched.get(family, "/streams", { token });
      const listingAt = Date.now() / 1000;
      const metadata = await fetched.get(family, `/streams/${names.primary}`, { token });
      const metadataAt = Date.now() / 1000;
      const before = await fetched.get(family, path, { token, query: { limit: "10" } });
      const receivedAt = Date.now() / 1000;
      const received = new Map([
        [listing, listingAt],
        [metadata, metadataAt],
        [before, receivedAt],
      ]);
      const carried = carriedOn(listing, names.primary, [
        ["the stream metadata", metadata],
        ["the records page", before],
      ]);
      if (carried.length === 0) {
        return freshnessNotAttached(fetched, GRANULARITY_RECORDS, names.primary, [
          ["the stream listing", listing],
          ["the stream metadata", metadata],
          ["the records page", before],
        ]);
      }
      const listed = arraysOf(carried);
      const decodedDocument = document.status === 200 && Object.keys(object(document.json)).length > 0;
      const declared = object(document.json).pdpp_freshness_granularity_seconds;
      const granularity =
        decodedDocument && typeof declared === "number" && Number.isSafeInteger(declared) && declared > 0
          ? declared
          : undefined;

      const member = judge("pdpp_freshness_granularity_seconds in resource metadata", fetched, [document]);
      if (decodedDocument) {
        member.expect(
          declared !== undefined,
          "Resource metadata declared pdpp_freshness_granularity_seconds beside client freshness.",
          "Client responses carried freshness and resource metadata did not declare pdpp_freshness_granularity_seconds.",
          [document]
        );
      } else {
        member.unresolved("A decoded protected resource metadata document");
      }
      const integer = judge("The declared granularity's type and size", fetched, [document]);
      if (decodedDocument && declared !== undefined) {
        integer.expect(
          typeof declared === "number" && Number.isSafeInteger(declared) && declared >= LEAST_GRANULARITY,
          "pdpp_freshness_granularity_seconds was an integer of at least 3600.",
          "pdpp_freshness_granularity_seconds was not an integer of at least 3600.",
          [document]
        );
      } else {
        integer.unresolved("A declared pdpp_freshness_granularity_seconds");
      }
      const least = judge("The granularity client freshness is coarsened to", fetched, [document]);
      // The minimum is independently decidable for a numeric declaration, even when it is outside
      // the integer range usable for the alignment checks (for example zero or a fractional value).
      if (decodedDocument && typeof declared === "number") {
        least.expect(
          Number.isFinite(declared) && declared >= LEAST_GRANULARITY,
          "The declared numeric granularity was at least one hour.",
          "The declared numeric granularity was not at least one hour.",
          [document]
        );
      } else {
        least.unresolved("A declared numeric granularity");
      }

      const readable = (surfaces: readonly Listed[]) =>
        surfaces.flatMap((surface) =>
          surface.entries.flatMap((entry) => {
            const at = secondsOf(entry.last_success_at);
            return at === undefined ? [] : [{ surface, at }];
          })
        );
      const aligned = new Observation("Client freshness alignment across stream listing, metadata, and records", true);
      if (granularity === undefined) {
        aligned.unresolved("A declared granularity in whole seconds");
      } else if (listed.some(({ entries }) => entries.some(({ last_success_at }) => last_success_at !== null))) {
        for (const surface of listed) {
          aligned.adopt(fetched, surface.response);
          aligned.expect(
            surface.entries.every(
              ({ last_success_at }) => last_success_at === null || usesUtcBoundary(last_success_at, granularity)
            ),
            `All timestamps on ${surface.label} used UTC boundaries of the declared granularity.`,
            `Freshness on ${surface.label} did not give each entry a UTC boundary or a null last_success_at.`,
            [surface.response]
          );
        }
      } else {
        aligned.unresolved("A client freshness entry with a non-null last_success_at");
      }

      const ended = judge("A client last_success_at against the time it was read", fetched, [
        document,
        ...listed.map(({ response }) => response),
      ]);
      const readValues = readable(listed);
      if (granularity === undefined || readValues.length === 0) {
        ended.unresolved("A declared granularity and a readable last_success_at in client freshness");
      } else {
        for (const { surface, at } of readValues) {
          expectIntervalEnded(ended, surface, document, at + granularity, received.get(surface.response) ?? receivedAt);
        }
      }

      const stated = judge("The form of client last_success_at", fetched, [
        document,
        ...listed.map(({ response }) => response),
      ]);
      const values = listed.flatMap((surface) =>
        surface.entries
          .filter((entry) => "last_success_at" in entry)
          .map((entry) => ({ surface, value: entry.last_success_at }))
      );
      if (values.length === 0) {
        stated.unresolved("A client freshness entry that carries last_success_at");
      }
      for (const { surface, value } of values) {
        const at = secondsOf(value);
        if (value === null) {
          stated.expect(true, `last_success_at on ${surface.label} was null.`, "", [surface.response]);
        } else if (at === undefined) {
          stated.expect(false, "", `last_success_at on ${surface.label} was not an RFC 3339 instant.`, [
            surface.response,
          ]);
        } else if (granularity === undefined) {
          stated.unresolved("A declared granularity to place last_success_at in its interval");
        } else {
          expectIntervalEnded(
            stated,
            surface,
            document,
            floorTo(at, granularity) + granularity,
            received.get(surface.response) ?? receivedAt
          );
        }
      }

      const outside = judge("Client freshness across a change outside the grant", fetched, [before]);
      const kept = await observeLeg(outside, async () => {
        const write = needed(
          family.controls?.write,
          reason.control("resources.controls.write", "A control that changes the store's records")
        );
        const source = [before, metadata, listing]
          .map((response) => listed.find((surface) => surface.response === response))
          .find((surface) => surface !== undefined);
        if (source === undefined) {
          outside.unresolved("A client response that carries a freshness array");
          return;
        }
        const earlier = source.value as readonly unknown[];
        outside.adopt(fetched, source.response);
        const reread = async () => {
          if (source.response === before) {
            const response = await outside.get(family, path, { token, query: { limit: "10" } });
            return { response, value: freshnessOf(response) };
          }
          if (source.response === metadata) {
            const response = await outside.get(family, `/streams/${names.primary}`, { token });
            return { response, value: freshnessOf(response) };
          }
          const response = await outside.get(family, "/streams", { token });
          return { response, value: carriedOn(response, names.primary, [])[0]?.value };
        };
        await write({
          kind: "upsert",
          stream: names.primary,
          instanceId: instances.second,
          id: records.absent,
          data: { title: "Outside the grant" },
        });
        try {
          const { response: after, value: later } = await reread();
          const afterAt = Date.now() / 1000;
          if (!Array.isArray(later)) {
            outside.unresolved("A second client response that carries a freshness array");
            return;
          }
          const same = compareObservedSuccessTimes(later, earlier);
          if (same === undefined) {
            outside.unresolved("A last_success_at value on both client reads");
            return;
          }
          const step = granularity ?? LEAST_GRANULARITY;
          // A published value may advance only when an interval ends; across a boundary a change proves nothing.
          if (!same && floorTo(receivedAt, step) !== floorTo(afterAt, step)) {
            outside.unresolved("Two client reads inside one freshness interval");
            return;
          }
          outside.expect(
            same,
            "A change to records outside the grant left the client's freshness as it was.",
            "A change to records outside the grant moved the client's freshness.",
            [source.response, after]
          );
        } finally {
          await write({ kind: "remove", stream: names.primary, instanceId: instances.second, id: records.absent });
        }
      });

      const acrossSurfaces = aligned.outcome();
      const lastSuccess = stated.outcome();
      const receipts = judgeScopedFreshness(family.reviewReceipts?.freshness);
      return {
        byRecord: {
          "RS-16b": member.outcome(),
          "8.L2048a": worst(integer.outcome(), acrossSurfaces),
          "8.10-5": least.outcome(),
          "8.L2195a": acrossSurfaces,
          "8.L2195e": acrossSurfaces,
          "8.10-6": ended.outcome(),
          "8.L2195d": lastSuccess.outcome === "fail" ? lastSuccess : receipts["8.L2195d"],
          "8.L2187a": withReviewReceipt(kept, receipts["8.L2187a"]),
        },
      };
    }
  ),
  verdict: "per-record",
};

// When the first sync page publishes freshness, the next page must repeat its exact array.
const snapshotCase: FamilyCase<"resources"> = {
  ...defineCase("sync-session-repeats-its-freshness-snapshot", SNAPSHOT_RECORDS, async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const path = `/streams/${names.primary}/records`;
    const fetched = new Observation("Two pages of a client sync session", true);
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const first = await fetched.get(family, path, { token, query: { changes_since: "beginning", limit: "1" } });
    const decoded = (response: PdppResponse) => response.status === 200 && Array.isArray(object(response.json).data);
    const firstFreshness = object(first.json).freshness;
    if (decoded(first) && firstFreshness === undefined) {
      // Core 2175 makes attaching a MAY on each surface, and Core 2197 binds the session's pages to the array the
      // server attaches to them. A server that attaches none to its records pages, sync or ordinary, is not bound.
      // One that attaches it to an ordinary records page and not to the session's first page stays unverified.
      const plain = await fetched.get(family, path, { token, query: { limit: "1" } });
      if (decoded(plain) && object(plain.json).freshness === undefined) {
        return whenFreshnessAbsent(SNAPSHOT_RECORDS, {
          outcome: "not-applicable",
          evidence: [
            {
              source: "First client sync page and client records page",
              observation: "Both returned 200 and neither carries a `freshness` member.",
            },
          ],
          exchanges: [first.evidence, plain.evidence],
        });
      }
    }
    const opened = judge("The first page of a sync session", fetched, [first]);
    if (decoded(first) && firstFreshness !== undefined) {
      opened.expect(
        Array.isArray(firstFreshness),
        "The first sync page carried its freshness array.",
        "The first sync page carried freshness in a shape other than an array.",
        [first]
      );
    } else {
      opened.unresolved("A decoded first sync session page carrying the optional freshness array");
    }
    const repeated = judge("The pages of one sync session", fetched, [first]);
    const cursor = object(first.json).next_cursor;
    if (!decoded(first) || typeof cursor !== "string" || !Array.isArray(firstFreshness)) {
      repeated.unresolved("A first sync session page that carries freshness and a next_cursor");
    } else {
      const second = await fetched.get(family, path, {
        token,
        query: { changes_since: "beginning", cursor, limit: "1" },
      });
      repeated.adopt(fetched, second);
      if (decoded(second)) {
        repeated.expect(
          isDeepStrictEqual(object(second.json).freshness, firstFreshness),
          "The second page of the session repeated the first page's freshness.",
          "The second page of the session carried freshness other than the first page's.",
          [first, second]
        );
      } else {
        repeated.unresolved("A decoded second sync session page");
      }
    }
    return { byRecord: { "8.L2197a": opened.outcome(), "8.L2197b": repeated.outcome() } };
  }),
  verdict: "per-record",
};

export const FRESHNESS_CASES: readonly FamilyCase<"resources">[] = [instancesCase, granularityCase, snapshotCase];
