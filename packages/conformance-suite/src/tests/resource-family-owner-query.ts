// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { decidingRun } from "../harness/case-exchanges.ts";
import { established, needed, stop } from "../harness/case-stop.ts";
import type { OwnerQueryFixture, ResourcesFamily } from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { compareCodePoints, compareRecordSortValues } from "../harness/record-order.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { CaseStop } from "../harness/stop.ts";
import { reason } from "../report/verdict.ts";
import { measureOwnerExpansionOffer, whenOwnerExpansionNotOffered } from "./owner-expansion-offer.ts";
import { measureOwnerFilterOffer, ownerFilterRefused, whenOwnerFiltersNotOffered } from "./owner-filter-offer.ts";
import {
  dataOf,
  decodedListReply,
  defineCase,
  errorOf,
  grantOf,
  idsOf,
  joinOutcomes,
  matchesResourceError,
  matchesResourceErrorTable,
  Observation,
  object,
  observeLeg,
  rows,
} from "./resource-family-kit.ts";

type Query = Record<string, string>;
type Inspect = (probe: OwnerProbe) => Promise<void>;

const listPath = (stream: string) => `/streams/${encodeURIComponent(stream)}/records`;
const rowWith = (reply: PdppResponse, id: string) => dataOf(reply).find((row) => row.id === id);
const ownerList = (reply: PdppResponse) => decodedListReply(reply) && object(reply.json).object === "list";
const same = (a: readonly string[], b: readonly string[]) => JSON.stringify(a) === JSON.stringify(b);
const hasExactlyIds = (reply: PdppResponse, expected: readonly string[]) =>
  same(
    dataOf(reply)
      .map(({ id }) => String(id))
      .sort(compareCodePoints),
    [...expected].sort(compareCodePoints)
  );

export function refusedMixedOwnerProjection(status: number, servedRecords: number): boolean {
  return status === 400 && servedRecords === 0;
}

type OwnerRow = Readonly<Record<string, unknown>>;

function ownerRecordIdentity(row: OwnerRow): string | undefined {
  const { id, instance_id } = row;
  return typeof id === "string" && id && typeof instance_id === "string" && instance_id
    ? JSON.stringify([instance_id, id])
    : undefined;
}

function compareDateTimes(left: string, right: string): number {
  return compareRecordSortValues(left, right, 1, "date-time");
}

/** Select an actual inclusive lower bound with at least one observed valid instant on each side. */
export function ownerRangeWitness(
  baseline: readonly OwnerRow[]
): { readonly lower: string; readonly identities: readonly string[] } | undefined {
  const distinct = new Set<string>();
  const valid: { identity: string; value: string }[] = [];
  for (const row of baseline) {
    const identity = ownerRecordIdentity(row);
    if (identity === undefined || distinct.has(identity)) {
      return undefined;
    }
    distinct.add(identity);
    const value = object(row.data).created_at;
    // In the Core sort comparator a valid datetime sorts before null; invalid/missing values tie with null.
    if (typeof value === "string" && compareRecordSortValues(value, null, 1, "date-time") < 0) {
      valid.push({ identity, value });
    }
  }
  valid.sort((left, right) => compareDateTimes(left.value, right.value));
  const earliest = valid[0]?.value;
  const lower = earliest && valid.find(({ value }) => compareDateTimes(value, earliest) > 0)?.value;
  if (!lower) {
    return undefined;
  }
  return {
    lower,
    identities: valid.filter(({ value }) => compareDateTimes(value, lower) >= 0).map(({ identity }) => identity),
  };
}

export function matchesOwnerRange(rows: readonly OwnerRow[], expected: readonly string[]): boolean {
  if (expected.length === 0) {
    return false;
  }
  const returned: string[] = [];
  for (const row of rows) {
    const identity = ownerRecordIdentity(row);
    if (identity === undefined) {
      return false;
    }
    returned.push(identity);
  }
  return same(returned.sort(compareCodePoints), [...expected].sort(compareCodePoints));
}

export function hasOptionalTypedRangeBoundaries(format: unknown, ops: readonly unknown[]): boolean {
  return format === "date" && ops.includes("gt") && ops.includes("lte");
}

export function hasOtherInstanceWitness(rows: readonly OwnerRow[], id: string, parentInstance: unknown): boolean {
  return (
    typeof parentInstance === "string" &&
    parentInstance.length > 0 &&
    rows.some(
      (row) =>
        row.id === id &&
        typeof row.instance_id === "string" &&
        row.instance_id.length > 0 &&
        row.instance_id !== parentInstance
    )
  );
}

export function expansionStaysInParentInstance(parentInstance: unknown, children: readonly OwnerRow[]): boolean {
  return (
    typeof parentInstance === "string" &&
    parentInstance.length > 0 &&
    children.length > 0 &&
    children.every((row) => row.instance_id === parentInstance)
  );
}

export function hasComparableOwnerSortWitness(expected: readonly string[]): boolean {
  return new Set(expected).size >= 2;
}

class OwnerProbe extends Observation {
  readonly family: ResourcesFamily;
  private readonly owner: string;

  constructor(family: ResourcesFamily, owner: string, source: string) {
    super(source, true);
    this.family = family;
    this.owner = owner;
  }

  get primary() {
    return this.family.fixture.cast.streams.primary;
  }

  /** Each owner-query member is needed on its own: a target supplying only some members still reaches the legs that read them. */
  member<K extends "expansion" | "order" | "scope" | "view" | "changeView">(
    key: K,
    code: string,
    text: string
  ): NonNullable<OwnerQueryFixture[K]> {
    return needed(this.family.fixture.ownerQuery?.[key], reason.fixture(code, text)) as NonNullable<
      OwnerQueryFixture[K]
    >;
  }

  get expansion() {
    return this.member(
      "expansion",
      "owner-query-expansion-fixture",
      "An owner query expansion fixture with related, other-instance and out-of-scope witnesses"
    );
  }

  get scope() {
    return this.member(
      "scope",
      "owner-query-scope-fixture",
      "An owner query scope fixture with independently scoped owner credentials"
    );
  }

