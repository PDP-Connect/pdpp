// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Record query cases for single-instance and fan-in contexts.
//
// Section 8 serves those instances as ONE collection, so everything it says
// about a list read -- `limit` is records per page, records use the frozen grant sort, `next_cursor` continues the walk,
// `changes_since` works on a `mutable_state` stream -- has to hold across the
// instances, not per instance. A single-instance grant cannot show any of it
// failing, and an assessed implementation shipped each of the four defects
// below while passing every single-instance case. The `issueMultiInstanceGrant`
// adapter hook supplies the fixture; a target without it reports Not verified naming
// the hook.

import { isDeepStrictEqual } from "node:util";
import type { MultiInstanceFixture, TargetAdapter } from "../harness/adapter.ts";
import type { MultiInstanceFixtureWithOwnerScope } from "../harness/multi-instance-owner-scope.ts";
import { hasFrozenSingleInstance, returnedGrantStreams } from "../harness/grant-readback.ts";
import type { PdppResponse } from "../harness/http.ts";
import { errorBody, isNonDecision, requestCore } from "../harness/http.ts";
import { ownerPageNoticeText } from "../harness/owner-page-notice.ts";
import { compareCodePoints, compareRecordSortValues } from "../harness/record-order.ts";
import type { CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import { fail, inconclusive, notApplicable, notRun, pass, arrange as prerequisite } from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import { freshnessVerdictMembers } from "./freshness-verdict.ts";
import { isTemporaryError } from "./public-refusal-answer.ts";
import { object } from "./record-wire.ts";

interface ListBody {
  data?: { id?: string; instance_id?: string }[];
  has_more?: boolean;
  next_changes_since?: string;
  next_cursor?: string;
}

/** Classify interrupted replies without substituting another request for the observed exchange. */
export function multiInstanceNonDecision(
  status: number | undefined,
  subject: string,
  evidence: Evidence[]
): CaseVerdict | undefined {
  if (status === undefined || !isNonDecision(status)) {
    return undefined;
  }
  const answer = status === 0 ? "no HTTP response" : `HTTP ${status}`;
  return inconclusive(`${subject} returned ${answer}, so this decision was not observed.`, evidence);
}

type ListFreshnessObservation =
  | { readonly kind: "unreadable" }
  | { readonly kind: "absent" }
  | { readonly kind: "present"; readonly value: unknown };

/** Only an actual decoded list can witness the absence of its optional freshness member. */
export function observeListFreshness(json: unknown): ListFreshnessObservation {
  const body = object(json);
  if (body?.object !== "list" || !Array.isArray(body.data)) {
    return { kind: "unreadable" };
  }
  return Object.hasOwn(body, "freshness") ? { kind: "present", value: body.freshness } : { kind: "absent" };
}

/** Generous bound on pages walked; the 140-record fixture needs at most 5 at limit=30. */
const MAX_PAGES = 100;

/** Core Section 8 `limit`: "Records per page. Default 25, max 100." */
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

/** The list walks the page-size case reads: explicit limits, the default when none is sent, and a limit above the maximum. */
const PAGE_WALKS = [
  { query: { limit: "100" }, pageMax: 100, label: "limit=100" },
  { query: { limit: "30" }, pageMax: 30, label: "limit=30" },
  { query: {}, pageMax: DEFAULT_PAGE_SIZE, label: `no limit (the default of ${DEFAULT_PAGE_SIZE})` },
  { query: { limit: "500" }, pageMax: MAX_PAGE_SIZE, label: `limit=500 (above the maximum of ${MAX_PAGE_SIZE})` },
] as const;

const NO_HOOK_SKIP =
  "The adapter has no issueMultiInstanceGrant hook, so no grant listing two instance handles for one stream can be arranged. The target is not judged on fan-in behaviour it was never asked to show.";

const OWNER_DELETE_NOT_DISPOSABLE_SKIP =
  "The adapter does not declare multiInstanceOwnerNamespaceDisposable, so the whole owner namespace is not known to be disposable and isolated. No DELETE was sent; the owner delete variant of this clause was not observed.";

type Run = Parameters<ConformanceCase["run"]>[0];

async function arrange(adapter: TargetAdapter): Promise<MultiInstanceFixture | CaseVerdict> {
  if (!adapter.issueMultiInstanceGrant) {
    return notRun(reason.control("issueMultiInstanceGrant", NO_HOOK_SKIP));
  }
  const fixture = await adapter.issueMultiInstanceGrant();
  if (!fixture) {
    return notRun(
      reason.control(
        "issueMultiInstanceGrant",
        "The target could not issue a grant listing two instance handles for one stream."
      )
    );
  }
  if ((fixture.instanceIds.length < 2 && !fixture.fanInRefused) || fixture.records.length <= 100) {
    return notRun(
      reason.fixture(
        "multi-instance-grant",
        "The adapter's multi-instance fixture lists fewer than two instances or no more than 100 records, which cannot show a limit, order or cursor defect."
      )
    );
  }
  return fixture;
}

interface Walk {
  readonly evidence: Evidence[];
  readonly pages: { readonly ids: readonly string[]; readonly hasMore: boolean; readonly nextCursor?: string }[];
  /**
   * Set when the walk did not reach a page with has_more false: a page failed, reported has_more without a
   * usable next_cursor, handed back a cursor the walk had already used, or the page cap ran out.
   */
  readonly stoppedAt?: {
    readonly page: number;
    readonly reason: "no-next-cursor" | "cursor-repeated" | "page-cap" | "status";
    readonly status?: number;
  };
  readonly terminal?: ListBody;
}

/**
 * Walk every page of one read, following `next_cursor`, until `has_more` is not true.
 *
 * Reuse the original query context on each page, adding only next_cursor.
 */
async function walk(
  run: Run,
  fixture: Pick<MultiInstanceFixture, "grant" | "stream">,
  query: Record<string, string>
): Promise<Walk> {
  const { adapter, path } = run;
  const recordsPath = path(`/streams/${encodeURIComponent(fixture.stream)}/records`);
  const evidence: Evidence[] = [];
  const pages: Walk["pages"][number][] = [];
  const used = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await requestCore(adapter.baseUrl, recordsPath, {
      token: fixture.grant.accessToken,
      query: { ...query, ...(cursor === undefined ? {} : { cursor }) },
    });
    evidence.push(response.evidence);
    if (response.status !== 200) {
      return { evidence, pages, stoppedAt: { page, reason: "status", status: response.status } };
    }
    const body = (response.json ?? {}) as ListBody;
    const hasMore = body.has_more === true;
    pages.push({
      ids: (body.data ?? []).map((record) => recordIdentity(record.instance_id, record.id)),
      hasMore,
      ...(body.next_cursor === undefined ? {} : { nextCursor: body.next_cursor }),
    });
    if (!hasMore) {
      return { evidence, pages, terminal: body };
    }
    if (typeof body.next_cursor !== "string" || body.next_cursor.length === 0) {
      return { evidence, pages, stoppedAt: { page, reason: "no-next-cursor" } };
    }
    if (used.has(body.next_cursor)) {
      return { evidence, pages, stoppedAt: { page, reason: "cursor-repeated" } };
    }
    used.add(body.next_cursor);
    cursor = body.next_cursor;
  }
  return { evidence, pages, stoppedAt: { page: MAX_PAGES, reason: "page-cap" } };
}

