// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Whether a target offers owner filters (Core 2234: "Owner-token current-capability reads MAY accept exact filters
// ..."). One valid exact owner filter is sent as a probe. A 4xx refusal that serves no data shows the target does not
// offer the optional capability, so every duty that conditions on it has no trigger. The probe is measured once per
// family run and shared by the whole owner-filter group; a served filter leaves each case to judge the behavior.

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
  | { readonly kind: "not-offered"; readonly refusal: PdppResponse; readonly unfiltered: PdppResponse }
  | { readonly kind: "offered-or-undecided" };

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
  return ownerFilterRefused(refusal) ? { kind: "not-offered", refusal, unfiltered } : { kind: "offered-or-undecided" };
}

/** The measured answer as evidence, in the words of the refusal the product gave. */
export function ownerFilterEvidence(offer: Extract<OwnerFilterOffer, { kind: "not-offered" }>) {
  const { refusal, unfiltered } = offer;
  const { code } = errorOf(refusal);
  return {
    evidence: [
      {
        source: `${unfiltered.evidence.request.method} ${unfiltered.evidence.request.url} (owner token)`,
        observation: "The unfiltered owner read answered 200 with the fixture records.",
      },
      {
        source: `${refusal.evidence.request.method} ${refusal.evidence.request.url} (owner token)`,
        observation: `A valid exact owner filter on a declared scalar field was refused with HTTP ${refusal.status}${
          typeof code === "string" ? ` ${code}` : ""
        } and served no records: owner filters not offered (measured).`,
      },
    ] as const,
    exchanges: [unfiltered.evidence, refusal.evidence],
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