  get order() {
    return this.member(
      "order",
      "owner-query-order-fixture",
      "An owner query order fixture with seeded cursor-field values"
    );
  }

  get view() {
    return this.member("view", "owner-query-view-fixture", "A published owner view on the primary stream");
  }

  list(stream: string, query: Query = {}, token = this.owner) {
    return this.get(this.family, listPath(stream), { token, query: { limit: "100", ...query } });
  }

  async metadata(stream: string) {
    const response = await this.get(this.family, `/streams/${encodeURIComponent(stream)}`, { token: this.owner });
    this.control(
      response.status === 200 && object(response.json).name === stream,
      "published owner stream metadata",
      response
    );
    return { reply: response, document: object(response.json) };
  }

  control(matches: boolean, label: string, reply: PdppResponse) {
    if (!matches) {
      // The reply that broke the control stays with the stop, so the report shows what the product answered.
      const refused = stop.fixture("positive-control", `A positive control for ${label}`);
      throw new CaseStop(refused.outcome, { exchange: reply.evidence });
    }
    this.expect(true, `Observed the positive control for ${label}.`, "", [reply]);
  }

  decision(reply: PdppResponse, matches: boolean, label: string) {
    this.expectResponse(
      reply,
      matches && (ownerList(reply) || matchesResourceError(reply)),
      `Observed ${label}.`,
      `The reply contradicted ${label}.`,
      label
    );
  }

  refusal(reply: PdppResponse, matches: boolean, label: string) {
    this.expectResponse(reply, matches, `Observed ${label}.`, `The reply contradicted ${label}.`, label);
  }
}

/**
 * `ownerFilters` marks a case whose duties condition on the target offering owner filters (Core 2234). A refusal of
 * one valid exact owner filter, measured once for the whole group, excuses every record of the case. `ownerExpansion`
 * does the same for the Core 2239 expansion capability: metadata that declares no `query.expand` and a refused
 * `expand[]` request.
 */
function ownerCase(
  slug: string,
  checks: readonly [readonly [string, Inspect], ...(readonly [string, Inspect])[]],
  options: { readonly ownerFilters?: true; readonly ownerExpansion?: true } = {}
): FamilyCase<"resources"> {
  const ids: [string, ...string[]] = [checks[0][0], ...checks.slice(1).map(([id]) => id)];
  return {
    ...defineCase(slug, ids, async (family) => {
      const owner = needed(
        family.ownerToken,
        reason.control("resources.ownerToken", "An owner bearer for the disposable query fixture")
      );
      if (options.ownerFilters) {
        const offer = await measureOwnerFilterOffer(family, owner);
        if (offer.kind === "not-offered") {
          return { byRecord: whenOwnerFiltersNotOffered(ids, offer) };
        }
      }
      if (options.ownerExpansion) {
        const offer = await measureOwnerExpansionOffer(family, owner);
        if (offer.kind === "not-offered") {
          return { byRecord: whenOwnerExpansionNotOffered(ids, offer) };
        }
      }
      const checksByRecord = await Promise.all(
        checks.map(async ([id, inspect]) => {
          const probe = new OwnerProbe(family, owner, `Owner query (${id})`);
          return [id, await observeLeg(probe, () => inspect(probe))] as const;
        })
      );
      return { byRecord: Object.fromEntries(checksByRecord) };
    }),
    verdict: "per-record",
  };
}

// Core 2222–2223. Each form has to work independently before a mixed request can decide either clause.
const mutex: Inspect = async (probe) => {
  const id = probe.family.fixture.cast.records.shared;
  const { reply, document } = await probe.metadata(probe.primary);
  const fields = "created_at";
  const configuredView = probe.family.fixture.ownerQuery?.view;
  const definition = rows(document.views)
    .map(object)
    .find(
      (item) =>
        typeof item.id === "string" &&
        (!configuredView || item.id === configuredView) &&
        rows(item.fields).length > 0 &&
        !rows(item.fields).includes(fields)
    );
  const view = established(
    typeof definition?.id === "string" && definition.id,
    reason.fixture("published-view-distinct-plain-field", "A published view distinct from the plain field selection")
  );
  const required = rows(object(document.schema).required).filter((field): field is string => typeof field === "string");
  const viewFields = rows(definition?.fields).filter((field): field is string => typeof field === "string");
  probe.control(viewFields.length > 0, "a published distinct named view", reply);
  const viewOnly = await probe.list(probe.primary, { view });
  const fieldsOnly = await probe.list(probe.primary, { fields });
  const mixed = await probe.list(probe.primary, { view, fields });
  const keys = (response: PdppResponse) => Object.keys(object(rowWith(response, id)?.data)).sort(compareCodePoints);
  probe.control(
    ownerList(viewOnly) && same(keys(viewOnly), [...new Set([...required, ...viewFields])].sort(compareCodePoints)),
    "view-only projection",
    viewOnly
  );
  // The control shows the plain `fields` form works on its own: the selected field is returned and nothing beyond the
  // selection and the schema floor is. Whether the floor itself is added is another duty (8.L2223e), not this one's.
  probe.control(
    ownerList(fieldsOnly) &&
      keys(fieldsOnly).includes(fields) &&
      keys(fieldsOnly).every((key) => key === fields || required.includes(key)),
    "fields-only projection",
    fieldsOnly
  );
  probe.refusal(
    mixed,
    refusedMixedOwnerProjection(mixed.status, dataOf(mixed).length),
    "a refusal of simultaneous view and fields"
  );
};