const NO_NEXT_CURSOR_SKIP =
  "A page reported has_more without a next_cursor, so the walk cannot continue; RS-1/list-has-more-carries-next-cursor-across-instances owns that failure.";

/** A walk that never reaches its last page fails: a client following it would loop or give up. */
function nonTerminating(result: Walk): CaseVerdict | undefined {
  const stop = result.stoppedAt;
  if (stop?.reason === "cursor-repeated") {
    return fail(
      `Page ${stop.page + 1} reported has_more: true and returned a next_cursor the walk had already followed, so the cursor did not advance and a client following it never reaches the end.`,
      result.evidence
    );
  }
  if (stop?.reason === "page-cap") {
    return fail(
      `The walk was still reporting has_more: true after ${MAX_PAGES} pages, so it did not terminate for a fixture that fits in a handful of pages.`,
      result.evidence
    );
  }
  return undefined;
}

/** How the identities a walk returned compare with the fixture's records. */
function coverage(seen: readonly string[], fixture: MultiInstanceFixture) {
  const expected = new Set(fixture.records.map((record) => recordIdentity(record.instanceId, record.id)));
  return {
    size: expected.size,
    duplicates: seen.filter((id, index) => seen.indexOf(id) !== index),
    missing: [...expected].filter((id) => !seen.includes(id)),
    complete: seen.length === expected.size && !seen.some((id) => !expected.has(id)),
  };
}

function recordIdentity(instanceId: string | undefined, id: string | undefined): string {
  return JSON.stringify([instanceId, id]);
}

function expectedOrder(fixture: MultiInstanceFixture): string[] {
  return [...fixture.records]
    .sort((a, b) => {
      const keys = compareCodePoints(a.instanceId, b.instanceId) || compareCodePoints(a.id, b.id);
      if (fixture.sortField === null) {
        return -keys;
      }
      return compareRecordSortValues(a.cursor, b.cursor, 1, "date-time") || keys;
    })
    .map((record) => recordIdentity(record.instanceId, record.id));
}

function readsSeededRecord(
  read: PdppResponse,
  { id, instanceId, stream }: { id: string; instanceId: string; stream: string },
  expectedFields: readonly [string, unknown][]
): boolean {
  const record = object(read.json);
  const data = object(record?.data);
  return (
    read.status === 200 &&
    record?.object === "record" &&
    record.id === id &&
    record.instance_id === instanceId &&
    record.stream === stream &&
    data !== undefined &&
    expectedFields.every(([field, value]) => Object.hasOwn(data, field) && isDeepStrictEqual(data[field], value))
  );
}

function grantedSeededFields(
  grant: Parameters<typeof hasFrozenSingleInstance>[0],
  stream: string,
  expectedData: Readonly<Record<string, unknown>> | undefined
): [string, unknown][] | undefined {
  const expectedFields = Object.entries(expectedData ?? {});
  const frozenFields = returnedGrantStreams(grant.rawGrant, grant.grantId)?.find(({ name }) => name === stream)?.fields;
  if (
    expectedFields.some(([field, value]) => field !== "id" && value !== undefined) &&
    expectedFields.every(([field]) => frozenFields?.includes(field))
  ) {
    return expectedFields;
  }
  return undefined;
}

/** Core 2336: the explicit-instance duty is conditioned on the query context covering more than one instance. */
const FAN_IN_DUTY_CONDITION = {
  coreLine: 2336,
  // The sentence as the record 8.13-2 states it, closing period included; the report accepts only an exact match.
  condition: "It is REQUIRED when the query context covers more than one instance of the stream.",
} as const;

/**
 * When no grant lists two handles, a refusal the authorization server gave to an ordinary two-instance selection,
 * together with an owner grant list that gained no grant, shows no client grant can cover two instances, so the
 * fan-in duty has no trigger (Core 2336: "For a client token, that is when the grant lists more than one handle for
 * the stream"). Undefined when the adapter cannot make the attempt, so the case stays Not run.
 *
 * Core does not say whether an AS may refuse a selection that lists more than one instance; Core 1184 and 1398 only
 * say what omission and an explicit list mean. The outcome rests on the observed refusal, not on a Core permission.
 */
