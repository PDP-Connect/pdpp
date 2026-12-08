// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 6: freshness (Core section 8.10). Which instances a freshness array names and what each entry may say,
// the granularity a client's view is coarsened to, and the snapshot a sync session repeats on every page.

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import {
  dataOf,
  defineCase,
  grantOf,
  input,
  Observation,
  object,
  observeLeg,
  rows,
  worst,
} from "./resource-family-kit.ts";

/** The least granularity Core allows a server to declare (8.L2048a). */
const LEAST_GRANULARITY = 3600;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/iu;
const FAILURE_MEMBER = /fail|error/iu;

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
function secondsOf(value: unknown): number | undefined {
  if (typeof value !== "string" || !INSTANT.test(value)) {
    return undefined;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed / 1000;
}

const floorTo = (seconds: number, granularity: number) => Math.floor(seconds / granularity) * granularity;
const freshnessOf = (response: PdppResponse) => (response.status === 200 ? object(response.json).freshness : undefined);
const byName = (a: string, b: string) => Number(a > b) - Number(a < b);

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

/** Freshness as one comparable string: entries in instance order, members in name order. */
function canonical(value: unknown): string {
  if (!Array.isArray(value)) {
    return JSON.stringify(value) || "";
  }
  const sorted = value
    .map(object)
    .map((entry) => Object.fromEntries(Object.entries(entry).sort(([a], [b]) => byName(a, b))))
    .sort((a, b) => byName(String(a.instance_id), String(b.instance_id)));
  return JSON.stringify(sorted);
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
 * The owner's view: its freshness names the instance identifiers its records carry (8.L2183a), and last_failure_at
 * is null or an instant (8.10-10).
 */
async function ownerFreshness(
  family: ResourcesFamily
): Promise<{ readonly sameIds: AssertionOutcome; readonly failure: AssertionOutcome }> {
  const { streams: names } = family.fixture.cast;
  const fetched = new Observation("Owner stream metadata and sync page", true);
  const got: { metadata?: PdppResponse; page?: PdppResponse } = {};
  const fetchedOutcome = await observeLeg(fetched, async () => {
    const owner = input(family.ownerToken, "Owner token for the store");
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
  const held = dataOf(page)[0]?.instance_id;
  if (listed.length === 0 || typeof held !== "string") {
    same.unresolved("An owner sync page that carries a record, and owner freshness to compare it with");
  } else {
    for (const surface of listed) {
      same.expect(
        surface.entries.some(({ instance_id }) => instance_id === held),
        `Freshness on ${surface.label} named the instance_id its records carry.`,
        `Freshness on ${surface.label} did not name the instance_id its records carry.`,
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
  return { sameIds: same.outcome(), failure: failure.outcome() };
}

// One grant over two instances, read on the listing, the stream metadata and a records page: what each freshness
// array names (8.L2179a-d), what a client entry may carry (8.L2185a, 8.L2193a), and the owner's view beside it.
const instancesCase: FamilyCase<"resources"> = {
  ...defineCase(
    "freshness-lists-each-authorized-instance-once",
    [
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
    ],
    async (family) => {
      const { instances, streams: names } = family.fixture.cast;
      const stored = family.fixture.storedInstances ?? [instances.first, instances.second];
      const authorized = stored.includes(instances.second) ? [instances.first, instances.second] : [instances.first];
      const { token } = await grantOf(family, [
        { name: names.primary, fields: ["id", "title"], instanceIds: authorized },
      ]);
      const fetched = new Observation("Client stream listing, stream metadata and records page", true);
      const listing = await fetched.get(family, "/streams", { token });
      const metadata = await fetched.get(family, `/streams/${names.primary}`, { token });
      const page = await fetched.get(family, `/streams/${names.primary}/records`, { token, query: { limit: "1" } });
      const carried = carriedOn(listing, names.primary, [
        ["the stream metadata", metadata],
        ["the records page", page],
      ]);
      if (carried.length === 0) {
        return fetched.unobservable("A client response that carries freshness");
      }
      const responses = carried.map(({ response }) => response);
      const listed = arraysOf(carried);
      const ids = (entries: readonly Entry[]) => entries.map(({ instance_id }) => instance_id);
      const each = (label: string, holds: (entries: readonly Entry[]) => boolean, success: string, failure: string) => {
        const seen = judge(label, fetched, responses);
        for (const surface of listed) {
          seen.expect(holds(surface.entries), `${success} on ${surface.label}.`, `${failure} on ${surface.label}.`, [
            surface.response,
          ]);
        }
        return seen.outcome();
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
      const named = judge("The instance identifiers of a client records page", fetched, [page]);
      const pageEntries = listed.find(({ response }) => response === page)?.entries;
      const pageInstance = dataOf(page)[0]?.instance_id;
      if (pageEntries === undefined || typeof pageInstance !== "string") {
        named.unresolved("A client records page that carries a record and a freshness array");
      } else {
        named.expect(
          ids(pageEntries).includes(pageInstance),
          "Freshness on the records page named the instance_id its records carry.",
          "Freshness on the records page did not name the instance_id its records carry.",
          [page]
        );
      }
      const owned = await ownerFreshness(family);
      return {
        byRecord: {
          "8.10-1": kind.outcome(),
          "8.L2179a": each(
            "Instances freshness names",
            (entries) => {
              const actual = new Set(ids(entries));
              return entries.length === authorized.length && authorized.every((id) => actual.has(id));
            },
            "Freshness named exactly the instances the grant authorizes, once each",
            "Freshness omitted, repeated or added an instance outside the authorized inventory"
          ),
          "8.L2179b": each(
            "Authorized instances freshness leaves out",
            (entries) => authorized.every((id) => ids(entries).includes(id)),
            "Freshness named every authorized instance",
            "Freshness left out an authorized instance"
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
          "8.L2185a": each(
            "last_failure_at in client freshness",
            (entries) => entries.every((entry) => !("last_failure_at" in entry)),
            "No client freshness entry carried last_failure_at",
            "A client freshness entry carried last_failure_at"
          ),
          "8.L2193a": each(
            "Failure or error information in client freshness",
            (entries) => entries.every((entry) => Object.keys(entry).every((key) => !FAILURE_MEMBER.test(key))),
            "No client freshness entry carried failure or error information",
            "A client freshness entry carried failure or error information"
          ),
          "8.L2183a": worst(named.outcome(), owned.sameIds),
          "8.10-10": owned.failure,
        },
      };
    }
  ),
  verdict: "per-record",
};

// One grant over one instance: the declared granularity (RS-16b, 8.L2048a, 8.10-5), what a client value says
// against it (8.L2195a, 8.L2195d, 8.L2195e, 8.10-6), and a change outside the grant that must not move it (8.L2187a).
const granularityCase: FamilyCase<"resources"> = {
  ...defineCase(
    "client-freshness-is-coarsened-to-one-declared-granularity",
    ["8.L2195a", "8.10-5", "8.10-6", "8.L2195d", "8.L2195e", "8.L2195f", "8.L2048a", "RS-16b", "8.L2187a"],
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
      const before = await fetched.get(family, path, { token, query: { limit: "10" } });
      const receivedAt = Date.now() / 1000;
      const carried = carriedOn(listing, names.primary, [["the records page", before]]);
      if (carried.length === 0) {
        return fetched.unobservable("A client response that carries freshness");
      }
      const listed = arraysOf(carried);
      const onPage = listed.filter(({ response }) => response === before);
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
      if (granularity === undefined) {
        least.unresolved("A declared granularity in whole seconds");
      } else {
        least.expect(
          granularity >= LEAST_GRANULARITY,
          "The declared granularity was at least one hour.",
          "The declared granularity was under one hour.",
          [document]
        );
      }

      const readable = (surfaces: readonly Listed[]) =>
        surfaces.flatMap((surface) =>
          surface.entries.flatMap((entry) => {
            const at = secondsOf(entry.last_success_at);
            return at === undefined ? [] : [{ surface, at }];
          })
        );
      const aligned = (label: string, surfaces: readonly Listed[]) => {
        const seen = judge(label, fetched, [document, ...surfaces.map(({ response }) => response)]);
        const values = readable(surfaces);
        if (granularity === undefined || values.length === 0) {
          seen.unresolved("A declared granularity and a readable client last_success_at");
          return seen.outcome();
        }
        for (const { surface, at } of values) {
          seen.expect(
            Number.isInteger(at) && at % granularity === 0,
            `last_success_at on ${surface.label} fell on a boundary of the declared granularity.`,
            `last_success_at on ${surface.label} did not fall on a boundary of the declared granularity.`,
            [surface.response, document]
          );
        }
        return seen.outcome();
      };

      const ended = judge("A client last_success_at against the time it was read", fetched, [
        document,
        ...onPage.map(({ response }) => response),
      ]);
      const pageValues = readable(onPage);
      if (granularity === undefined || pageValues.length === 0) {
        ended.unresolved("A declared granularity and a readable last_success_at on a client records page");
      } else {
        for (const { surface, at } of pageValues) {
          ended.expect(
            at + granularity <= receivedAt,
            `last_success_at on ${surface.label} began an interval that had ended when it was read.`,
            `last_success_at on ${surface.label} began an interval that had not ended when it was read.`,
            [surface.response, document]
          );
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
          stated.expect(
            floorTo(at, granularity) + granularity <= receivedAt,
            `last_success_at on ${surface.label} was an instant in an interval that had ended.`,
            `last_success_at on ${surface.label} was an instant in an interval that had not ended.`,
            [surface.response, document]
          );
        }
      }

      const outside = judge("Client freshness across a change outside the grant", fetched, [before]);
      const kept = await observeLeg(outside, async () => {
        const write = input(family.controls?.write, "A control that changes the store's records");
        const earlier = freshnessOf(before);
        if (!Array.isArray(earlier)) {
          outside.unresolved("A client records page that carries a freshness array");
          return;
        }
        await write({
          kind: "upsert",
          stream: names.primary,
          instanceId: instances.second,
          id: records.absent,
          data: { title: "Outside the grant" },
        });
        try {
          const after = await outside.get(family, path, { token, query: { limit: "10" } });
          const afterAt = Date.now() / 1000;
          const later = freshnessOf(after);
          if (!Array.isArray(later)) {
            outside.unresolved("A second client records page that carries a freshness array");
            return;
          }
          const same = canonical(later) === canonical(earlier);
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
            [before, after]
          );
        } finally {
          await write({ kind: "remove", stream: names.primary, instanceId: instances.second, id: records.absent });
        }
      });

      const acrossSurfaces = aligned("Client last_success_at on every surface against one granularity", listed);
      return {
        byRecord: {
          "RS-16b": member.outcome(),
          "8.L2048a": worst(integer.outcome(), acrossSurfaces),
          "8.10-5": least.outcome(),
          "8.L2195a": aligned("Client last_success_at on a records page against the granularity", onPage),
          "8.L2195e": acrossSurfaces,
          "8.10-6": ended.outcome(),
          "8.L2195d": stated.outcome(),
          "8.L2187a": kept,
        },
      };
    }
  ),
  verdict: "per-record",
};

// A plain page and a two-page sync session: the session's first page carries freshness when lists do (8.L2197a),
// and its second page repeats the first page's snapshot (8.L2197b).
const snapshotCase: FamilyCase<"resources"> = {
  ...defineCase("sync-session-repeats-its-freshness-snapshot", ["8.L2197a", "8.L2197b"], async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const path = `/streams/${names.primary}/records`;
    const fetched = new Observation("A client records page and a two-page sync session", true);
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const plain = await fetched.get(family, path, { token, query: { limit: "1" } });
    if (freshnessOf(plain) === undefined) {
      return fetched.unobservable("A client records page that carries freshness");
    }
    const first = await fetched.get(family, path, { token, query: { changes_since: "beginning", limit: "1" } });
    const decoded = (response: PdppResponse) => response.status === 200 && Array.isArray(object(response.json).data);
    const opened = judge("The first page of a sync session", fetched, [plain, first]);
    const firstFreshness = object(first.json).freshness;
    if (decoded(first)) {
      opened.expect(
        Array.isArray(firstFreshness),
        "The first page of a sync session carried a freshness array, as a plain page did.",
        "A plain page carried freshness and the first page of a sync session did not.",
        [plain, first]
      );
    } else {
      opened.unresolved("A decoded first sync session page");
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
          canonical(object(second.json).freshness) === canonical(firstFreshness),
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