// Core 2235 and 2257 separate the HTTP status duty from the error-code duty.
function invalidFilters(requireCode: boolean): Inspect {
  return async (probe) => {
    const { records, titles } = probe.family.fixture.cast;
    const { reply, document } = await probe.metadata(probe.primary);
    const fields = object(object(document.schema).properties);
    const unknown = "pdpp_probe_missing";
    const scalar = { "filter[title]": titles.sharedFirst };
    const accepted = await probe.list(probe.primary, scalar);
    // A target that offers no exact owner filter refuses the exact form as an unsupported parameter whatever the field,
    // so the field and operator shapes are sent in the range form that target does offer (Core 2234, 2241, 2257).
    const exactRefused = ownerFilterRefused(accepted);
    const candidates = exactRefused
      ? ([
          [{ [`filter[${unknown}][gte]`]: "2026-01-01T00:00:00Z" }, "unknown_field"],
          [{ "filter[folder][gte]": "value" }, "invalid_request"],
          [{ "filter[title][regex]": titles.sharedFirst }, "invalid_request"],
        ] as const)
      : ([
          [{ [`filter[${unknown}]`]: "value" }, "unknown_field"],
          [{ "filter[folder]": "value" }, "invalid_request"],
          [{ "filter[title][regex]": titles.sharedFirst }, "invalid_request"],
        ] as const);
    const refusals = await Promise.all(
      candidates.map(async ([query, code]) => ({ reply: await probe.list(probe.primary, query), code }))
    );
    probe.control(
      object(fields.title).type === "string" &&
        object(fields.folder).type === "object" &&
        !Object.hasOwn(fields, unknown),
      "declarations distinguishing scalar, non-scalar, and absent fields",
      reply
    );
    if (exactRefused) {
      // Exact owner filters are not offered (Core 2234 makes them optional). Range filters the metadata declares are
      // a separate offer, so the refusals below are meaningful only beside a declared range filter that is served.
      const ranges = object(object(document.query).range_filters);
      established(
        rows(ranges.created_at).includes("gte"),
        reason.fixture("declared-owner-range-field", "A date-time field with a declared inclusive lower range")
      );
      const baseline = await probe.list(probe.primary);
      const { lower } = established(
        ownerRangeWitness(dataOf(baseline)),
        reason.fixture(
          "owner-range-baseline-instants",
          "A complete owner baseline with distinct instance/key pairs and two distinct valid date-time instants"
        )
      );
      const served = await probe.list(probe.primary, { "filter[created_at][gte]": lower });
      probe.control(ownerList(served), "a declared range filter served beside the refused exact filter", served);
    } else {
      probe.control(
        ownerList(accepted) && hasExactlyIds(accepted, [records.shared]),
        "the matching exact scalar filter",
        accepted
      );
    }
    for (const { reply: refusal, code } of refusals) {
      probe.refusal(
        refusal,
        requireCode ? matchesResourceError(refusal, code) : refusal.status === 400,
        requireCode ? `400 ${code} for an invalid owner filter` : "HTTP 400 for an invalid owner filter shape"
      );
    }
  };
}

function isolatedOwnerScopes({ insideIdentity, outside }: NonNullable<OwnerQueryFixture["scope"]>) {
  const inside = needed(
    insideIdentity,
    reason.fixture(
      "independently-seeded-identity-scope-owner",
      "Independently seeded identity of the in-scope owner record"
    )
  );
  const axes = ["subject", "source", "connection"] as const;
  for (const axis of axes) {
    const partner = outside.find(({ boundary }) => boundary === axis)?.identity;
    established(
      partner && axes.every((dimension) => (partner[dimension] !== inside[dimension]) === (dimension === axis)),
      reason.fixture("seeded-owner-witness-differs-only", `A seeded owner witness that differs only in ${axis}`)
    );
  }
  return outside;
}

// Core 2236: subject, source and connection scope are enforced independently. Each scope the target arranged is
// judged; a product that mints one owner subject has no second subject to name, and its recorded owner-credential
// exchange stands for that leg (the same single-owner-subject rule as the owner blob and authenticated-scope cases).
const ownerScope: Inspect = async (probe) => {
  const { stream, inside, insideIdentity, insideToken, outside } = probe.scope;
  const own = needed(
    insideIdentity,
    reason.fixture(
      "independently-seeded-identity-scope-owner",
      "Independently seeded identity of the in-scope owner record"
    )
  );
  const axes = ["subject", "source", "connection"] as const;
  const arranged = axes.filter((axis) => outside.some(({ boundary }) => boundary === axis));
  established(
    arranged.length > 0,
    reason.fixture("seeded-owner-witness-differs-only", "A seeded owner witness that differs in one scope")
  );
  for (const axis of arranged) {
    const partner = outside.find(({ boundary }) => boundary === axis)?.identity;
    established(
      partner &&
        axes.every(
          (dimension) =>
            // A connection belongs to one source, so a partner source may name another connection too.
            (axis === "source" && dimension === "connection") ||
            (partner[dimension] !== own[dimension]) === (dimension === axis)
        ),
      reason.fixture("seeded-owner-witness-differs-only", `A seeded owner witness that differs only in ${axis}`)
    );
  }
  const unarranged = axes.filter((axis) => !arranged.includes(axis));
  if (unarranged.length > 0) {
    const exchange = needed(
      unarranged.length === 1 && unarranged[0] === "subject" ? probe.family.fixture.ownerQuery?.ownerSubjectExchange : undefined,
      reason.fixture("seeded-owner-witness-differs-only", `A seeded owner witness that differs only in ${unarranged[0]}`)
    );
    await decidingRun(exchange);
    probe.expect(
      true,
      "The second-subject leg does not apply (single-owner-subject): the recorded owner-credential exchange takes only a source and returns one bearer, so the owner has one subject and no second subject to name.",
      ""
    );
  }
  const local = await probe.list(stream, {}, insideToken);
  const controls = await Promise.all(
    outside.map(async ({ token, id, boundary, stream: own }) => ({
      id,
      boundary,
      response: await probe.list(own ?? stream, {}, token),
    }))
  );
  probe.control(ownerList(local) && Boolean(rowWith(local, inside)), "the in-scope record", local);
  for (const { id, boundary, response } of controls) {
    probe.control(
      ownerList(response) && Boolean(rowWith(response, id)),
      `a record visible under its own ${boundary} context`,
      response
    );
  }
  probe.decision(
    local,
    controls.every(({ id }) => !rowWith(local, id)),
    "an owner list restricted by subject, source, and connection"
  );
};

function firstOwnerRecord(probe: OwnerProbe, reply: PdppResponse) {
  const { records, instances } = probe.family.fixture.cast;
  return dataOf(reply).find(({ id, instance_id }) => id === records.shared && instance_id === instances.first);
}