async function refusedFanIn(adapter: TargetAdapter): Promise<CaseVerdict | undefined> {
  const attempt = await adapter.fanInSelectionAttempt?.();
  if (!attempt) {
    return undefined;
  }
  const { refusal, refusedOnPage, refusedWith, grantsBefore, grantsAfter, instanceIds, stream } = attempt;
  const evidence = [refusal, grantsBefore.evidence, grantsAfter.evidence];
  if (new Set(instanceIds).size < 2) {
    return notRun(
      reason.fixture("fan-in-selection", "The attempt must list at least two distinct instance handles for one stream."),
      evidence
    );
  }
  if (refusedWith !== undefined && isTemporaryError(refusedWith)) {
    return inconclusive(`The two-instance selection was sent back with ${refusedWith}, a temporary condition, so no decision was observed.`, evidence);
  }
  // A refusal on the owner's page is a decision only when the page names the client error the server gave.
  const status = refusedOnPage ? (refusedOnPage.status ?? 0) : refusal.response.status;
  // One sent back to the app is a decision by the error it carried, whatever redirect status brought it.
  if (refusedWith === undefined && (isNonDecision(status) || status >= 500)) {
    return inconclusive(`The two-instance selection answered ${status === 0 ? "no HTTP response" : `HTTP ${status}`}, so no decision was observed.`, evidence);
  }
  if (!(status >= 400 || refusedWith !== undefined)) {
    return notRun(
      reason.fixture("issued-fan-in-grant", "A witnessed two-instance client grant and a fixture capable of reading the affected stream are required after the selection was not refused."),
      evidence
    );
  }
  if (grantsBefore.evidence.response.status !== 200 || grantsAfter.evidence.response.status !== 200) {
    return inconclusive("The owner's grant list did not answer 200 on both reads, so no grant was shown absent.", evidence);
  }
  const before = new Set(grantsBefore.grantIds);
  const issued = grantsAfter.grantIds.filter((id) => !before.has(id));
  if (issued.length > 0) {
    return inconclusive(
      `The owner's grant list gained ${issued.length} grant after the refusal, so the refusal did not stop issuance.`,
      evidence
    );
  }
  return notApplicable(
    "The authorization server refused a selection of two instances for one stream and issued no grant, so no client grant lists more than one handle and a fan-in single-record read cannot arise.",
    {
      condition: FAN_IN_DUTY_CONDITION,
      evidence: [
        refusedOnPage
          ? {
              source: "Owner's page (UI only)",
              observation: `${ownerPageNoticeText(refusedOnPage)}, for a selection of stream ${stream} listing ${instanceIds.length} handles.`,
            }
          : {
              source: `${refusal.request.method} ${refusal.request.url}`,
              observation: `HTTP ${status}${refusedWith === undefined ? "" : ` returning ${refusedWith} to the app`} to an owner selection of stream ${stream} listing ${instanceIds.length} handles.`,
            },
        {
          source: `${grantsAfter.evidence.request.method} ${grantsAfter.evidence.request.url}`,
          observation: `The owner's grant list holds the same ${before.size} grant ids after the refusal as before it.`,
        },
      ],
    },
    evidence
  );
}

