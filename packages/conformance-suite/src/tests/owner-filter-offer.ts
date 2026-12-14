// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Whether a target offers owner filters (Core 2234: "Owner-token current-capability reads MAY accept exact filters
// on declared top-level scalar fields and range filters explicitly declared by current serving metadata"). Two
// observations make the absence. One valid exact owner filter is sent as a probe, and a 4xx refusal that serves no
// data shows exact filters are not offered. The owner metadata of every stream the fixture holds is then read: a
// stream that declares `query.range_filters` there offers range filters, whatever the exact probe showed, so the
// duties that condition on the capability stay with the cases to judge (a product that publishes a range filter
// and refuses it fails them). The probe is measured once per family run and shared by the whole owner-filter group;
// a served filter or an advertised range leaves each case to judge the behavior.

import type { ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import type { AssertionOutcome, CaseApplicability } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { decodedListReply, errorOf, Observation, object, rows } from "./resource-family-kit.ts";

type NotApplicable = Extract<AssertionOutcome, { outcome: "not-applicable" }>;

/** Replies that say nothing about the filter: the request itself was not served as a request. */
const NOT_A_FILTER_DECISION: ReadonlySet<number> = new Set([401, 403, 404, 408, 429]);

/** Capabilities whose absence excuses an owner-filter duty. The 2228 bundle is the older, wider wording. */
const FILTER_CAPABILITIES: ReadonlySet<string> = new Set([
  "owner-current-capability-filters",
  "owner-current-capability-reads",
]);

/** The Core 2234 optional capability, as the owner-filter records state it. */
export const OWNER_FILTERS_CONDITION = {
  coreLine: 2234,
  condition:
    "Owner-token current-capability reads MAY accept exact filters on declared top-level scalar fields and range filters explicitly declared by current serving metadata",
} as const;

export type OwnerFilterOffer =
  | {
      readonly kind: "not-offered";
      readonly refusal: PdppResponse;
      readonly unfiltered: PdppResponse;
      readonly metadata: readonly PdppResponse[];
    }
  | { readonly kind: "offered-or-undecided" };

/** Whether owner stream metadata publishes a range operator for at least one field (`query.range_filters`). */
export function declaresRangeFilter(metadata: PdppResponse): boolean {
  return Object.values(object(object(object(metadata.json).query).range_filters)).some(
    (operators) => rows(operators).length > 0
  );
}

/** The Core 2257 refusal codes for a filter the owner read does not accept. */
const FILTER_REFUSAL_CODES: ReadonlySet<unknown> = new Set(["invalid_request", "unknown_field"]);

/** A 4xx that refuses the filter with a Core filter-refusal code and carries no records. */
export function ownerFilterRefused(reply: Pick<PdppResponse, "status" | "json">): boolean {
  return (
    reply.status >= 400 &&
    reply.status < 500 &&
    !NOT_A_FILTER_DECISION.has(reply.status) &&
    FILTER_REFUSAL_CODES.has(object(object(reply.json).error).code) &&
    rows(object(reply.json).data).length === 0
  );
}

const measured = new WeakMap<ResourcesFamily, Promise<OwnerFilterOffer>>();

/** The shared probe. Measured once per family run, whichever owner-filter case asks first. */
export function measureOwnerFilterOffer(family: ResourcesFamily, owner: string): Promise<OwnerFilterOffer> {
  const existing = measured.get(family);
  if (existing) {
    return existing;
  }
  const pending = probeOwnerFilterOffer(family, owner);
  measured.set(family, pending);
  return pending;
}

async function probeOwnerFilterOffer(family: ResourcesFamily, owner: string): Promise<OwnerFilterOffer> {
  const { streams, titles, records } = family.fixture.cast;
  const seen = new Observation("Owner filter offer probe", true);
  const path = `/streams/${encodeURIComponent(streams.primary)}/records`;
  const unfiltered = await seen.get(family, path, { token: owner, query: { limit: "100" } });
  // Without a served unfiltered owner read the refusal could belong to the owner read, not the filter.
  const control =
    decodedListReply(unfiltered) && rows(object(unfiltered.json).data).some((row) => object(row).id === records.shared);
  if (!control) {
    return { kind: "offered-or-undecided" };
  }
  const refusal = await seen.get(family, path, {
    token: owner,
    query: { limit: "100", "filter[title]": titles.sharedFirst },
  });
  if (!ownerFilterRefused(refusal)) {
    return { kind: "offered-or-undecided" };
  }
  const metadata: PdppResponse[] = [];
  for (const { name } of family.fixture.streams) {
    // biome-ignore lint/performance/noAwaitInLoops: one owner metadata document per stream, in order.
    const reply = await seen.get(family, `/streams/${encodeURIComponent(name)}`, { token: owner });
    // An unreadable document leaves the capability undecided: the absence cannot rest on a reply that was not read.
    if (reply.status !== 200 || object(reply.json).name !== name || declaresRangeFilter(reply)) {
      return { kind: "offered-or-undecided" };
    }
    metadata.push(reply);
  }
  return { kind: "not-offered", refusal, unfiltered, metadata };
}

/** The measured answer as evidence, in the words of the refusal the product gave. */
export function ownerFilterEvidence(offer: Extract<OwnerFilterOffer, { kind: "not-offered" }>) {
  const { refusal, unfiltered, metadata } = offer;
  const { code } = errorOf(refusal);
  return {
    evidence: [
      {
        source: `${unfiltered.evidence.request.method} ${unfiltered.evidence.request.url} (owner token)`,
        observation: "The unfiltered owner read answered 200 with the fixture records.",
      },
      ...metadata.map((reply) => ({
        source: `${reply.evidence.request.method} ${reply.evidence.request.url} (owner token)`,
        observation: "The owner stream metadata declared no range filter under `query.range_filters`.",
      })),
      {
        source: `${refusal.evidence.request.method} ${refusal.evidence.request.url} (owner token)`,
        observation: `A valid exact owner filter on a declared scalar field was refused with HTTP ${refusal.status}${
          typeof code === "string" ? ` ${code}` : ""
        } and served no records: exact owner filters not offered (measured).`,
      },
    ] as const,
    exchanges: [unfiltered.evidence, ...metadata.map((reply) => reply.evidence), refusal.evidence],
  };
}

/**
 * Each record is excused by its own planned Core condition. A record whose trigger is not the owner-filter
 * capability keeps its duty and stays not run: the refusal says nothing about it.
 */
export function whenOwnerFiltersNotOffered(
  ids: readonly string[],
  offer: Extract<OwnerFilterOffer, { kind: "not-offered" }>
): Record<string, AssertionOutcome> {
  const absent = ownerFilterEvidence(offer);
  return Object.fromEntries(
    ids.map((id): [string, AssertionOutcome] => {
      const { trigger } = requirementRecord(id);
      const excused = trigger.kind === "optional-capability" && FILTER_CAPABILITIES.has(trigger.capability);
      return [
        id,
        excused
          ? ({
              outcome: "not-applicable",
              condition: { coreLine: trigger.coreLine, condition: trigger.condition },
              ...absent,
            } satisfies NotApplicable)
          : {
              outcome: "not-run",
              reason: reason.fixture(
                "owner-filter-trigger",
                `${id} does not condition on the owner-filter capability, so the refused owner filter does not decide it`
              ),
            },
      ];
    })
  );
}

/**
 * The applicability a legacy case reports when its own valid exact owner filter was refused (Core 2234). A case that
 * decides a wider, unconditional record names, in `recordEvidenceGap`, the sibling cases that decide it independently.
 */
export function ownerFilterRefusedApplicability(
  refusal: PdppResponse,
  field: string,
  recordEvidenceGap?: string
): CaseApplicability {
  const { code } = errorOf(refusal);
  return {
    condition: OWNER_FILTERS_CONDITION,
    evidence: [
      {
        source: `${refusal.evidence.request.method} ${refusal.evidence.request.url} (owner token)`,
        observation: `A valid exact owner filter on the declared field "${field}" was refused with HTTP ${refusal.status}${
          typeof code === "string" ? ` ${code}` : ""
        } and served no records: owner filters not offered (measured).`,
      },
    ],
    ...(recordEvidenceGap && { recordEvidenceGap }),
  };
}