const noClientProjection: Inspect = async (probe) => {
  const { instances, records } = probe.family.fixture.cast;
  const required = probe.family.fixture.streams.find(({ name }) => name === probe.primary)?.requiredFields ?? [];
  established(
    !required.includes("body"),
    reason.fixture(
      "optional-stored-body-outside-narrow",
      "An optional stored body outside the narrow client field selection"
    )
  );
  const { token } = await grantOf(probe.family, [
    { name: probe.primary, fields: [...new Set([...required, "id", "title"])], instanceIds: [instances.first] },
  ]);
  const client = await probe.list(probe.primary, {}, token);
  const baseline = await probe.list(probe.primary);
  const sparse = await probe.list(probe.primary, { fields: "body" });
  const clientData = object(rowWith(client, records.shared)?.data);
  const { body } = object(firstOwnerRecord(probe, baseline)?.data);
  probe.control(
    ownerList(client) && typeof clientData.title === "string" && !Object.hasOwn(clientData, "body"),
    "a narrow client grant",
    client
  );
  probe.control(ownerList(baseline) && typeof body === "string", "a populated owner read", baseline);
  probe.decision(
    sparse,
    ownerList(sparse) && object(firstOwnerRecord(probe, sparse)?.data).body === body,
    "an owner field selection outside the client grant"
  );
};

// Core 410, 449 and 2223: judge the schema floor separately from the absence of a client grant. The floor is the
// schema-required set the product publishes in this run on the owner stream metadata, not the fixture's inventory.
const ownerSchemaFloor: Inspect = async (probe) => {
  const { document } = await probe.metadata(probe.primary);
  const required = rows(object(document.schema).required).filter((field): field is string => typeof field === "string");
  established(
    required.length > 0 && !required.includes("body"),
    reason.fixture(
      "nonempty-schema-floor-distinct-selected",
      "A nonempty schema floor, published on the owner stream metadata, distinct from the selected field"
    )
  );
  const baseline = await probe.list(probe.primary);
  const full = object(firstOwnerRecord(probe, baseline)?.data);
  probe.control(
    ownerList(baseline) && typeof full.body === "string" && required.every((field) => Object.hasOwn(full, field)),
    "a populated owner record with the published required fields",
    baseline
  );
  const sparse = await probe.list(probe.primary, { fields: "body" });
  const sparseRecord = firstOwnerRecord(probe, sparse);
  probe.control(ownerList(sparse) && Boolean(sparseRecord), "the same decoded owner record on a sparse read", sparse);
  const selected = object(sparseRecord?.data);
  probe.decision(
    sparse,
    required.every((field) => Object.hasOwn(selected, field) && isDeepStrictEqual(selected[field], full[field])),
    "the schema-required fields and their original values in an owner sparse projection"
  );
};

// Core 2241 uses the current published per-field operator list.
const declaredRange: Inspect = async (probe) => {
  const { reply, document } = await probe.metadata(probe.primary);
  const ranges = object(object(document.query).range_filters);
  const property = object(object(object(document.schema).properties).created_at);
  probe.control(
    property.format === "date-time" && rows(ranges.created_at).includes("gte"),
    "a date-time field with a declared inclusive lower range",
    reply
  );
  const baseline = await probe.list(probe.primary);
  probe.control(
    ownerList(baseline) && object(baseline.json).has_more === false,
    "a complete baseline of current owner records",
    baseline
  );
  const { lower, identities } = established(
    ownerRangeWitness(dataOf(baseline)),
    reason.fixture(
      "owner-range-baseline-instants",
      "A complete owner baseline with distinct instance/key pairs and two distinct valid date-time instants"
    )
  );
  const declared = await probe.list(probe.primary, { "filter[created_at][gte]": lower });
  const undeclared = await probe.list(probe.primary, { "filter[title][gte]": "Bravo" });
  const unlistedOperator = await probe.list(probe.primary, { "filter[created_at][lte]": lower });
  probe.expectResponse(
    declared,
    ownerList(declared) && object(declared.json).has_more === false && matchesOwnerRange(dataOf(declared), identities),
    "The declared range returned exactly the expected records at and above its bound.",
    "The declared range did not return exactly the expected records at and above its bound.",
    "a response to the declared owner range"
  );
  if (!rows(ranges.title).includes("gte")) {
    probe.refusal(
      undeclared,
      matchesResourceError(undeclared, "invalid_request"),
      "a refused range on an undeclared scalar field"
    );
  }
  if (!rows(ranges.created_at).includes("lte")) {
    probe.refusal(
      unlistedOperator,
      matchesResourceError(unlistedOperator, "invalid_request"),
      "a refused range operator absent from the field's declaration"
    );
  }
};