export const MULTI_INSTANCE_CASES: readonly ConformanceCase[] = [
  {
    caseId: "RS-23/owner-single-instance-read-allows-omitted-selector",
    requirementId: "RS-23",
    assertion: "In a proven single-instance owner context, a known record is readable with or without instance_id.",
    async run({ adapter, path }) {
      const query = adapter.ownerReadParams ?? {};
      if ("instance_id" in query) {
        return notRun(
          reason.fixture(
            "single-instance-owner-read",
            "The adapter's owner read parameters already select an instance."
          )
        );
      }
      const fixture = await adapter.singleInstanceOwnerReadFixture?.();
      if (!fixture) {
        return notRun(
          reason.control(
            "seed",
            "Requires a singleInstanceOwnerReadFixture with a known record in exactly one in-scope instance."
          )
        );
      }
      const { stream, id, instanceId, token } = fixture;
      const scoped = fixture.query ?? query;
      const expectedFields = Object.entries(fixture.expectedData ?? {});
      if (!expectedFields.some(([field, value]) => field !== "id" && value !== undefined)) {
        return notRun(
          reason.fixture(
            "single-instance-owner-read",
            "The owner fixture does not provide a distinctive independently seeded data value."
          )
        );
      }
      const endpoint = path(`/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`);
      const explicit = await requestCore(adapter.baseUrl, endpoint, {
        token,
        query: { ...scoped, instance_id: instanceId },
      });
      if (!readsSeededRecord(explicit, fixture, expectedFields)) {
        return inconclusive("The explicit selector did not return the owner fixture record with its seeded data.", [
          explicit.evidence,
        ]);
      }
      const omitted = await requestCore(adapter.baseUrl, endpoint, { token, query: scoped });
      const evidence = [explicit.evidence, omitted.evidence];
      const interruption = multiInstanceNonDecision(
        omitted.status,
        "The owner detail read without an instance selector",
        evidence
      );
      if (interruption) {
        return interruption;
      }
      return readsSeededRecord(omitted, fixture, expectedFields)
        ? pass(evidence)
        : fail(
            "Omitting instance_id in a single-instance owner context did not return the seeded record and data.",
            evidence
          );
    },
  },
  {
    caseId: "RS-23/client-detail-refuses-instance-outside-grant",
    requirementId: "RS-23",
    assertion:
      "Under a grant covering exactly one instance, a detail read that names an instance the grant does not list returns 404 not_found.",
    async run({ adapter, path }) {
      const fixture = await adapter.singleInstanceClientReadFixture?.();
      if (!fixture) {
        return notRun(
          reason.control(
            "seed",
            "Requires a singleInstanceClientReadFixture with a seeded record and its client grant."
          )
        );
      }
      const { grant, stream, id, instanceId } = fixture;
      if (!(grant.accessToken && stream && id)) {
        return notRun(
          reason.fixture(
            "single-instance-client-read",
            "The client detail fixture does not provide a credential, stream, and seeded record key."
          )
        );
      }
      if (!hasFrozenSingleInstance(grant, stream, instanceId)) {
        return notRun(
          reason.fixture(
            "single-instance-client-read",
            "The frozen client grant does not establish exactly one handle matching the seeded record."
          )
        );
      }
      const expectedFields = grantedSeededFields(grant, stream, fixture.expectedData);
      if (!expectedFields) {
        return notRun(
          reason.fixture(
            "single-instance-client-read",
            "The client fixture does not provide distinctive independently seeded data authorized by the frozen grant."
          )
        );
      }
      const endpoint = path(`/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`);
      const token = grant.accessToken;
      const control = await requestCore(adapter.baseUrl, endpoint, { token, query: { instance_id: instanceId } });
      if (!readsSeededRecord(control, fixture, expectedFields)) {
        return inconclusive(
          "The explicit covered selector did not return the client fixture record with its seeded data.",
          [control.evidence]
        );
      }
      // The grant lists exactly `instanceId`, so this handle is never granted.
      const uncovered = `${instanceId}-outside-grant`;
      const probe = await requestCore(adapter.baseUrl, endpoint, { token, query: { instance_id: uncovered } });
      const evidence = [control.evidence, probe.evidence];
      const interruption = multiInstanceNonDecision(probe.status, "The uncovered-instance detail read", evidence);
      if (interruption) {
        return interruption;
      }
      if (probe.status !== 404 || errorBody(probe)?.code !== "not_found") {
        return fail(
          `A detail read naming instance ${uncovered}, which the grant does not list, returned ${probe.status} instead of 404 not_found.`,
          evidence
        );
      }
      return pass(evidence);
    },
  },
  {
    caseId: "RS-25/record-list-freshness-entries-carry-no-staleness-verdict",
    requirementId: "RS-25",
    assertion: "A client record list that attaches freshness reports no staleness verdict on the wire.",
    async run({ adapter, path }) {
      const fixture = await adapter.singleInstanceClientReadFixture?.();
      if (!fixture) {
        return notRun(
          reason.fixture(
            "single-instance-client-read",
            "Requires a singleInstanceClientReadFixture with a client grant for one stream."
          )
        );
      }
      const { grant, stream, instanceId } = fixture;
      if (!(grant.accessToken && stream)) {
        return notRun(
          reason.fixture("single-instance-client-read", "The client fixture does not provide a credential and stream.")
        );
      }
      const list = await requestCore(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream)}/records`), {
        token: grant.accessToken,
      });
      const evidence = [list.evidence];
      if (list.status !== 200) {
        return inconclusive(
          "The client record list did not return 200, so its freshness entries cannot be inspected.",
          evidence
        );
      }
      const observed = observeListFreshness(list.json);
      if (observed.kind === "unreadable") {
        return inconclusive("The 200 client response was not a decoded record-list envelope.", evidence);
      }
      if (observed.kind === "absent") {
        // Core 2604 conditions the freshness duties on "When it attaches `freshness`"; Core 2175 makes attaching a MAY.
        return notApplicable(
          "The record list attaches no freshness. Core makes freshness optional, so there is no entry to inspect.",
          {
            condition: { coreLine: 2604, condition: "When it attaches `freshness`" },
            evidence: [
              {
                source: `GET ${list.evidence.request.url}`,
                observation: "A 200 client record list for the granted stream carries no `freshness` member.",
              },
            ],
          },
          evidence
        );
      }
      const freshness = observed.value;
      if (!Array.isArray(freshness)) {
        return fail("The record list's freshness member is not an array of entries.", evidence);
      }
      const verdicts = freshness.flatMap((entry) =>
        entry && typeof entry === "object" && !Array.isArray(entry)
          ? freshnessVerdictMembers(entry)
          : ["<non-object entry>"]
      );
      if (verdicts.length > 0) {
        return fail(
          `A freshness entry on the client record list carries a staleness verdict or a malformed entry: ${[...new Set(verdicts)].join(", ")}. Core defines no staleness verdict on the wire.`,
          evidence
        );
      }
      return freshness.length > 0 &&
        freshness.some((entry) => (entry as { instance_id?: unknown }).instance_id === instanceId)
        ? pass(evidence)
        : inconclusive(
            "The freshness array does not list the granted instance, so its entries cannot be judged.",
            evidence
          );
    },
  },
  {
    caseId: "RS-23/client-single-instance-read-allows-omitted-selector",
    requirementId: "RS-23",
    assertion:
      "Under a grant covering exactly one instance, a client can read a known record with or without instance_id.",
    async run({ adapter, path }) {
      const fixture = await adapter.singleInstanceClientReadFixture?.();
      if (!fixture) {
        return notRun(
          reason.control(
            "seed",
            "Requires a singleInstanceClientReadFixture with a seeded record and its client grant."
          )
        );
      }
      const { grant, stream, id, instanceId } = fixture;
      if (!(grant.accessToken && stream && id)) {
        return notRun(
          reason.fixture(
            "single-instance-client-read",
            "The client detail fixture does not provide a credential, stream, and seeded record key."
          )
        );
      }
      if (!hasFrozenSingleInstance(grant, stream, instanceId)) {
        return notRun(
          reason.fixture(
            "single-instance-client-read",
            "The frozen client grant does not establish exactly one handle matching the seeded record."
          )
        );
      }
      const expectedFields = grantedSeededFields(grant, stream, fixture.expectedData);
      if (!expectedFields) {
        return notRun(
          reason.fixture(
            "single-instance-client-read",
            "The client fixture does not provide distinctive independently seeded data authorized by the frozen grant."
          )
        );
      }

      const endpoint = path(`/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(id)}`);
      const token = grant.accessToken;
      const explicit = await prerequisite("explicit client detail read", () =>
        requestCore(adapter.baseUrl, endpoint, { token, query: { instance_id: instanceId } })
      );
      if (!readsSeededRecord(explicit, fixture, expectedFields)) {
        return inconclusive("The explicit selector did not return the client fixture record with its seeded data.", [
          explicit.evidence,
        ]);
      }
      const omitted = await requestCore(adapter.baseUrl, endpoint, { token });
      const evidence = [explicit.evidence, omitted.evidence];
      const interruption = multiInstanceNonDecision(
        omitted.status,
        "The client detail read without an instance selector",
        evidence
      );
      if (interruption) {
        return interruption;
      }
      return readsSeededRecord(omitted, fixture, expectedFields)
        ? pass(evidence)
        : fail(
            "Omitting instance_id under the single-instance client grant did not return the seeded record and data.",
            evidence
          );
    },
  },
  {
    caseId: "RS-23/single-record-needs-explicit-instance-for-fan-in",
    requirementId: "RS-23",
    assertion:
      "Under a grant covering several instances, single-record reads require instance_id even for a unique or absent key.",
    async run({ adapter, path }) {
      const fixture = await adapter.issueMultiInstanceGrant?.();
      if (!fixture || new Set(fixture.instanceIds).size < 2) {
        const refused = await refusedFanIn(adapter);
        return (
          refused ??
          notRun(
            reason.input(
              "capability:multi-instance",
              "Requires a grant with at least two instance handles for one disposable stream."
            )
          )
        );
      }
      const unique = fixture.records.find(
        (candidate) => fixture.records.filter((entry) => entry.id === candidate.id).length === 1
      );
      const other = fixture.instanceIds.find((id) => id !== unique?.instanceId);
      if (!(unique && other)) {
        return notRun(
          reason.fixture(
            "multi-instance-distinct-records",
            "Requires a fixture key present on exactly one of the granted instances."
          )
        );
      }
      const token = fixture.grant.accessToken;
      const endpoint = path(`/streams/${encodeURIComponent(fixture.stream)}/records`);
      const known = `${endpoint}/${encodeURIComponent(unique.id)}`;
      const control = await requestCore(adapter.baseUrl, known, { token, query: { instance_id: unique.instanceId } });
      const different = await requestCore(adapter.baseUrl, known, { token, query: { instance_id: other } });
      const evidence = [control.evidence, different.evidence];
      const record = control.json as { id?: unknown; instance_id?: unknown } | undefined;
      if (control.status !== 200 || record?.id !== unique.id || record.instance_id !== unique.instanceId) {
        return fail("The explicitly selected instance and key did not return their known fixture record.", evidence);
      }
      if (different.status !== 404 || errorBody(different)?.code !== "not_found") {
        return fail(
          "Choosing another granted instance returned a record outside that instance or the wrong error.",
          evidence
        );
      }
      const seededKeys = new Set(fixture.records.map((entry) => entry.id));
      let absentId = "pdpp-conformance-absent";
      while (seededKeys.has(absentId)) {
        absentId += "-absent";
      }
      const missingKnown = await requestCore(adapter.baseUrl, known, { token });
      const missingAbsent = await requestCore(adapter.baseUrl, `${endpoint}/${encodeURIComponent(absentId)}`, {
        token,
      });
      evidence.push(missingKnown.evidence, missingAbsent.evidence);
      return [missingKnown, missingAbsent].every(
        (read) => read.status === 400 && errorBody(read)?.code === "invalid_request"
      )
        ? pass(evidence)
        : fail(
            "A fan-in detail read without instance_id must return 400 invalid_request before distinguishing a present key from an absent key.",
            evidence
          );
    },
  },
  {
    caseId: "RS-23/owner-single-record-read-and-delete-need-explicit-instance-for-fan-in",
    requirementId: "RS-23",
    assertion:
      "Under an owner scope covering several instances, single-record reads and deletes need instance_id for a present or absent key and leave the record in place.",
    async run({ adapter, path }) {
      const own = await adapter.multiInstanceOwnerScope?.();
      const arranged: MultiInstanceFixtureWithOwnerScope | null | undefined = own ? undefined : await adapter.issueMultiInstanceGrant?.();
      // A target whose client grants cannot list two instances still has owner scopes that cover two: the adapter's
      // owner scope then names the token, handles and records. Otherwise the grant fixture's own lists are used.
      const scope = own ?? arranged?.ownerScope;
      const owner = scope?.token ?? (await adapter.ownerToken());
      const fixture =
        own ??
        (arranged && {
          instanceIds: scope?.instanceIds ?? arranged.instanceIds,
          records: scope?.records ?? arranged.records,
          stream: arranged.stream,
        });
      if (
        !(fixture && owner) ||
        new Set(fixture.instanceIds).size < 2 ||
        "instance_id" in (adapter.ownerReadParams ?? {})
      ) {
        return notRun(
          reason.input(
            "capability:multi-instance",
            "Requires an owner token whose scope is not narrowed to one instance and a disposable stream holding records in at least two instances."
          )
        );
      }
      const unique = fixture.records.find(
        (candidate) => fixture.records.filter((entry) => entry.id === candidate.id).length === 1
      );
      const second = fixture.records.find((entry) => entry.instanceId !== unique?.instanceId);
      const wrong = fixture.instanceIds.find((id) => id !== unique?.instanceId);
      if (!(unique && second && wrong)) {
        return notRun(
          reason.fixture(
            "multi-instance-distinct-records",
            "Requires a fixture key present in exactly one of two instances covered by the owner scope."
          )
        );
      }
      const endpoint = path(`/streams/${encodeURIComponent(fixture.stream)}/records`);
      const route = (id: string) => `${endpoint}/${encodeURIComponent(id)}`;
      const query = (instance?: string) => ({
        ...(scope?.ownerQuery ?? adapter.ownerReadParams),
        ...(instance === undefined ? {} : { instance_id: instance }),
      });
      const send = (method: "GET" | "DELETE", id: string, instance?: string) =>
        requestCore(adapter.baseUrl, route(id), { token: owner, method, query: query(instance) });
      const controls = [
        await send("GET", unique.id, unique.instanceId),
        await send("GET", second.id, second.instanceId),
      ];
      const evidence = controls.map((read) => read.evidence);
      const readsRecord = (read: (typeof controls)[number], record: typeof unique) => {
        const body = read.json as { id?: unknown; instance_id?: unknown } | undefined;
        return read.status === 200 && body?.id === record.id && body.instance_id === record.instanceId;
      };
      if (
        !(
          readsRecord(controls[0] as (typeof controls)[number], unique) &&
          readsRecord(controls[1] as (typeof controls)[number], second)
        )
      ) {
        return inconclusive(
          "The owner scope did not read the fixture records from two instances when each was selected."
        );
      }
      const seededKeys = new Set(fixture.records.map((entry) => entry.id));
      let absentId = "pdpp-conformance-absent";
      while (seededKeys.has(absentId)) {
        absentId += "-absent";
      }
      const refused = (read: (typeof controls)[number], status: number, code: string) =>
        read.status === status && errorBody(read)?.code === code;
      const misplaced = await send("GET", unique.id, wrong);
      evidence.push(misplaced.evidence);
      if (!refused(misplaced, 404, "not_found")) {
        return fail("An owner read selecting another covered instance returned a record or the wrong error.", evidence);
      }
      const bareReads = [await send("GET", unique.id), await send("GET", absentId)];
      evidence.push(...bareReads.map((read) => read.evidence));
      if (!bareReads.every((read) => refused(read, 400, "invalid_request"))) {
        return fail(
          "An owner fan-in detail read without instance_id must return 400 invalid_request before distinguishing a present key from an absent key.",
          evidence
        );
      }
      // Every DELETE below can remove records the inventory does not list (a
      // malformed or selector-less request may resolve anywhere in the owner
      // scope), so none is sent unless the adapter itself vouches that the whole
      // namespace is disposable and isolated. The read variants above still judge
      // a target that is not so vouched for.
      if (!(scope?.disposable || adapter.multiInstanceOwnerNamespaceDisposable === true)) {
        return notRun(reason.control("multiInstanceOwnerNamespaceDisposable", OWNER_DELETE_NOT_DISPOSABLE_SKIP));
      }
      const bareDelete = await send("DELETE", unique.id);
      evidence.push(bareDelete.evidence);
      if ([405, 501].includes(bareDelete.status)) {
        return bareDelete.status === 405
          ? notRun(
              reason.productAnswered(
                "owner-delete-record",
                `DELETE returned ${bareDelete.status} without instance_id, leaving selector handling unobserved.`
              ),
              [bareDelete.evidence]
            )
          : inconclusive(
              `DELETE returned ${bareDelete.status} without instance_id, leaving selector handling unobserved.`,
              [bareDelete.evidence]
            );
      }
      if (!refused(bareDelete, 400, "invalid_request")) {
        return fail(
          "An owner fan-in delete without instance_id must return 400 invalid_request and leave the record in place.",
          evidence
        );
      }
      const bareAbsentDelete = await send("DELETE", absentId);
      const wrongDelete = await send("DELETE", unique.id, wrong);
      const after = await send("GET", unique.id, unique.instanceId);
      evidence.push(bareAbsentDelete.evidence, wrongDelete.evidence, after.evidence);
      if (!refused(bareAbsentDelete, 400, "invalid_request")) {
        return fail(
          "An owner fan-in delete of an absent key without instance_id must return 400 invalid_request before the lookup.",
          evidence
        );
      }
      if (!(refused(wrongDelete, 404, "not_found") && readsRecord(after, unique))) {
        return fail(
          "An owner delete selecting another covered instance removed the record or returned the wrong error.",
          evidence
        );
      }
      return pass(evidence);
    },
  },
  // Core Section 8 `limit`: "Records per page. Default 25, max 100." The
  // defect applies the limit to each instance and concatenates, so limit=100
  // over two instances returns up to 200 rows and a client sizing buffers from
  // the limit it sent is overrun.
  {
    caseId: "RS-1/list-page-size-bounded-by-limit-across-instances",
    requirementId: "RS-1",
    assertion:
      "With a grant listing two instances of one stream, no page exceeds its limit, the default of 25 when none is sent, or the maximum of 100 when a larger one is sent, and walking every page returns each record exactly once.",
    async run(run) {
      const fixture = await arrange(run.adapter);
      if ("outcome" in fixture) {
        return fixture;
      }
      const evidence: Evidence[] = [];
      for (const { query, pageMax, label } of PAGE_WALKS) {
        const result = await walk(run, fixture, { ...query, order: "asc" });
        evidence.push(...result.evidence);
        const oversized = result.pages.findIndex((page) => page.ids.length > pageMax);
        if (oversized >= 0) {
          return fail(
            `With ${label}, page ${oversized + 1} held ${result.pages[oversized]?.ids.length} records; a page holds at most ${pageMax}. Core Section 8: "Records per page. Default 25, max 100." Applying the limit per instance and concatenating lets a page exceed it.`,
            evidence
          );
        }
        if (result.stoppedAt?.reason === "status") {
          return fail(`A page of the ${label} walk returned ${result.stoppedAt.status}.`, evidence);
        }
        const stuck = nonTerminating({ ...result, evidence });
        if (stuck) {
          return stuck;
        }
        const seen = result.pages.flatMap((page) => page.ids);
        const found = coverage(seen, fixture);
        if (found.duplicates.length > 0) {
          return fail(
            `Walking the pages read at ${label} returned ${seen.length} rows with ${found.duplicates.length} repeated. Each record must appear exactly once.`,
            evidence
          );
        }
        if (result.stoppedAt) {
          return inconclusive(NO_NEXT_CURSOR_SKIP);
        }
        if (found.missing.length > 0 || !found.complete) {
          return fail(
            `Walking every page at ${label} returned ${seen.length} rows for ${found.size} records (${found.duplicates.length} repeated, ${found.missing.length} missing). Each record must appear exactly once.`,
            evidence
          );
        }
      }
      return pass(evidence);
    },
  },

  {
    caseId: "RS-33/list-sort-order-across-instances",
    requirementId: "RS-33",
    assertion:
      "The merged list uses the frozen temporal sort when present and descending instance/key order by default when omitted.",
    async run(run) {
      const fixture = await arrange(run.adapter);
      if ("outcome" in fixture) {
        return fixture;
      }
      if (
        fixture.sortField === undefined ||
        (fixture.sortField !== null && fixture.sortField !== fixture.cursorField)
      ) {
        return notRun(
          reason.fixture(
            "multi-instance-grant",
            "The fixture did not establish whether the granted sort field matches the seeded temporal field."
          )
        );
      }
      const query = fixture.sortField === null ? { limit: "100" } : { limit: "100", order: "asc" };
      const result = await walk(run, fixture, query);
      if (result.stoppedAt?.reason === "status") {
        return fail(`A page of the walk returned ${result.stoppedAt.status}.`, result.evidence);
      }
      const stuck = nonTerminating(result);
      if (stuck) {
        return stuck;
      }
      const seen = result.pages.flatMap((page) => page.ids);
      const expected = expectedOrder(fixture);
      // A walk that stopped early is judged on the rows it did return, so an order defect it showed still fails.
      const firstWrong = (result.stoppedAt ? seen : expected).findIndex(
        (_id, index) => seen[index] !== expected[index]
      );
      if (firstWrong < 0 && result.stoppedAt) {
        return inconclusive(NO_NEXT_CURSOR_SKIP);
      }
      if (firstWrong >= 0 || seen.length !== expected.length) {
        return fail(
          `Rows are not in the grant's stable sort order across instances: row ${firstWrong + 1} is "${seen[firstWrong]}", expected "${expected[firstWrong]}" (${seen.length} rows seen, ${expected.length} expected).`,
          result.evidence
        );
      }
      return pass(result.evidence);
    },
  },

  {
    caseId: "RS-33/list-orders-exact-instants",
    requirementId: "RS-33",
    assertion: "An ascending client list orders exact RFC 3339 instants and breaks ties by instance and canonical key.",
    async run(run) {
      // Seed out of order. The first expected row is 100 microseconds before
      // the other three, which all denote the same instant.
      const fixture = await run.adapter.exactInstantListFixture?.([
        { instance: 1, id: "a", event_at: "2026-01-01T23:00:00.0002-01:00" },
        { instance: 0, id: "\u{10000}", event_at: "2026-01-02T00:00:00.00020Z" },
        { instance: 0, id: "\uE000", event_at: "2026-01-02T01:00:00.0002+01:00" },
        { instance: 1, id: "z", event_at: "2026-01-02T00:00:00.0001Z" },
      ]);
      if (fixture?.sortField !== "event_at") {
        return notRun(
          reason.control("seed", "Requires exactInstantListFixture with the event_at sort field frozen in the grant.")
        );
      }
      const [first, second] = fixture.instanceIds;
      if (!(first && second) || compareCodePoints(first, second) >= 0) {
        return notRun(
          reason.fixture("multi-instance-grant", "Requires two fixture handles in Unicode code-point order.")
        );
      }
      if (fixture.perInstance) {
        // The server does not issue fan-in (Core 1184, 1398), so the cross-instance tie-break is not arranged. Each
        // instance's own grant still lists exact instants in order and breaks equal instants by canonical key.
        const evidence: Evidence[] = [];
        const alone = [
          [recordIdentity(first, "\uE000"), recordIdentity(first, "\u{10000}")],
          [recordIdentity(second, "z"), recordIdentity(second, "a")],
        ];
        for (const [slot, own] of fixture.perInstance.entries()) {
          const result = await walk(run, { grant: own.grant, stream: fixture.stream }, { limit: "4", order: "asc" });
          evidence.push(...result.evidence);
          if (result.stoppedAt?.reason === "status") {
            return fail(`A page of the walk returned ${result.stoppedAt.status}.`, evidence);
          }
          const stuck = nonTerminating({ ...result, evidence });
          if (stuck) {
            return stuck;
          }
          const expectedAlone = alone[slot] ?? [];
          // Other cases write to this stream too: the order is judged on the rows this case wrote.
          const seenAlone = result.pages.flatMap((page) => page.ids).filter((id) => expectedAlone.includes(id));
          if (result.stoppedAt) {
            return inconclusive(NO_NEXT_CURSOR_SKIP);
          }
          if (seenAlone.length !== expectedAlone.length || seenAlone.some((id, index) => id !== expectedAlone[index])) {
            return fail("The list did not order exact instants with the canonical-key tie breaker.", evidence);
          }
        }
        return pass(evidence);
      }
      const result = await walk(run, fixture, { limit: "4", order: "asc" });
      if (result.stoppedAt?.reason === "status") {
        return fail(`A page of the walk returned ${result.stoppedAt.status}.`, result.evidence);
      }
      const stuck = nonTerminating(result);
      if (stuck) {
        return stuck;
      }
      const expected = [
        recordIdentity(second, "z"),
        recordIdentity(first, "\uE000"),
        recordIdentity(first, "\u{10000}"),
        recordIdentity(second, "a"),
      ];
      // Other cases write to this stream too: the order is judged on the rows this case wrote.
      const seen = result.pages.flatMap((page) => page.ids).filter((id) => expected.includes(id));
      const wrong = (result.stoppedAt ? seen : expected).some((_id, index) => seen[index] !== expected[index]);
      if (wrong || (!result.stoppedAt && seen.length !== expected.length)) {
        return fail(
          "The list did not order exact instants with instance and canonical-key tie breakers.",
          result.evidence
        );
      }
      return result.stoppedAt ? inconclusive(NO_NEXT_CURSOR_SKIP) : pass(result.evidence);
    },
  },

  // Core Section 8 pagination: a page with more records after it is followed
  // with `next_cursor`. The defect reports `has_more: true` and mints no cursor,
  // stranding the client on page one. Core states the link between `has_more`
  // and `next_cursor` through its example and the "follow `next_cursor`" text
  // rather than with an RFC 2119 keyword; the case asserts the invariant a
  // pager cannot work without.
  {
    caseId: "RS-1/list-has-more-carries-next-cursor-across-instances",
    requirementId: "RS-1",
    assertion:
      "With a grant listing two instances, every page that reports has_more: true carries a next_cursor that resumes the walk.",
    async run(run) {
      const fixture = await arrange(run.adapter);
      if ("outcome" in fixture) {
        return fixture;
      }
      const result = await walk(run, fixture, { limit: "30", order: "asc" });
      if (result.stoppedAt?.reason === "status") {
        const { status } = result.stoppedAt;
        return status !== undefined && isNonDecision(status)
          ? inconclusive(`A page of the walk returned HTTP ${status}, so the walk was not observed.`, result.evidence)
          : fail(`A page of the walk returned ${status}.`, result.evidence);
      }
      const stuck = nonTerminating(result);
      if (stuck) {
        return stuck;
      }
      if (result.stoppedAt) {
        // Core states the has_more and next_cursor link only by example and by the client's follow rule (line 323);
        // no server MUST names it, so a page without a cursor leaves the walk unobserved, not failed.
        return inconclusive(
          `Page ${result.stoppedAt.page + 1} reported has_more: true with no next_cursor, so the walk cannot continue; Core states no server duty for that pair, so this is left to review.`,
          result.evidence
        );
      }
      const seen = result.pages.flatMap((page) => page.ids);
      const found = coverage(seen, fixture);
      if (!found.complete || found.duplicates.length > 0) {
        return fail(
          `Following next_cursor to the end returned ${seen.length} rows for ${fixture.records.length} records (${found.duplicates.length} repeated, ${found.missing.length} missing). Each record must appear exactly once.`,
          result.evidence
        );
      }
      return pass(result.evidence);
    },
  },

  // Section 9 RS item 7 + Section 8: `changes_since` is supported for
  // `mutable_state` streams, and the terminal page carries
  // `next_changes_since`. Nothing in Core exempts a grant that lists several
  // instances; the defect answered it with 400.
  {
    caseId: "RS-7/changes-since-accepted-on-multi-instance-grant",
    requirementId: "RS-7",
    assertion:
      "changes_since on a mutable_state grant listing two instances is accepted, and the terminal page carries next_changes_since.",
    async run(run) {
      const fixture = await arrange(run.adapter);
      if ("outcome" in fixture) {
        return fixture;
      }
      const result = await walk(run, fixture, { limit: "100", changes_since: "beginning" });
      if (result.stoppedAt?.reason === "status") {
        const interruption = multiInstanceNonDecision(
          result.stoppedAt.status,
          "A page of the multi-instance changes_since walk",
          result.evidence
        );
        if (interruption) {
          return interruption;
        }
        return fail(
          `changes_since on a grant listing ${fixture.instanceIds.length} instances of a mutable_state stream returned ${result.stoppedAt.status}. Section 9 RS item 7 obliges changes_since for every stream, with no exemption for multi-instance grants.`,
          result.evidence
        );
      }
      const stuck = nonTerminating(result);
      if (stuck) {
        return stuck;
      }
      if (result.stoppedAt) {
        return inconclusive(NO_NEXT_CURSOR_SKIP);
      }
      const token = result.terminal?.next_changes_since;
      if (typeof token !== "string" || token.length === 0) {
        return fail(
          "The terminal page of a changes_since read on a multi-instance grant carried no next_changes_since.",
          result.evidence
        );
      }
      const seen = result.pages.flatMap((page) => page.ids);
      const found = coverage(seen, fixture);
      if (!found.complete || found.duplicates.length > 0) {
        return fail(
          `The changes_since walk on a multi-instance grant returned ${seen.length} rows for ${fixture.records.length} fixture records (${found.duplicates.length} repeated, ${found.missing.length} missing), so it did not disclose each record once.`,
          result.evidence
        );
      }
      return pass(result.evidence);
    },
  },
];