// Core 1499–1515, 2241 and 2601. Use independent frozen expectations and separate valid and invalid bounds.
const typedRange: Inspect = async (probe) => {
  const { probes, constrained } = probe.family.fixture.cast.time;
  established(
    probes.length > 0 && constrained.length > 0,
    reason.fixture(
      "synthetic-date-date-time-rows",
      "Synthetic date and date-time rows with independent comparison expectations"
    )
  );
  const formats = new Set<string>();
  const comparisons: { combined: PdppResponse; expected: readonly string[] }[] = [];
  const invalid: PdppResponse[] = [];
  const boundaryChecks: { reply: PdppResponse; expected: readonly string[] }[] = [];
  for (const { stream, field, range, expected } of probes) {
    // biome-ignore lint/performance/noAwaitInLoops: read the declaration before building this stream's range controls.
    const { reply, document } = await probe.metadata(stream);
    const { format } = object(object(object(document.schema).properties)[field]);
    const ops = rows(object(object(document.query).range_filters)[field]);
    probe.control(
      (format === "date" || format === "date-time") && ops.includes("gte") && ops.includes("lt"),
      "a typed range declaration",
      reply
    );
    formats.add(String(format));
    if (hasOptionalTypedRangeBoundaries(format, ops)) {
      const [equal, greater] = await Promise.all([
        probe.list(stream, { [`filter[${field}][gte]`]: range.since, [`filter[${field}][lte]`]: range.since }),
        probe.list(stream, { [`filter[${field}][gt]`]: range.since, [`filter[${field}][lt]`]: range.until }),
      ]);
      boundaryChecks.push(
        { reply: equal, expected: expected.slice(0, 1) },
        { reply: greater, expected: expected.slice(1) }
      );
    }
    const baseline = await probe.list(stream);
    const lower = await probe.list(stream, { [`filter[${field}][gte]`]: range.since });
    const upper = await probe.list(stream, { [`filter[${field}][lt]`]: range.until });
    const combined = await probe.list(stream, {
      [`filter[${field}][gte]`]: range.since,
      [`filter[${field}][lt]`]: range.until,
    });
    probe.control(
      ownerList(baseline) &&
        expected.every((id) => Boolean(rowWith(baseline, id))) &&
        dataOf(baseline).length > expected.length,
      "a populated typed stream with included and excluded rows",
      baseline
    );
    probe.expectResponse(
      lower,
      ownerList(lower),
      "The lower bound was accepted.",
      "The declared lower bound was refused.",
      "a reply to the declared lower bound"
    );
    probe.expectResponse(
      upper,
      ownerList(upper),
      "The upper bound was accepted.",
      "The declared upper bound was refused.",
      "a reply to the declared upper bound"
    );
    comparisons.push({ combined, expected });
  }
  established(
    formats.size === 2,
    reason.fixture("both-date-date-time-range", "Both a date and a date-time range declaration")
  );
  for (const sample of constrained) {
    const { stream, field, range, valid } = sample;
    const isDate = range.since.length === 10;
    const values = isDate ? ["2026-02-30", "2026-03-01T00:00:00Z"] : ["2016-12-30T23:59:60Z", "2026-05-05"];
    // biome-ignore lint/performance/noAwaitInLoops: confirm a valid bound for this format before testing invalid bounds.
    const clean = await probe.list(stream, { [`filter[${field}][gte]`]: range.since });
    const baseline = await probe.list(stream);
    probe.control(
      ownerList(baseline) && sample.invalid.every(({ id }) => Boolean(rowWith(baseline, id))),
      "invalid or null stored values before filtering",
      baseline
    );
    probe.expectResponse(
      clean,
      ownerList(clean) && Boolean(rowWith(clean, valid)) && sample.invalid.every(({ id }) => !rowWith(clean, id)),
      "The typed range included the valid row and excluded the invalid stored values.",
      "The typed range refused the valid bound or returned the wrong rows for the invalid stored values.",
      "a reply to the valid typed range over valid and invalid stored values"
    );
    invalid.push(
      ...(await Promise.all(values.map((value) => probe.list(stream, { [`filter[${field}][gte]`]: value }))))
    );
  }
  for (const { combined, expected } of comparisons) {
    probe.decision(
      combined,
      hasExactlyIds(combined, expected),
      "calendar-date or exact-instant comparisons over the bounded rows"
    );
  }
  for (const { reply, expected } of boundaryChecks) {
    probe.decision(reply, hasExactlyIds(reply, expected), "strict lower and inclusive upper boundaries");
  }
  for (const response of invalid) {
    probe.decision(
      response,
      response.status === 400 && errorOf(response).code === "invalid_request",
      "a refused invalid typed bound"
    );
  }
};

/**
 * The records an expanded has-many relation holds. Core fixes only that expansions appear under the parent's `expanded`
 * key (Core 2224), not the value's shape, so both an array of records and a list envelope (`{ object: "list", data }`)
 * are read.
 */
const expandedRows = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : rows(object(value).data));

const expandedIds = (response: PdppResponse, parent: string, relation: string) =>
  expandedRows(object(rowWith(response, parent)?.expanded)[relation]).map((row) => object(row).id);

type ExpansionCheck = "structural" | "limit" | "instance" | "undeclared" | "scope";

function relationship(check: ExpansionCheck): Inspect {
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: the expansion checks share the declared positive join and branch by Core duty.
  return async (probe) => {
    const { stream, parent, many, one, structuralOnly, undeclared, sameInstance, otherInstance } = probe.expansion;
    const { reply, document } = await probe.metadata(stream);
    const relationships = rows(document.relationships).map(object);
    const expansions = rows(object(document.query).expand).map(object);
    const capability = (name: string) => expansions.some((entry) => entry.name === name);
    const relation = (name: string) => relationships.find((entry) => entry.name === name);
    const manyQuery = { "expand[]": many };
    const expanded = await probe.list(stream, manyQuery);
    const joined = expandedIds(expanded, parent, many);
    probe.control(
      relation(many)?.cardinality === "has_many" && capability(many),
      "a declared has-many expansion",
      reply
    );
    probe.control(
      ownerList(expanded) && sameInstance.every((id) => joined.includes(id)),
      "ordinary declared expansion of known related records",
      expanded
    );
    if (check === "instance" || check === "scope") {
      const related = relation(many)?.stream;
      const relatedStream = established(
        typeof related === "string" && related,
        reason.fixture("declared-expansion-target-stream", "The declared expansion target stream")
      );
      if (check === "instance") {
        established(
          sameInstance.length > 0,
          reason.fixture(
            "same-instance-expansion-positive-control",
            "At least one known related record in the parent's instance"
          )
        );
        const parentRow = rowWith(expanded, parent);
        const visible = await probe.list(relatedStream);
        probe.control(
          ownerList(visible) && hasOtherInstanceWitness(dataOf(visible), otherInstance, parentRow?.instance_id),
          "a related witness visible directly in another instance",
          visible
        );
        const joinedRows = expandedRows(object(parentRow?.expanded)[many]).map(object);
        probe.decision(
          expanded,
          expansionStaysInParentInstance(parentRow?.instance_id, joinedRows),
          "an expansion confined to the parent record's instance"
        );
      } else {
        const witnesses = isolatedOwnerScopes(probe.scope);
        const ids: string[] = [];
        for (const { token, boundary, expansionId } of witnesses) {
          const id = needed(
            expansionId,
            reason.fixture(
              "related-record-seeded-independently-scoped",
              `A related record seeded in the independently scoped ${boundary} context`
            )
          );
          // biome-ignore lint/performance/noAwaitInLoops: each witness is read with its own owner credential.
          const visible = await probe.list(relatedStream, {}, token);
          probe.control(
            ownerList(visible) && Boolean(rowWith(visible, id)),
            `a related row with its own ${boundary} scope`,
            visible
          );
          ids.push(id);
        }
        probe.decision(
          expanded,
          ids.every((id) => !joined.includes(id)),
          "an expansion that preserves owner scope"
        );
      }
      return;
    }
    if (check === "limit") {
      const allowed = await probe.list(stream, { ...manyQuery, [`expand_limit[${many}]`]: "1" });
      const oneOnly = await probe.list(stream, { "expand[]": one });
      const denied = await probe.list(stream, { "expand[]": one, [`expand_limit[${one}]`]: "1" });
      probe.control(
        relation(one)?.cardinality === "has_one" && capability(one),
        "a separately declared has-one expansion",
        reply
      );
      probe.control(
        ownerList(oneOnly) && object(object(rowWith(oneOnly, parent)?.expanded)[one]).id === sameInstance[0],
        "the has-one expansion without a limit",
        oneOnly
      );
      probe.control(
        ownerList(allowed) && expandedIds(allowed, parent, many).length === 1,
        "a working limit on the has-many expansion",
        allowed
      );
      probe.decision(
        denied,
        denied.status === 400 && ["invalid_request", "invalid_expand"].includes(String(errorOf(denied).code)),
        "a refusal of a limit on the has-one expansion"
      );
      return;
    }
    const target = check === "structural" ? structuralOnly : undeclared;
    probe.control(
      Boolean(relation(target)) === (check === "structural") && !capability(target),
      check === "structural" ? "a listed relation absent from query.expand" : "an undeclared relation name",
      reply
    );
    const refused = await probe.list(stream, { "expand[]": target });
    probe.refusal(
      refused,
      refused.status === 400 && errorOf(refused).code === "invalid_expand",
      "a refusal to expand a relation absent from query.expand"
    );
  };
}

// This error check needs advertised capabilities and actual reads, so it can also run on an adapter
// that does not provide the stand-in's independently seeded owner-query controls.
const invalidExpandError: Inspect = async (probe) => {
  const stream = probe.family.fixture.ownerQuery?.expansion?.stream ?? probe.primary;
  const { document, reply } = await probe.metadata(stream);
  const expansionNames = rows(object(document.query).expand).map((entry) => object(entry).name);
  const expandable = expansionNames.find((name): name is string => typeof name === "string");
  const relationships = rows(document.relationships)
    .map((entry) => object(entry).name)
    .filter((name): name is string => typeof name === "string");
  const structural = relationships.find((name) => !expansionNames.includes(name));
  // Without a declared relation every requested relation is undeclared, so the refusal is judged alone.
  const undeclared = "pdpp_conformance_undeclared_relation";
  const target = structural ?? undeclared;
  probe.control(
    !expansionNames.includes(target),
    structural ? "a structural relation that is not in query.expand" : "a relation name absent from query.expand",
    reply
  );
  if (expandable !== undefined) {
    const expanded = await probe.list(stream, { "expand[]": expandable });
    probe.control(
      ownerList(expanded) && dataOf(expanded).some((row) => Object.hasOwn(object(row.expanded), expandable)),
      "a working declared expansion on the same stream",
      expanded
    );
  }
  const refused = await probe.list(stream, { "expand[]": target });
  probe.refusal(
    refused,
    matchesResourceErrorTable(refused, "invalid_expand"),
    "HTTP 400 invalid_expand with type invalid_request_error for a relation absent from query.expand"
  );
};

const currentSort: Inspect = async (probe) => {
  const { stream, field, ascending, descending, keyOnly } = probe.order;
  established(
    hasComparableOwnerSortWitness(ascending) &&
      hasComparableOwnerSortWitness(descending) &&
      (!keyOnly || hasComparableOwnerSortWitness(keyOnly.descending)),
    reason.fixture(
      "distinct-owner-sort-witnesses",
      "At least two distinguishable records in each owner ordering the fixture asks this case to verify"
    )
  );
  const { reply, document } = await probe.metadata(stream);
  probe.control(document.cursor_field === field, "the published current cursor field", reply);
  for (const [query, expected] of [
    [{ order: "asc" }, ascending],
    [{ order: "desc" }, descending],
    [{}, descending],
  ] as const satisfies readonly (readonly [Query, readonly string[]])[]) {
    // biome-ignore lint/performance/noAwaitInLoops: traverse each order from its own initial page.
    const baseline = await probe.list(stream, query);
    probe.control(
      ownerList(baseline) && same([...idsOf(baseline)].sort(compareCodePoints), [...expected].sort(compareCodePoints)),
      "the owner sort witnesses across instances",
      baseline
    );
    const items: string[] = [];
    const pages: PdppResponse[] = [];
    let cursor: string | undefined;
    for (const _expectedRecord of expected) {
      // biome-ignore lint/performance/noAwaitInLoops: each request depends on the previous page cursor.
      const page = await probe.list(stream, { ...query, limit: "1", ...(cursor && { cursor }) });
      if (!ownerList(page)) {
        probe.decision(page, false, "a usable owner continuation under the same sort");
        return;
      }
      pages.push(page);
      items.push(...idsOf(page));
      const next = object(page.json).next_cursor;
      cursor = typeof next === "string" && next ? next : undefined;
      if (!cursor) {
        break;
      }
    }
    probe.expect(
      same(items, expected) &&
        cursor === undefined &&
        pages.every(
          (page, index) => dataOf(page).length === 1 && object(page.json).has_more === index < pages.length - 1
        ),
      "The owner traversed the current cursor field order, using instance and key for ties.",
      "The owner pages diverged from the current cursor field and its tie-breakers.",
      [baseline, ...pages]
    );
  }
  if (keyOnly) {
    const { reply: metadataReply, document: keyOnlyMetadata } = await probe.metadata(keyOnly.stream);
    probe.control(!("cursor_field" in keyOnlyMetadata), "a stream with no owner cursor field", metadataReply);
    const listed = await probe.list(keyOnly.stream);
    probe.refusal(
      listed,
      ownerList(listed) && same(idsOf(listed), keyOnly.descending),
      "default key order without a current cursor field"
    );
  }
};

/** Two ids of one instance whose order by Unicode code point differs from their order by UTF-16 code unit. */
export function hasCodePointWitness(handles: readonly string[]): boolean {
  const byInstance = new Map<string, string[]>();
  for (const handle of handles) {
    const at = handle.indexOf("/");
    byInstance.set(handle.slice(0, at), [...(byInstance.get(handle.slice(0, at)) ?? []), handle.slice(at + 1)]);
  }
  return [...byInstance.values()].some((ids) =>
    ids.some((a) => ids.some((b) => compareCodePoints(a, b) < 0 && a > b))
  );
}

/**
 * Core 2245: an owner list of a stream with no current cursor field orders by `instance_id`, then canonical key, in the
 * direction `order` selects, comparing both by Unicode code point (Core 2245, last sentence). The stream's records are
 * the fixture's: keys held in both instances, and two keys that order one way by code point and the other by code
 * unit. Each of the default, ascending and descending lists is walked one record per page, so a server that orders
 * the pages by key first, by code unit, or differently from one page to the next, is caught on the page it breaks.
 */
const ownerKeyOrder: Inspect = async (probe) => {
  const { keyOnly } = probe.order;
  needed(keyOnly, reason.fixture("owner-key-only-stream", "An owner stream with no current cursor field and its expected key order"));
  const { stream, descending } = keyOnly as NonNullable<typeof keyOnly>;
  established(
    hasComparableOwnerSortWitness(descending) && hasCodePointWitness(descending),
    reason.fixture(
      "owner-code-point-key-witness",
      "Two keys of one instance that order differently by Unicode code point and by UTF-16 code unit, beside a key held in both instances"
    )
  );
  const { reply: metadataReply, document } = await probe.metadata(stream);
  probe.control(!("cursor_field" in document), "a stream with no owner cursor field", metadataReply);
  for (const [label, query, expected] of [
    ["default", {}, descending],
    ["descending", { order: "desc" }, descending],
    ["ascending", { order: "asc" }, descending.toReversed()],
  ] as const satisfies readonly (readonly [string, Query, readonly string[]])[]) {
    // biome-ignore lint/performance/noAwaitInLoops: each order is walked from its own first page.
    const baseline = await probe.list(stream, query);
    probe.control(
      ownerList(baseline) && same([...idsOf(baseline)].sort(compareCodePoints), [...expected].sort(compareCodePoints)),
      `the owner key-order witnesses (${label})`,
      baseline
    );
    const items: string[] = [];
    const pages: PdppResponse[] = [];
    let cursor: string | undefined;
    for (const _witness of expected) {
      // biome-ignore lint/performance/noAwaitInLoops: each request depends on the previous page cursor.
      const page = await probe.list(stream, { ...query, limit: "1", ...(cursor && { cursor }) });
      if (!ownerList(page)) {
        probe.decision(page, false, `a usable owner continuation under the ${label} key order`);
        return;
      }
      pages.push(page);
      items.push(...idsOf(page));
      const next = object(page.json).next_cursor;
      cursor = typeof next === "string" && next ? next : undefined;
      if (!cursor) {
        break;
      }
    }
    probe.expect(
      same(items, expected) && cursor === undefined,
      `The owner walked the ${label} list one record per page in instance, then key order by code point.`,
      `The owner's ${label} pages diverged from instance, then key order by code point.`,
      [baseline, ...pages]
    );
  }
};

const checkpoint = (reply: PdppResponse) => {
  const value = object(reply.json).next_changes_since;
  return ownerList(reply) && object(reply.json).has_more === false && typeof value === "string" && value
    ? value
    : undefined;
};

async function projectionArm(probe: OwnerProbe, query: Query, label: string) {
  const { records, titles, instances } = probe.family.fixture.cast;
  const write = needed(
    probe.family.controls?.write,
    reason.control(
      "resources.family.controls.write",
      "A control that changes visible and hidden fixture fields between owner sessions"
    )
  );
  const patch = (data: Record<string, unknown>) =>
    write({ kind: "patch", stream: probe.primary, instanceId: instances.first, id: records.shared, data });
  const current = await probe.list(probe.primary, query);
  const full = await probe.list(probe.primary, { fields: "title,body" });
  const baseline = dataOf(full).find(
    (row) => row.id === records.shared && object(row.data).title === titles.sharedFirst
  );
  const { body } = object(object(baseline).data);
  probe.control(ownerList(full) && typeof body === "string", "the original disposable record", full);
  const before = dataOf(current).find(
    (row) => row.id === records.shared && object(row.data).title === titles.sharedFirst
  );
  probe.control(
    ownerList(current) && same(Object.keys(object(before?.data)).sort(compareCodePoints), ["id", "title"]),
    "the current owner projection by itself",
    current
  );
  const start = await probe.list(probe.primary, { ...query, changes_since: "beginning" });
  const token = needed(
    checkpoint(start),
    reason.fixture(
      "terminal-owner-checkpoint-projection-control",
      "A terminal owner checkpoint for the projection control"
    )
  );
  const first = dataOf(start).find((row) => row.id === records.shared && row.instance_id === before?.instance_id);
  probe.control(
    same(Object.keys(object(first?.data)).sort(compareCodePoints), ["id", "title"]) &&
      object(first?.data).title === titles.sharedFirst,
    "an initial owner sync with the same projected field set",
    start
  );
  await patch({ body: `hidden owner edit ${label}` });
  try {
    const hidden = await probe.list(probe.primary, { ...query, changes_since: token });
    const resume = checkpoint(hidden);
    if (!resume) {
      probe.decision(hidden, false, "a usable owner checkpoint after a hidden edit");
      return;
    }
    const title = `visible owner edit ${label}`;
    await patch({ title });
    const visible = await probe.list(probe.primary, { ...query, changes_since: resume });
    probe.decision(
      hidden,
      dataOf(hidden).length === 0,
      "omission of the unchanged owner projection after a hidden edit"
    );
    probe.decision(
      visible,
      checkpoint(visible) !== undefined &&
        hasExactlyIds(visible, [records.shared]) &&
        object(rowWith(visible, records.shared)?.data).title === title,
      "disclosure of a changed owner projection"
    );
  } finally {
    await patch({ title: titles.sharedFirst, body });
  }
}

const syncProjectionCase = {
  ...defineCase("owner-sync-projection", ["8.L2251c"], async (family) => {
    const owner = needed(
      family.ownerToken,
      reason.control("resources.ownerToken", "An owner bearer for the disposable query fixture")
    );
    const fields = new OwnerProbe(family, owner, "Owner sync projection with fields");
    const view = new OwnerProbe(family, owner, "Owner sync projection with a view");
    const fieldsOutcome = await observeLeg(fields, () => projectionArm(fields, { fields: "id,title" }, "fields"));
    const viewOutcome = await observeLeg(view, () => projectionArm(view, { view: view.view }, "view"));
    return { byRecord: { "8.L2251c": joinOutcomes([fieldsOutcome, viewOutcome]) } };
  }),
  verdict: "per-record",
} as const;

const syncViewBinding: Inspect = async (probe) => {
  const { view } = probe;
  const change = needed(
    probe.family.fixture.ownerQuery?.changeView,
    reason.fixture(
      "disposable-control-changes-published-field",
      "A disposable control that changes the published field set of the same view"
    )
  );
  const id = probe.family.fixture.cast.records.shared;
  const before = await probe.list(probe.primary, { view, changes_since: "beginning" });
  const old = needed(
    checkpoint(before),
    reason.fixture("terminal-checkpoint-bound-original-owner", "A terminal checkpoint bound to the original owner view")
  );
  // A second session opened before the change holds a checkpoint that nothing has used yet, so the refusal after the
  // change cannot be a refusal of a token that was already spent on the control read below.
  const beforeAgain = await probe.list(probe.primary, { view, changes_since: "beginning" });
  const unspent = needed(
    checkpoint(beforeAgain),
    reason.fixture(
      "second-terminal-checkpoint-original-owner",
      "A second unused terminal checkpoint bound to the original owner view"
    )
  );
  const stable = await probe.list(probe.primary, { view, changes_since: old });
  await change(["body"]);
  try {
    const { reply, document } = await probe.metadata(probe.primary);
    const viewFields = rows(
      rows(document.views)
        .map(object)
        .find((item) => item.id === view)?.fields
    );
    const restarted = await probe.list(probe.primary, { view, changes_since: "beginning" });
    const resumed = await probe.list(probe.primary, { view, changes_since: unspent });
    probe.control(
      same(Object.keys(object(rowWith(before, id)?.data)).sort(compareCodePoints), ["id", "title"]),
      "the original resolved view in its own session",
      before
    );
    probe.control(
      checkpoint(stable) !== undefined && dataOf(stable).length === 0,
      "a usable checkpoint before the view changes",
      stable
    );
    // Core 2253 binds a cursor to the resolved field set, so the duty applies only when the view resolves to a
    // different field set. Owner metadata after the republish says whether it did; the metadata exchange stays as evidence.
    const published = viewFields.includes("body") && !viewFields.includes("title");
    established(
      published,
      reason.fixture(
        "view-resolves-to-different-field-set",
        "The view resolving to a different field set after the republish, as owner metadata reports it"
      )
    );
    probe.control(
      checkpoint(restarted) !== undefined &&
        same(Object.keys(object(rowWith(restarted, id)?.data)).sort(compareCodePoints), ["body", "id"]),
      "a fresh successful session with the newly resolved view",
      restarted
    );
    probe.decision(
      resumed,
      resumed.status === 400 && errorOf(resumed).code === "invalid_cursor",
      "a refusal to resume after the view field set changed"
    );
  } finally {
    await change(["title"]);
  }
};

export const OWNER_QUERY_CASES = [
  ownerCase("owner-view-fields-mutex", [
    ["8.L2222b", mutex],
    ["8.L2223d", mutex],
  ]),
  ownerCase(
    "owner-filter-shapes",
    [
      ["8.L2235a", invalidFilters(false)],
      ["8.L2257a", invalidFilters(true)],
    ],
    { ownerFilters: true }
  ),
  ownerCase("owner-current-read-context", [
    ["8.L2236a", ownerScope],
    ["8.L2236b", noClientProjection],
  ]),
  ownerCase("owner-schema-required-floor", [["8.L2223e", ownerSchemaFloor]]),
  ownerCase("owner-declared-range", [["8.L2241a", declaredRange]], { ownerFilters: true }),
  ownerCase(
    "owner-typed-range",
    [
      ["8.L2241b", typedRange],
      ["RS-22d", typedRange],
    ],
    { ownerFilters: true }
  ),
  ownerCase("owner-relationship-capabilities", [["8.L2243a", relationship("structural")]], { ownerExpansion: true }),
  ownerCase("owner-expand-error-response", [["8.L2415a", invalidExpandError]]),
  ownerCase("owner-expansion-cardinality", [["8.L2243b", relationship("limit")]], { ownerExpansion: true }),
  ownerCase("owner-same-instance-join", [["8.L2243c", relationship("instance")]], { ownerExpansion: true }),
  ownerCase("owner-current-cursor-sort", [["8.L2245a", currentSort]]),
  ownerCase("owner-key-order-by-code-point", [["8.12-32", ownerKeyOrder]]),
  syncProjectionCase,
  ownerCase("owner-sync-view-binding", [["8.L2253b", syncViewBinding]]),
  ownerCase("owner-expansion-declaration", [["8.L2259b", relationship("undeclared")]], { ownerExpansion: true }),
  ownerCase("owner-current-expansion-scope", [["8.L2259c", relationship("scope")]], { ownerExpansion: true }),
] as const;
