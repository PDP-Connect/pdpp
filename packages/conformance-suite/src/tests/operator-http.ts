// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { isDeepStrictEqual } from "node:util";
import { redactCredentials } from "../harness/adapter.ts";
import { approvedTermsProblem, grantTermDifferences } from "../harness/approved-grant-terms.ts";
import { frozenInstanceIds, frozenWindowMatches } from "../harness/grant-readback.ts";
import { grantSchemaViolations, REQUIRED_GRANT_VERSION } from "../harness/grant-schema.ts";
import { CORE_HTTP_VERSION, capturedExchanges, isNonDecision, PDPP_VERSION_HEADER, request, requestCore } from "../harness/http.ts";
import type { CapturedExchange } from "../harness/http-evidence-shape.ts";
import type { OperatorHttpFixture, OperatorRead } from "../harness/operator-http.ts";
import { OWNER_LIST_SORT_WITNESSES, RECORD_LIST_TIME_WINDOW } from "../harness/operator-http.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import type { CaseContext, CaseVerdict, ConformanceCase } from "../harness/runner.ts";
import {
  arrange,
  fail,
  inconclusive,
  notApplicable,
  notRun,
  pass,
  shareObservation,
  topologyGate,
  warning,
} from "../harness/runner.ts";
import type { Evidence } from "../report/result.ts";
import { reason } from "../report/verdict.ts";
import type { CoreCondition } from "../requirements/catalog.ts";
import { compareConsentTimes, isConsentTimeValue, parseRfc3339Instant } from "../source/consent-time.ts";
import { normalizeGrant } from "./authorization-server.ts";
import { matchesFreshnessMembership } from "./freshness-membership.ts";
import { advertisedGranularity, wholeUnixSecond } from "./freshness-time.ts";
import { advertisedIssuerOf } from "./authorization-server.ts";
import { object, rows } from "./record-wire.ts";
import { GRANULARITY_ADVERTISED, observedClientFreshnessAbsence } from "./resource-metadata.ts";
import { adjudicateRetainedProjection } from "./retained-projection.ts";

const CORE_ACCESS = "https://pdpp.dev/data-access";
const CORE_RECOVERY = "https://pdpp.dev/grant-lifecycle";
const TRAILING_SLASH = /\/$/u;
const EXPLICIT_FRESHNESS = /^(?:s-maxage|max-age)=[1-9]\d*$/u;

/** One operator read as the exchange it recorded: the request the adapter made beside its response. */
const readExchange = ({ request: sent, response }: OperatorRead): CapturedExchange => ({
  ...response,
  ...(sent && { request: sent }),
});

/** The read as evidence. A read the adapter recorded no request for adds none, so a case resting on it stays bare. */
const readEvidence = (read: OperatorRead) => capturedExchanges(readExchange(read));

function readOperatorFixture({ adapter }: CaseContext) {
  return arrange("operatorHttpFixture", async () => adapter.operatorHttpFixture?.());
}

const observeCollectionFixture = shareObservation(readOperatorFixture);

/** Core 2494 binds a deployment that supports browser cross-origin clients: the kit says none, and a preflight agrees. */
async function noBrowserClients(baseUrl: string, endpoint: string, stated: string): Promise<CaseVerdict> {
  const preflight = await request(baseUrl, endpoint, {
    method: "OPTIONS",
    headers: {
      origin: "http://127.0.0.1:1",
      "access-control-request-method": "GET",
      "access-control-request-headers": "authorization, pdpp-version",
    },
  });
  if (isNonDecision(preflight.status)) {
    return inconclusive("A decided answer to a cross-origin preflight.", [preflight.evidence]);
  }
  const allowed = preflight.headers.get("access-control-allow-origin");
  if (allowed !== null) {
    return notRun(
      reason.fixture(
        "browser-origin-and-stream",
        "The kit states no browser cross-origin client, but a preflight was given an allowed origin. Requires an opted-in browser origin."
      ),
      [preflight.evidence]
    );
  }
  return notApplicable(
    "Core line 2494: the deployment supports no browser cross-origin client.",
    {
      condition: { coreLine: 2494, condition: "A deployment supporting browser cross-origin clients" },
      evidence: [
        { source: "absentCapabilities.browser-cross-origin", observation: redactCredentials(stated) },
        { source: "Cross-origin preflight of a record list", observation: `HTTP ${preflight.status} with no access-control-allow-origin.` },
      ],
    },
    [preflight.evidence]
  );
}

function operatorCase(
  requirementId: string,
  slug: string,
  assertion: string,
  run: (fixture: OperatorHttpFixture, context: CaseContext) => CaseVerdict | Promise<CaseVerdict>,
  observe = readOperatorFixture
): ConformanceCase {
  return {
    requirementId,
    caseId: `${requirementId}/${slug}`,
    assertion,
    observation: { kind: "adapter-observed" },
    async run(context) {
      const fixture = await observe(context);
      return fixture
        ? run(fixture, context)
        : notRun(reason.control("seed", "Requires independent facts or captures from operatorHttpFixture."));
    },
  };
}

/** The loopback interface by address, and by the name RFC 6761 section 6.3 reserves for it (a browser sends that name as its origin). */
const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "[::1]", "localhost"];

function loopback(value?: string): URL | undefined {
  const url = value && URL.parse(value);
  return url &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    LOOPBACK_HOSTS.includes(url.hostname) &&
    !(url.username || url.password || url.search || url.hash)
    ? url
    : undefined;
}

function knownPath(resource: URL, name: string) {
  const suffix =
    name === "oauth-authorization-server" || resource.pathname === "/"
      ? resource.pathname.replace(TRAILING_SLASH, "")
      : resource.pathname;
  return `/.well-known/${name}${suffix}`;
}

function headerLines(exchange: OperatorRead["response"], name: string): string[] {
  return exchange.headers.filter(([key]) => key.toLowerCase() === name.toLowerCase()).map(([, value]) => value);
}

function tokens(values: readonly string[]): string[] {
  return values.flatMap((value) => value.split(",").map((entry) => entry.trim().toLowerCase()));
}

function confirmed(exchange: OperatorRead, selected = CORE_HTTP_VERSION): boolean {
  return (
    exchange.response.status === 200 &&
    isDeepStrictEqual(headerLines(exchange.response, PDPP_VERSION_HEADER), [selected]) &&
    !exchange.response.trailers?.some(([name]) => name.toLowerCase() === PDPP_VERSION_HEADER.toLowerCase())
  );
}

function reusable(exchange: OperatorRead): boolean {
  const cache = tokens(headerLines(exchange.response, "Cache-Control"));
  const explicitFreshness = cache.some((directive) => EXPLICIT_FRESHNESS.test(directive));
  return explicitFreshness && !cache.includes("no-store");
}

function recordEnvelope(read: OperatorRead) {
  const body = object(read.response.body);
  return body?.object === "list" && typeof body.has_more === "boolean" && Array.isArray(body.data) ? body : undefined;
}

const CORE_RECORD_MEMBERS = new Set(["object", "id", "instance_id", "stream", "data", "deleted", "emitted_at", "evidence", "expanded"]);

/**
 * The records with the members Core defines. A client ignores any other member of a record object (Core 2060), so one a
 * product adds beside them does not change the list. Nothing inside `data` is left out: every field there is disclosed.
 */
function coreRecords(value: unknown): unknown {
  return Array.isArray(value)
    ? value.map((row) => Object.fromEntries(Object.entries(object(row) ?? {}).filter(([name]) => CORE_RECORD_MEMBERS.has(name))))
    : value;
}

/**
 * A read made under an identifier the deployment does not serve: Core 2478-2486 require 400 `unsupported_version`, no
 * representation, and no selected contract (so no `PDPP-Version` response field).
 */
function refusedUnserved(read: OperatorRead): boolean {
  return (
    read.requestedVersion !== undefined &&
    read.requestedVersion !== CORE_HTTP_VERSION &&
    read.response.status === 400 &&
    object(object(read.response.body)?.error)?.code === "unsupported_version" &&
    headerLines(read.response, PDPP_VERSION_HEADER).length === 0 &&
    !recordEnvelope(read) &&
    !Array.isArray(object(read.response.body)?.data)
  );
}

const OWNER_SORT_CASE = "8.12-29/owner-list-uses-current-cursor-field";
const OWNER_SORT_LIMIT = String(Object.keys(OWNER_LIST_SORT_WITNESSES).length);

type OwnerSortFixture = NonNullable<OperatorHttpFixture["ownerListSort"]>;

/** The historical client grants of the capture, each with the client handles of the instances it must cover. */
function historicalClientReads(fixture: OwnerSortFixture) {
  const { client, instances } = fixture;
  return "grants" in client
    ? client.grants.map(({ grant, asc }, index) => ({ grant, asc, handles: [instances[index]?.client] }))
    : [{ grant: client.grant, asc: client.asc, handles: instances.map(({ client: handle }) => handle) }];
}

function sortScopeConfirmed(fixture: OwnerSortFixture): boolean {
  const { currentDeclaration: current, priorDeclaration: prior, instances, owner, client } = fixture;
  const scope = owner?.scope;
  if (
    !(current?.sourceId && current.stream && current.version && prior?.version && scope && client) ||
    current.version === prior.version ||
    prior.sourceId !== current.sourceId ||
    prior.stream !== current.stream ||
    current.cursorField !== "current_at" ||
    prior.cursorField !== "prior_at" ||
    !isDeepStrictEqual(current.primaryKey, ["id"]) ||
    scope.sourceId !== current.sourceId ||
    scope.stream !== current.stream ||
    instances?.length !== 2 ||
    !instances.every((pair) => pair?.owner && pair.client) ||
    compareCodePoints(instances[0].owner, instances[1].owner) >= 0 ||
    instances[0].client === instances[1].client ||
    !Array.isArray(scope.instanceIds) ||
    scope.instanceIds.length !== 2 ||
    !instances.every(({ owner: handle }) => scope.instanceIds.includes(handle))
  ) {
    return false;
  }
  return historicalClientReads(fixture).every(({ grant: issued, handles }) => {
    const grant = object(issued);
    if (
      !grant ||
      grantSchemaViolations(grant).length ||
      object(grant.source)?.id !== current.sourceId ||
      object(grant.source_declaration)?.version !== prior.version
    ) {
      return false;
    }
    const [member, extra] = grant.streams as { [key: string]: unknown; instance_ids: string[] }[];
    return (
      !!member &&
      !extra &&
      member.name === current.stream &&
      member.sort_field === prior.cursorField &&
      member.resources === undefined &&
      member.time_constraint === undefined &&
      member.instance_ids.length === handles.length &&
      handles.every((handle) => typeof handle === "string" && member.instance_ids.includes(handle))
    );
  });
}

/**
 * The record ids of one terminal page, in the order read, when the page holds exactly the witnesses named by `ids`
 * (default: all six) and each is at the instance handle its seed names.
 */
function capturedSortOrder(
  read: OperatorRead,
  stream: string,
  handles: readonly string[],
  ids: readonly string[] = Object.keys(OWNER_LIST_SORT_WITNESSES)
): string[] | undefined {
  const page = recordEnvelope(read);
  const records = rows(page);
  if (!confirmed(read) || page?.has_more !== false || records?.length !== ids.length) {
    return;
  }
  const expected = new Map(
    Object.entries(OWNER_LIST_SORT_WITNESSES)
      .filter(([id]) => ids.includes(id))
      .map(([id, seed]) => [id, handles[seed.instance]])
  );
  const order: string[] = [];
  for (const row of records) {
    if (
      row.object !== "record" ||
      row.stream !== stream ||
      row.deleted === true ||
      typeof row.id !== "string" ||
      !expected.has(row.id) ||
      row.instance_id !== expected.get(row.id)
    ) {
      return;
    }
    order.push(row.id);
    expected.delete(row.id);
  }
  return order;
}

/** The witnesses of the given instance (or all of them) in the historical client order: ascending prior_at. */
function historicalOrder(instance?: number): string[] {
  return Object.entries(OWNER_LIST_SORT_WITNESSES)
    .filter(([, seed]) => instance === undefined || seed.instance === instance)
    .sort(([, left], [, right]) => compareCodePoints(left.prior_at, right.prior_at))
    .map(([id]) => id);
}

export function ownerListSort({ ownerListSort: fixture, ownerListSortMissing }: OperatorHttpFixture): CaseVerdict {
  if (
    !(fixture && sortScopeConfirmed(fixture) && isDeepStrictEqual(fixture.seededRecords, OWNER_LIST_SORT_WITNESSES))
  ) {
    return notRun(
      reason.fixture(
        "seeded-streams",
        ownerListSortMissing ? `The owner sort fixture is missing ${ownerListSortMissing}.` : "Requires independent seed, declaration change, owner scope and historical grant evidence for the sort fixture."
      )
    );
  }
  const {
    owner,
    instances,
    currentDeclaration: { stream },
  } = fixture;
  const clientReads = historicalClientReads(fixture);
  const queries = [
    [owner.asc, "asc"],
    [owner.desc, "desc"],
    ...clientReads.map(({ asc }) => [asc, "asc"] as const),
  ] as const;
  if (
    !queries.every(
      ([read, order]) =>
        read.stream === stream &&
        (read.requestedVersion ?? CORE_HTTP_VERSION) === CORE_HTTP_VERSION &&
        isDeepStrictEqual(read.query, { limit: OWNER_SORT_LIMIT, order })
    )
  ) {
    return notRun(
      reason.fixture(
        "owner-and-client-sort-captures",
        "Requires ordinary bounded Core list captures in both owner directions and ascending client order."
      )
    );
  }
  // The control: every client grant lists the records of its own instances in the historical order (ascending prior_at).
  const clientHandles = instances.map(({ client: handle }) => handle);
  const historical = clientReads.every(({ asc, handles }) => {
    const covered = handles.map((handle) => clientHandles.indexOf(handle as string));
    const ids = Object.entries(OWNER_LIST_SORT_WITNESSES)
      .filter(([, seed]) => covered.includes(seed.instance))
      .map(([id]) => id);
    const expected = covered.length === clientHandles.length ? historicalOrder() : historicalOrder(covered[0]);
    return isDeepStrictEqual(capturedSortOrder(asc, stream, clientHandles, ids), expected);
  });
  if (!historical) {
    return notRun(
      reason.fixture(
        "owner-and-client-sort-captures",
        "The positive control did not return the records of its grant in the historical client sort order."
      )
    );
  }
  const ownerHandles = instances.map(({ owner: handle }) => handle);
  const asc = capturedSortOrder(owner.asc, stream, ownerHandles);
  const desc = capturedSortOrder(owner.desc, stream, ownerHandles);
  // d has the earlier current date. a, b and c tie on the later date. e and f have no value to sort.
  if (asc && !isDeepStrictEqual(asc, ["d", "b", "c", "a", "e", "f"])) {
    return fail("The ascending owner list returned the seeded records in the wrong current cursor-field order.");
  }
  if (desc && !isDeepStrictEqual(desc, ["a", "c", "b", "d", "f", "e"])) {
    return fail("The descending owner list returned the seeded records in the wrong current cursor-field order.");
  }
  return asc && desc
    ? pass([...readEvidence(owner.asc), ...readEvidence(owner.desc), ...clientReads.flatMap(({ asc }) => readEvidence(asc))])
    : notRun(
        reason.fixture(
          "owner-and-client-sort-captures",
          "Both owner directions require a confirmed terminal list containing all six seeded records."
        )
      );
}

/**
 * The grant members the client asked for, plus the window, apart from what the AS stamps at issuance: `grant_id`,
 * `issued_at` and `expires_at` (Core 1389: optional, set by the AS). Two grants issued moments apart under one request
 * can differ in those three without differing in any term the client selected.
 */
function frozenTerms(grant: Record<string, unknown>) {
  const { grant_id: _id, issued_at: _issuedAt, expires_at: _expiresAt, ...terms } = grant;
  return normalizeGrant(terms);
}

function pairedTimeScope({ bounded, unbounded, field }: NonNullable<OperatorHttpFixture["recordListTimeWindow"]>) {
  const controlGrant = object(unbounded.grant);
  const narrowedGrant = object(bounded.grant);
  if (
    !(controlGrant && narrowedGrant) ||
    typeof controlGrant.grant_id !== "string" ||
    typeof narrowedGrant.grant_id !== "string" ||
    grantSchemaViolations(controlGrant).length ||
    grantSchemaViolations(narrowedGrant).length ||
    controlGrant.grant_id === narrowedGrant.grant_id
  ) {
    return { problem: "the two captures did not carry two distinct, schema-valid issued grants" };
  }
  const controlTerms = frozenTerms(controlGrant);
  const narrowedTerms = frozenTerms(narrowedGrant);
  const [control, extraControl] = controlTerms.streams as readonly Record<string, unknown>[];
  const [narrowed] = narrowedTerms.streams as readonly Record<string, unknown>[];
  const { since, until } = RECORD_LIST_TIME_WINDOW;
  if (
    !(control && narrowed) ||
    extraControl ||
    typeof control.name !== "string" ||
    !Array.isArray(control.instance_ids) ||
    control.instance_ids.length !== 1 ||
    !Array.isArray(control.fields) ||
    !control.fields.includes(field) ||
    control.resources !== undefined ||
    control.time_constraint !== undefined
  ) {
    return { problem: "the unbounded grant was not one stream, one instance, the tested field and no window" };
  }
  const expectedTerms: Record<string, unknown> = {
    ...controlTerms,
    streams: [{ ...control, time_constraint: narrowed.time_constraint }],
  };
  if (!isDeepStrictEqual(expectedTerms, narrowedTerms)) {
    // Member names only, never values: the reader learns which grant member differed without a grant leaking.
    const memberNames = (left: Record<string, unknown>, right: Record<string, unknown>) =>
      [...new Set([...Object.keys(left), ...Object.keys(right)])]
        .filter((name) => !isDeepStrictEqual(left[name], right[name]))
        .sort();
    const streamDiffs = memberNames(object(control) ?? {}, object(narrowed) ?? {}).filter(
      (name) => name !== "time_constraint"
    );
    const topDiffs = memberNames(expectedTerms, narrowedTerms).filter((name) => name !== "streams");
    const named = [...topDiffs, ...streamDiffs.map((name) => `streams[0].${name}`)];
    return {
      problem: `the two grants differed in more than the time window${named.length ? ` (members that differed: ${named.join(", ")})` : ""}`,
    };
  }
  if (
    !frozenWindowMatches(bounded.grant, narrowedGrant.grant_id, control.name, "date-time", {
      field,
      from: since,
      to: until,
    })
  ) {
    return {
      problem: "the bounded grant's frozen time_constraint was not the exact date-time window on the tested field",
    };
  }
  return {
    stream: control.name,
    instance: control.instance_ids[0],
    unboundedGrantId: controlGrant.grant_id,
    boundedGrantId: narrowedGrant.grant_id,
  };
}

function recordedListUrl(value: unknown, recordsPath: string, baseUrl: string): URL | undefined {
  const expected = new URL(recordsPath, baseUrl);
  const url = typeof value === "string" ? URL.parse(value, baseUrl) : undefined;
  return url &&
    url.origin === expected.origin &&
    url.pathname === expected.pathname &&
    !url.username &&
    !url.password &&
    !url.hash
    ? url
    : undefined;
}

function contradictsOrdinaryList(body: unknown, recordsPath: string, baseUrl: string) {
  const page = object(body);
  if (page?.object !== "list") {
    return false;
  }
  if (Object.hasOwn(page, "next_changes_since")) {
    return true;
  }
  if (!Object.hasOwn(page, "url")) {
    return false;
  }
  const url = recordedListUrl(page.url, recordsPath, baseUrl);
  return !url || url.searchParams.has("changes_since");
}

function seededWindowTimes(seeds: NonNullable<OperatorHttpFixture["recordListTimeWindow"]>["seededRecords"]) {
  const times = new Map<string, string>();
  for (const edge of ["before", "atSince", "inside", "atUntil"] as const) {
    const seed = seeds?.[edge];
    if (typeof seed?.id !== "string" || !seed.id || seed.time !== RECORD_LIST_TIME_WINDOW[edge] || times.has(seed.id)) {
      return;
    }
    times.set(seed.id, seed.time);
  }
  return times;
}

function boundedListMembership(
  { recordListTimeWindow }: OperatorHttpFixture,
  { adapter, path }: CaseContext
): CaseVerdict {
  if (!recordListTimeWindow) {
    return notRun(
      reason.fixture(
        "bounded-record-list-captures",
        "Requires ordinary unbounded and date-time-bounded client list captures."
      )
    );
  }
  const scope = pairedTimeScope(recordListTimeWindow);
  if ("problem" in scope) {
    return notRun(
      reason.fixture(
        "bounded-record-list-captures",
        `The issued grants did not establish matching client scope and the exact frozen date-time window: ${scope.problem}.`
      )
    );
  }
  const { bounded, unbounded, field, seededRecords } = recordListTimeWindow;
  const reads = [
    [unbounded.read, scope.unboundedGrantId],
    [bounded.read, scope.boundedGrantId],
  ] as const;
  if (
    reads.some(
      ([{ clientRecordScope }, grantId]) =>
        clientRecordScope?.grantId !== grantId || clientRecordScope.stream !== scope.stream
    )
  ) {
    return notRun(
      reason.fixture(
        "bounded-record-list-captures",
        "Each capture must identify its issued client grant and the granted record stream."
      )
    );
  }
  const query = object(unbounded.read.query);
  if (
    !(query && isDeepStrictEqual(query, bounded.read.query)) ||
    reads.some(([read]) => (read.requestedVersion ?? CORE_HTTP_VERSION) !== CORE_HTTP_VERSION) ||
    Object.keys(query).some((key) => key !== "limit" && key !== "order")
  ) {
    return notRun(
      reason.fixture(
        "bounded-record-list-captures",
        "Requires matching ordinary Core list queries without a cursor, sync, filter or sparse fieldset."
      )
    );
  }
  const recordsPath = path(`/streams/${encodeURIComponent(scope.stream)}/records`);
  if (reads.some(([{ response }]) => contradictsOrdinaryList(response.body, recordsPath, adapter.baseUrl))) {
    return notRun(
      reason.fixture(
        "bounded-record-list-captures",
        "A captured list identified a different endpoint or incremental sync."
      )
    );
  }

  const seededTimes = seededWindowTimes(seededRecords);
  if (!(seededRecords && seededTimes)) {
    return notRun(
      reason.fixture(
        "seeded-streams",
        "Requires four independently seeded records with distinct IDs and the prescribed exact times."
      )
    );
  }
  const hasIdentity = (row: Record<string, unknown>): row is Record<string, unknown> & { id: string } =>
    row.object === "record" &&
    typeof row.id === "string" &&
    row.id.length > 0 &&
    row.stream === scope.stream &&
    row.instance_id === scope.instance &&
    row.deleted !== true;
  const controlPage = recordEnvelope(unbounded.read);
  const inventory = rows(controlPage);
  if (
    !confirmed(unbounded.read) ||
    controlPage?.has_more !== false ||
    inventory?.length !== seededTimes.size ||
    !inventory.every((row) => {
      const time = object(row.data)?.[field];
      return hasIdentity(row) && typeof time === "string" && seededTimes.get(row.id) === time;
    }) ||
    new Set(inventory.map(({ id }) => id)).size !== inventory.length
  ) {
    return notRun(
      reason.fixture(
        "seeded-streams",
        "The unbounded client list did not return all four independently seeded IDs and times in one Core page."
      )
    );
  }

  const page = recordEnvelope(bounded.read);
  const result = rows(page);
  const expected = new Set([seededRecords.atSince.id, seededRecords.inside.id]);
  if (!(confirmed(bounded.read) && page && result)) {
    return fail("The granted bounded list did not return a successful Core records page.");
  }
  if (
    result.some((row) => !(hasIdentity(row) && expected.has(row.id))) ||
    new Set(result.map(({ id }) => id)).size !== result.length
  ) {
    return fail("The bounded list returned an out-of-window, unexpected or duplicate record.");
  }
  if (page.has_more) {
    return inconclusive("The bounded capture ended before its terminal page, so complete membership is unobserved.");
  }
  return result.length === expected.size
    ? pass([...readEvidence(unbounded.read), ...readEvidence(bounded.read)])
    : fail("The bounded list omitted a record at the inclusive start or inside the window.");
}

function freshnessSuccessTimes(
  freshness: unknown,
  authorized: readonly string[]
): Map<string, string | null> | undefined {
  if (
    !(
      Array.isArray(freshness) &&
      freshness.length === authorized.length &&
      matchesFreshnessMembership(freshness, authorized)
    )
  ) {
    return;
  }
  const entries = new Map<string, string | null>();
  for (const raw of freshness) {
    const entry = object(raw);
    if (
      typeof entry?.instance_id !== "string" ||
      (entry.last_success_at !== null && typeof entry.last_success_at !== "string")
    ) {
      return;
    }
    entries.set(entry.instance_id, entry.last_success_at);
  }
  return entries;
}

/**
 * The reads address one stream under one grant and credential: each carries the grant and stream its request was
 * bound to, the same scope, and the same record endpoint path (the continuation adds only its cursor query).
 */
function sameRecordPath(reads: readonly OperatorRead[]): boolean {
  const [head] = reads;
  const path = (read: OperatorRead) => (read.request ? URL.parse(read.request.url)?.pathname : undefined);
  return (
    head?.clientRecordScope !== undefined &&
    path(head) !== undefined &&
    reads.every(
      (read) => isDeepStrictEqual(read.clientRecordScope, head.clientRecordScope) && path(read) === path(head)
    )
  );
}

function freshnessMap(read: OperatorRead, authorized: readonly string[]): Map<string, string | null> | undefined {
  const freshness = object(read.response.body)?.freshness;
  if (Array.isArray(freshness) && freshness.some((raw) => Object.hasOwn(object(raw) ?? {}, "last_failure_at"))) {
    return;
  }
  return freshnessSuccessTimes(freshness, authorized);
}

/** Core 2604, the condition of RS-25a to RS-25e, which the collection freshness cases cite. */
const RS_25_ATTACH: CoreCondition = { coreLine: 2604, condition: "When it attaches `freshness`" };
/** Core 2040, the condition of 8.5-4, the record `freshness-capability-is-discoverable` is linked to. */
const GRANULARITY_ATTACH: CoreCondition = {
  coreLine: 2040,
  condition: "when the resource server attaches `freshness` to a client-token response",
};

/**
 * A freshness case runs on the collection fixtures only when the resource server attaches `freshness`. Freshness is
 * optional (Core 2175), and the ordinary client listing, stream metadata and record page show whether it is attached,
 * so a server that attaches none makes the case Not applicable on what those requests returned, with no fixture.
 * `record` names the record whose verdict the case also gives, when the plan reads one per record.
 */
function whenFreshnessAttached(
  condition: CoreCondition,
  freshnessCase: ConformanceCase,
  record?: string
): ConformanceCase {
  return {
    ...freshnessCase,
    async run(context) {
      const absent = await observedClientFreshnessAbsence(context, condition);
      if (!absent) {
        return freshnessCase.run(context);
      }
      return record ? { ...absent, byRecord: { [record]: absent } } : absent;
    },
  };
}

/** Core 2494, the condition of 8.17-20, which the reusable-representation case cites. */
const REUSABLE_VERSIONED: CoreCondition = {
  coreLine: 2494,
  condition: "If a response is reusable by an HTTP cache and its representation depends on `PDPP-Version`",
};

/**
 * `Vary: PDPP-Version` binds only a response an HTTP cache may reuse. The ordinary client stream listing, stream
 * metadata and record page each state `Cache-Control: no-store`, which no cache may reuse. When all three decode and
 * state it, the duty does not arise and the case is Not applicable on those answers. A reusable or unlabelled response,
 * or a read that fails, leaves the case on its own route; undefined.
 */
async function observedNoReusableResponse({
  adapter,
  path,
  streams,
}: Pick<CaseContext, "adapter" | "path" | "streams">): Promise<CaseVerdict | undefined> {
  const [stream] = streams;
  const grant = stream && (await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] }));
  if (!(stream && grant)) {
    return undefined;
  }
  const name = encodeURIComponent(stream.name);
  const evidence: Evidence[] = [];
  const observed: { readonly source: string; readonly observation: string }[] = [];
  for (const target of [path("/streams"), path(`/streams/${name}`), path(`/streams/${name}/records`)]) {
    // biome-ignore lint/performance/noAwaitInLoops: the three reads are independent, and a failed one ends the loop.
    const response = await requestCore(adapter.baseUrl, target, { token: grant.accessToken });
    evidence.push(response.evidence);
    const control = response.headers.get("cache-control") ?? "";
    if (response.status !== 200 || !tokens([control]).includes("no-store")) {
      return undefined;
    }
    observed.push({ source: `GET ${target}`, observation: `HTTP 200; Cache-Control: ${control}.` });
  }
  return notApplicable(
    "Every sampled client response states Cache-Control: no-store, so no response is reusable by an HTTP cache and none needs `Vary: PDPP-Version`.",
    { condition: REUSABLE_VERSIONED, evidence: observed as [(typeof observed)[number], ...typeof observed] },
    evidence
  );
}

function whenAResponseIsReusable(reusableCase: ConformanceCase): ConformanceCase {
  return {
    ...reusableCase,
    async run(context) {
      return (await observedNoReusableResponse(context)) ?? reusableCase.run(context);
    },
  };
}

type CollectionFreshness = NonNullable<OperatorHttpFixture["freshness"]>;

function attachedFreshness(capture: OperatorRead) {
  const page = confirmed(capture) ? recordEnvelope(capture) : undefined;
  return page && Object.hasOwn(page, "freshness") ? page : undefined;
}

function collectionFreshnessCase(
  slug: string,
  assertion: string,
  judge: (fixture: CollectionFreshness) => CaseVerdict
): ConformanceCase {
  const own = operatorCase(
    "RS-25",
    slug,
    assertion,
    ({ freshness }) =>
      freshness
        ? judge(freshness)
        : notRun(
            reason.fixture(
              "collection-freshness-captures",
              "Requires ordinary client reads around fixture collections."
            )
          ),
    observeCollectionFixture
  );
  if (slug !== "freshness-capability-is-discoverable") {
    return whenFreshnessAttached(RS_25_ATTACH, own);
  }
  // The declaration does not depend on a collection: without collection captures the ordinary client reads decide it.
  return whenFreshnessAttached(GRANULARITY_ATTACH, {
    ...own,
    async run(context) {
      const fixture = await observeCollectionFixture(context);
      return fixture?.freshness ? own.run(context) : GRANULARITY_ADVERTISED.run(context);
    },
  });
}

function collectionInventory({ instances }: CollectionFreshness): readonly string[] | undefined {
  if (
    Array.isArray(instances) &&
    instances.length > 0 &&
    instances.every((id) => typeof id === "string" && id.length > 0) &&
    new Set(instances).size === instances.length
  ) {
    return instances;
  }
  return undefined;
}

function requestPath(read: OperatorRead): string | undefined {
  if (!read.request) {
    return undefined;
  }
  try {
    return `${read.request.method} ${new URL(read.request.url, "http://capture.invalid").pathname}`;
  } catch {
    return undefined;
  }
}

/** Both reads address the same record path under the same grant and stream, so only the contract can differ. */
/** Core 2247 and 2490 with one contract: the cursor works on it; the same continuation under another identifier is refused. */
function oneContractContinuation(oneContract: NonNullable<OperatorHttpFixture["oneContract"]>) {
  const { first, original, unserved } = oneContract;
  const marker = recordEnvelope(first)?.next_cursor;
  if (
    !(
      confirmed(first) &&
      typeof marker === "string" &&
      marker &&
      first.requestedVersion === CORE_HTTP_VERSION &&
      original.requestedVersion === CORE_HTTP_VERSION &&
      original.query?.cursor === marker &&
      unserved.query?.cursor === marker &&
      isDeepStrictEqual(original.query, unserved.query) &&
      sameReadTarget(original, unserved) &&
      sameReadTarget(first, original)
    )
  ) {
    return notRun(
      reason.fixture(
        "versioned-continuation-captures",
        "The captured requests did not establish the same working continuation and an unserved identifier."
      )
    );
  }
  const worked = confirmed(original) && Boolean(rows(original.response.body)?.length);
  const refused = refusedUnserved(unserved);
  const evidence = [...readEvidence(original), ...readEvidence(unserved)];
  const verdict =
    worked && refused
      ? pass(evidence)
      : fail(
          worked
            ? "The continuation was not refused as unsupported_version, without data or a selected contract, under an identifier the deployment does not serve."
            : "The cursor did not continue under the contract that issued it.",
          evidence
        );
  const record =
    verdict.outcome === "pass" && !evidence.length
      ? notRun(reason.fixture("versioned-continuation-captures", "Captured continuation requests at both identifiers."))
      : verdict;
  return { ...verdict, byRecord: { "8.L2247b": record } };
}

function sameReadTarget(a: OperatorRead, b: OperatorRead): boolean {
  const path = requestPath(a);
  return (
    path !== undefined &&
    path === requestPath(b) &&
    a.clientRecordScope !== undefined &&
    isDeepStrictEqual(a.clientRecordScope, b.clientRecordScope)
  );
}

function comparableCollectionPage(before: OperatorRead, capture: OperatorRead) {
  return isDeepStrictEqual(before.query, capture.query) &&
    isDeepStrictEqual(before.clientRecordScope, capture.clientRecordScope)
    ? attachedFreshness(capture)
    : undefined;
}

function compareSuccessTimes(before: string | null, after: string | null): number {
  if (before === null && after === null) {
    return 0;
  }
  if (before === null) {
    return isConsentTimeValue(after, "date-time") ? -1 : Number.NaN;
  }
  if (after === null) {
    return isConsentTimeValue(before, "date-time") ? 1 : Number.NaN;
  }
  return compareConsentTimes(before, after, "date-time") ?? Number.NaN;
}

function closedCollectionInterval({ completion, observedAt, protectedMetadata }: CollectionFreshness) {
  const granularity = protectedMetadata.status === 200 ? advertisedGranularity(protectedMetadata.body) : undefined;
  const completed = parseRfc3339Instant(completion);
  const observed = parseRfc3339Instant(observedAt);
  if (!(granularity !== undefined && granularity > 0 && completed && observed)) {
    return;
  }
  // Both the boundary and the end of its interval fall on whole Unix seconds.
  const boundary = Math.floor(completed.unixMillis / 1000 / granularity) * granularity;
  return observed.unixMillis / 1000 >= boundary + granularity ? { boundary, granularity } : undefined;
}

function collectionProgressCase(
  slug: string,
  assertion: string,
  judge: (observation: {
    order: number;
    before: string | null;
    after: string | null;
    boundary: number;
    granularity: number;
  }) => CaseVerdict
): ConformanceCase {
  return collectionFreshnessCase(slug, assertion, (freshness) => {
    const { before, afterIncluded, updatedInstance } = freshness;
    const interval = closedCollectionInterval(freshness);
    if (!interval) {
      return notRun(
        reason.fixture(
          "collection-freshness-captures",
          "Requires a committed collection with an interval known to have closed at the declared granularity."
        )
      );
    }
    const instances = collectionInventory(freshness);
    if (!instances?.includes(updatedInstance)) {
      return notRun(
        reason.fixture(
          "collection-freshness-captures",
          "Requires an independently authorized handle for the collected instance."
        )
      );
    }
    const initial = freshnessSuccessTimes(attachedFreshness(before)?.freshness, instances);
    const included = freshnessSuccessTimes(comparableCollectionPage(before, afterIncluded)?.freshness, instances);
    if (!(initial && included)) {
      return notRun(
        reason.fixture(
          "collection-freshness-captures",
          "Requires comparable success values for the independently authorized instances."
        )
      );
    }
    const previous = initial.get(updatedInstance) ?? null;
    const current = included.get(updatedInstance) ?? null;
    const order = compareSuccessTimes(previous, current);
    if (Number.isNaN(order)) {
      return notRun(
        reason.fixture(
          "collection-freshness-captures",
          "Requires readable success timestamps for the collected instance."
        )
      );
    }
    const verdict = judge({ order, before: previous, after: current, ...interval });
    // A pass rests on the two collection reads it compared and on the metadata that set the granularity.
    return verdict.outcome === "pass"
      ? {
          ...verdict,
          evidence: [
            ...readEvidence(before),
            ...readEvidence(afterIncluded),
            ...capturedExchanges(freshness.protectedMetadata),
          ],
        }
      : verdict;
  });
}

type FreshnessPageCoverage = NonNullable<OperatorHttpFixture["freshnessPageCoverage"]>;

function freshnessPageCase(
  slug: string,
  assertion: string,
  compare: (coverage: FreshnessPageCoverage) => CaseVerdict
): ConformanceCase {
  return operatorCase("RS-25", slug, assertion, ({ freshnessPageCoverage }, { adapter, path }) => {
    if (!freshnessPageCoverage) {
      return notRun(
        reason.fixture(
          "grant-instance-page-captures",
          "Requires independently inventoried grant instances and populated and empty client record captures."
        )
      );
    }
    const { scope, instances, collectedInstance, neverCollectedInstance, populated, empty } = freshnessPageCoverage;
    if (
      !(
        scope?.grantId &&
        scope.stream &&
        [populated, empty].every(
          ({ clientRecordScope }) =>
            clientRecordScope?.grantId === scope.grantId && clientRecordScope.stream === scope.stream
        )
      )
    ) {
      return notRun(
        reason.fixture(
          "grant-instance-page-captures",
          "The captures were not both bound to the client grant and stream that supplied the inventory."
        )
      );
    }
    if (
      !Array.isArray(instances) ||
      collectedInstance === neverCollectedInstance ||
      !instances.includes(collectedInstance) ||
      !instances.includes(neverCollectedInstance) ||
      instances.some((id) => !id) ||
      new Set(instances).size !== instances.length
    ) {
      return notRun(
        reason.fixture(
          "grant-instance-page-captures",
          "The independent grant inventory did not establish distinct collected and never-collected handles."
        )
      );
    }
    const populatedPage = recordEnvelope(populated);
    const emptyPage = recordEnvelope(empty);
    if (!(confirmed(populated) && confirmed(empty) && populatedPage && emptyPage)) {
      return notRun(reason.fixture("grant-instance-page-captures", "Requires confirmed Core record-list captures."));
    }
    const recordsPath = path(`/streams/${encodeURIComponent(scope.stream)}/records`);
    if (
      [populatedPage, emptyPage].some(
        (page) => Object.hasOwn(page, "url") && !recordedListUrl(page.url, recordsPath, adapter.baseUrl)
      )
    ) {
      return notRun(
        reason.fixture(
          "grant-instance-page-captures",
          "A captured list identified a different record endpoint from the inventoried stream."
        )
      );
    }
    const populatedRows = rows(populatedPage);
    if (
      populatedRows?.some(
        (row) =>
          row.stream !== scope.stream ||
          typeof row.instance_id !== "string" ||
          !instances.includes(row.instance_id) ||
          row.instance_id === neverCollectedInstance
      )
    ) {
      return notRun(
        reason.fixture(
          "grant-instance-page-captures",
          "The populated capture contained a record inconsistent with the inventoried stream or instances."
        )
      );
    }
    if (
      rows(emptyPage)?.length !== 0 ||
      !populatedRows?.some((row) => row.instance_id === collectedInstance && row.deleted !== true)
    ) {
      return notRun(
        reason.fixture(
          "grant-instance-page-captures",
          "The captures did not demonstrate a collected record and a separate empty Core record page."
        )
      );
    }

    return compare(freshnessPageCoverage);
  });
}

const MAX_FRESHNESS_WALK_PAGES = 100;
const FRESHNESS_ATTACH_CONDITION = { coreLine: 2604, condition: "When it attaches `freshness`" } as const;

interface FreshnessPage {
  readonly freshness: unknown;
  readonly rowCount: number;
}

/**
 * Core 2604: a resource server that attaches `freshness` lists one entry for each instance the query context
 * authorizes, whatever the page contains. The suite issues the grant itself, takes the authorized instances from the
 * grant the authorization server returned, and reads a populated sync page and the empty page of the next session
 * from the resource server in this run.
 */
const liveFreshnessPageMembershipCase: ConformanceCase = {
  requirementId: "RS-25",
  caseId: "RS-25/freshness-page-membership-matches-frozen-grant",
  assertion:
    "Populated and empty client record pages that attach freshness list every frozen grant instance exactly once and omit stream.",
  observation: { kind: "adapter-observed" },
  async run(context) {
    // RS-25a is judged on this case's own observation, so the record takes the case's verdict as its entry.
    const verdict = await liveFreshnessPageMembership(context);
    return { ...verdict, byRecord: { "RS-25a": verdict } };
  },
};

async function liveFreshnessPageMembership({
  adapter,
  path,
  streamWith,
}: Pick<CaseContext, "adapter" | "path" | "streamWith">): Promise<CaseVerdict> {
  {
    const stream = streamWith("mutable_state");
    if (!stream) {
      return notRun(
        reason.fixture("mutable-state-stream", "Requires a seeded mutable_state stream, so a sync session can be read.")
      );
    }
    const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
    if (!grant) {
      return notRun(reason.control("issueGrant", "Could not issue a client grant to read freshness."));
    }
    const instances = frozenInstanceIds(grant, stream.name);
    if (!instances) {
      return notRun(
        reason.fixture(
          "frozen-issuer-instance-handles",
          "Requires the instance handles the authorization server froze into the issued grant."
        )
      );
    }
    const recordsPath = path(`/streams/${encodeURIComponent(stream.name)}/records`);
    const evidence: Evidence[] = [];
    const pages: FreshnessPage[] = [];
    const read = async (readQuery: Record<string, string>) => {
      const response = await requestCore(adapter.baseUrl, recordsPath, { token: grant.accessToken, query: readQuery });
      evidence.push(response.evidence);
      const body = response.status === 200 ? object(response.json) : undefined;
      const data = Array.isArray(body?.data) ? body.data : undefined;
      if (!(body && data)) {
        return;
      }
      pages.push({ freshness: body.freshness, rowCount: data.length });
      return body;
    };
    // The first session starts at the beginning and ends on its terminal page, which carries the next token (Core 2292).
    let query: Record<string, string> = { changes_since: "beginning", limit: "100" };
    let terminal: Record<string, unknown> | undefined;
    for (let index = 0; index < MAX_FRESHNESS_WALK_PAGES && !terminal; index += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each page's cursor comes from the previous page.
      const page = await read(query);
      if (!page) {
        return inconclusive(
          "A sync page was not a successful Core record list, so its freshness cannot be judged.",
          evidence
        );
      }
      if (page.has_more !== true) {
        terminal = page;
      } else if (typeof page.next_cursor === "string" && page.next_cursor) {
        query = { ...query, cursor: page.next_cursor };
      } else {
        return inconclusive("A sync page reported more records without a usable next_cursor.", evidence);
      }
    }
    const next = terminal?.next_changes_since;
    if (typeof next !== "string" || !next) {
      return inconclusive(
        "The first sync session did not end on a terminal page that names the next sync token.",
        evidence
      );
    }
    const following = await read({ changes_since: next, limit: "100" });
    if (!following) {
      return inconclusive("The next sync session did not return a successful Core record list.", evidence);
    }
    const attached = pages.filter(({ freshness }) => freshness !== undefined);
    if (attached.length === 0) {
      return notApplicable(
        "The sync pages attach no freshness. Core makes freshness optional, so there is no entry to inspect.",
        {
          condition: FRESHNESS_ATTACH_CONDITION,
          evidence: [
            {
              source: `GET ${recordsPath}`,
              observation: "Every 200 client sync page for the granted stream carries no `freshness` member.",
            },
          ],
        },
        evidence
      );
    }
    if (attached.some(({ freshness }) => !matchesFreshnessMembership(freshness, instances))) {
      return fail(
        "A client record page did not list exactly the frozen grant's instance handles without stream.",
        evidence
      );
    }
    const sawPopulated = attached.some(({ rowCount }) => rowCount > 0);
    const sawEmpty = attached.some(({ rowCount }) => rowCount === 0);
    return attached.length === pages.length && sawPopulated && sawEmpty
      ? pass(evidence)
      : inconclusive(
          "Not every page attached freshness, or the reads did not include both a populated and an empty page.",
          evidence
        );
  }
}

function comparePageFreshness({
  instances,
  collectedInstance,
  neverCollectedInstance,
  populated,
  empty,
}: FreshnessPageCoverage): CaseVerdict {
  let observed = 0;
  for (const [label, capture] of [
    ["populated", populated],
    ["empty", empty],
  ] as const) {
    if (!Object.hasOwn(object(capture.response.body) ?? {}, "freshness")) {
      continue;
    }
    const freshness = freshnessMap(capture, instances);
    if (freshness?.get(neverCollectedInstance) !== null) {
      return fail(
        `The ${label} page did not report exactly the granted instances with null for the never-collected instance.`
      );
    }
    const success = freshness.get(collectedInstance);
    if (success !== null && !isConsentTimeValue(success, "date-time")) {
      return fail(`The ${label} page contained an invalid success time for the collected instance.`);
    }
    observed += 1;
  }
  return observed === 2
    ? pass([...readEvidence(populated), ...readEvidence(empty)])
    : inconclusive("Both captured record pages must attach optional freshness.");
}

export const OPERATOR_HTTP_CASES = [
  {
    caseId: OWNER_SORT_CASE,
    clauseId: "8.12-29",
    observation: { kind: "adapter-observed" },
    assertion:
      "After a declaration change, the owner list sorts by the current cursor field and keeps null and absent values last in both directions.",
    async run({ adapter }) {
      const fixture = await arrange("operatorHttpFixture", async () => adapter.operatorHttpFixture?.());
      return fixture
        ? ownerListSort(fixture)
        : notRun(reason.control("operatorHttpFixture", "Requires passive captures from operatorHttpFixture."));
    },
  } satisfies ConformanceCase,
  operatorCase(
    "RS-22",
    "ordinary-date-time-window-selects-exact-record-list-membership",
    "An ordinary client list includes exact instants at the start and inside the grant window and excludes instants before the start and at the end.",
    boundedListMembership
  ),
  operatorCase(
    "RS-16",
    "resource-discovery-matches-independent-identifier-and-issuer",
    "The resource publishes metadata at its exact identifier-specific well-known path and names the configured linked issuer.",
    async ({ resourceId }, { adapter }) => {
      const resource = loopback(resourceId);
      const target = loopback(adapter.baseUrl);
      const expected = adapter.expectedAuthorizationServers;
      if (!(resource && target && resource.origin === target.origin && Array.isArray(expected) && expected.length)) {
        return notRun(
          reason.fixture(
            "independent-loopback-resource",
            "Requires an independent loopback resource identifier and its configured enumerable issuers."
          )
        );
      }
      const observed = await request(resource.origin, knownPath(resource, "oauth-protected-resource"), {
        redirect: "manual",
      });
      const body = object(observed.json);
      const issuers = body?.authorization_servers;
      const evidence = [observed.evidence];
      // 8.5-1 asks only that RFC 9728 metadata is published for the resource; 8.5-9 that its issuer list is the
      // enumerable configured one; 8.5-8 that it names the resource. Each record takes its own entry.
      const published = observed.status === 200 && body !== undefined && body.resource === resourceId;
      const issuersExact =
        Array.isArray(issuers) && issuers.length === expected.length && expected.every((item) => issuers.includes(item));
      const named = typeof body?.resource_name === "string" && body.resource_name.trim() !== "";
      const byRecord = {
        "8.5-1": published
          ? pass(evidence)
          : fail("The identifier-specific well-known path did not publish metadata naming the resource.", evidence),
        "8.5-9": published
          ? issuersExact
            ? pass(evidence)
            : fail("The published authorization_servers did not contain exactly the configured issuer identifiers.", evidence)
          : fail("The identifier-specific well-known path did not publish metadata naming the resource.", evidence),
        "8.5-8": published
          ? named
            ? pass(evidence)
            : warning("The resource metadata omitted a human-readable resource_name.", evidence)
          : fail("The identifier-specific well-known path did not publish metadata naming the resource.", evidence),
      };
      const overall = !(published && issuersExact)
        ? fail("The configured resource-specific endpoint did not publish its exact identifier and issuer inventory.")
        : named
          ? pass(evidence)
          : warning("The resource metadata omitted a human-readable resource_name.", evidence);
      return { ...overall, byRecord };
    }
  ),
  operatorCase(
    "AS-33",
    "advertised-issuer-metadata-identifies-core-detail-types",
    "The configured linked issuer's own metadata identifies that exact issuer and advertises both Core detail types.",
    async (_fixture, { adapter }) => {
      const id = advertisedIssuerOf(adapter);
      const issuer = loopback(id);
      const expected = adapter.expectedAuthorizationServers;
      if (!(issuer && id && expected?.includes(id))) {
        return notRun(
          reason.fixture(
            "independent-loopback-issuer",
            "Requires an externally configured loopback issuer linked to the resource by independent topology facts."
          )
        );
      }
      const observed = await request(issuer.origin, knownPath(issuer, "oauth-authorization-server"), {
        redirect: "manual",
      });
      const body = object(observed.json);
      const types = body?.authorization_details_types_supported;
      return observed.status === 200 &&
        body?.issuer === id &&
        Array.isArray(types) &&
        types.includes(CORE_ACCESS) &&
        types.includes(CORE_RECOVERY)
        ? pass([observed.evidence])
        : fail("The linked AS metadata did not identify the configured issuer and both required Core detail types.");
    }
  ),
  operatorCase(
    "RS-11",
    "authorized-browser-preflight-and-read-permit-version",
    "The opted-in browser origin can send PDPP-Version and read its selected value on an ordinary authorized Core read.",
    async ({ browser }, { adapter, streams, path }) => {
      const target = loopback(adapter.baseUrl);
      const origin = loopback(browser?.origin);
      const [stream] = streams;
      const absent = adapter.applicability?.absentCapabilities?.["browser-cross-origin"]?.source.trim();
      if (!browser && absent && stream) {
        return await noBrowserClients(adapter.baseUrl, path(`/streams/${encodeURIComponent(stream.name)}/records`), absent);
      }
      if (
        !(browser && target && origin && browser.origin === origin.origin && origin.origin !== target.origin && stream)
      ) {
        return notRun(
          reason.fixture(
            "browser-origin-and-stream",
            "Requires an independently opted-in separate loopback browser origin and a seeded Core stream."
          )
        );
      }
      const endpoint = URL.parse(path(`/streams/${encodeURIComponent(stream.name)}/records`), target);
      if (!endpoint || endpoint.origin !== target.origin) {
        return notRun(
          reason.fixture(
            "browser-origin-and-stream",
            "The fixture Core read does not stay at the independently configured resource origin."
          )
        );
      }
      const grant = await adapter.issueGrant({ streams: [{ name: stream.name, fields: stream.fields }] });
      if (!grant) {
        return notRun(reason.control("issueGrant", "No ordinary fixture grant for the authorized browser read."));
      }
      const ordinary = await requestCore(target.origin, endpoint.pathname, {
        token: grant.accessToken,
        redirect: "manual",
      });
      if (ordinary.status !== 200 || !rows(ordinary.json)) {
        return inconclusive("The same-origin control did not serve a Core record list.");
      }
      const preflight = await request(target.origin, endpoint.pathname, {
        method: "OPTIONS",
        redirect: "manual",
        headers: {
          Origin: browser.origin,
          "Access-Control-Request-Method": "GET",
          "Access-Control-Request-Headers": "authorization, pdpp-version",
        },
      });
      const read = await request(target.origin, endpoint.pathname, {
        token: grant.accessToken,
        redirect: "manual",
        headers: { Origin: browser.origin, [PDPP_VERSION_HEADER]: CORE_HTTP_VERSION },
      });
      const allowsOrigin = (headers: Headers) => {
        const allowed = headers.get("Access-Control-Allow-Origin");
        const credentials = headers.get("Access-Control-Allow-Credentials");
        return (
          (allowed === browser.origin || (allowed === "*" && browser.policyAllowsAnyOrigin && !browser.credentialed)) &&
          (browser.credentialed ? credentials === "true" : credentials !== "true")
        );
      };
      const allowsHeader = (headers: Headers, field: string, name: string, allowWildcard: boolean) => {
        const permitted = tokens([headers.get(field) ?? ""]);
        return permitted.includes(name) || (allowWildcard && !browser.credentialed && permitted.includes("*"));
      };
      // Core 2494 asks that permitting PDPP-Version not broaden which origins or credentials the deployment authorizes.
      // For the approved origin and for one origin nobody approved, the same preflight without PDPP-Version in the
      // requested headers is the control: its origin and credential answers must equal those of the version preflight,
      // and an unapproved origin must stay refused unless the deployment's own policy allows any origin.
      const stranger = "https://unapproved-origin.example";
      const preflightFor = (originHeader: string, requested: string) =>
        request(target.origin, endpoint.pathname, {
          method: "OPTIONS",
          redirect: "manual",
          headers: {
            Origin: originHeader,
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": requested,
          },
        });
      const originAnswer = (headers: Headers) =>
        [headers.get("Access-Control-Allow-Origin"), headers.get("Access-Control-Allow-Credentials")].join("|");
      const approvedWithout = await preflightFor(browser.origin, "authorization");
      const strangerWith = await preflightFor(stranger, "authorization, pdpp-version");
      const strangerWithout = await preflightFor(stranger, "authorization");
      const strangerAnswer = strangerWith.headers.get("Access-Control-Allow-Origin");
      const notBroadened =
        originAnswer(approvedWithout.headers) === originAnswer(preflight.headers) &&
        originAnswer(strangerWithout.headers) === originAnswer(strangerWith.headers) &&
        (browser.policyAllowsAnyOrigin || (strangerAnswer !== stranger && strangerAnswer !== "*")) &&
        !(browser.credentialed === false && strangerWith.headers.get("Access-Control-Allow-Credentials") === "true");
      const supported =
        preflight.status >= 200 &&
        preflight.status < 300 &&
        notBroadened &&
        allowsOrigin(preflight.headers) &&
        allowsHeader(preflight.headers, "Access-Control-Allow-Headers", "pdpp-version", true) &&
        allowsHeader(preflight.headers, "Access-Control-Allow-Headers", "authorization", false);
      return supported &&
        read.status === 200 &&
        rows(read.json) &&
        allowsOrigin(read.headers) &&
        read.headers.get(PDPP_VERSION_HEADER) === CORE_HTTP_VERSION &&
        allowsHeader(read.headers, "Access-Control-Expose-Headers", "pdpp-version", true)
        ? pass([preflight.evidence, read.evidence, approvedWithout.evidence, strangerWith.evidence, strangerWithout.evidence])
        : fail(
            "The approved browser origin did not receive the required version request and response header permissions without the version permission changing which origins or credentials were authorized."
          );
    }
  ),
  whenAResponseIsReusable(operatorCase(
    "RS-11",
    "reusable-versioned-representations-vary-by-contract",
    "Two captured reusable HTTP representations selected by distinct supported contracts vary on PDPP-Version.",
    ({ cache }) => {
      if (!cache) {
        return notRun(
          reason.fixture(
            "version-selected-cache-captures",
            "Requires two deployed contract variants of the same cacheable read."
          )
        );
      }
      const { first, other } = cache;
      const scope = first.clientRecordScope;
      if (
        !(
          first.request &&
          other.request &&
          first.request.method &&
          first.request.url &&
          first.request.method === other.request.method &&
          first.request.url === other.request.url &&
          isDeepStrictEqual(first.query, other.query) &&
          scope?.grantId &&
          scope.stream &&
          isDeepStrictEqual(scope, other.clientRecordScope)
        )
      ) {
        return inconclusive("The captured requests did not establish the same method, URL, query and client scope.");
      }
      if (
        !(
          first.requestedVersion &&
          other.requestedVersion &&
          first.requestedVersion !== other.requestedVersion &&
          confirmed(first, first.requestedVersion) &&
          confirmed(other, other.requestedVersion) &&
          reusable(first) &&
          reusable(other)
        ) ||
        isDeepStrictEqual(first.response.body, other.response.body)
      ) {
        return notRun(
          reason.fixture(
            "version-selected-cache-captures",
            "The captures did not establish two distinct, reusable version-selected representations."
          )
        );
      }
      const varies = [first, other].every((view) => {
        const names = tokens(headerLines(view.response, "Vary"));
        return names.includes("*") || names.includes("pdpp-version");
      });
      return varies
        ? pass([...readEvidence(first), ...readEvidence(other)])
        : fail("A reusable representation omitted PDPP-Version from Vary.");
    }
  )),
  operatorCase(
    "RS-11",
    "incompatible-list-format-keeps-its-own-http-version",
    "A separately defined incompatible list format is served under its own identifier while the same 0.1 read returns the seeded Core list.",
    ({ incompatibleList, oneContract }) => {
      if (!incompatibleList && oneContract) {
        // One contract: no incompatible contract is served at all. Under 0.1 the list is the seeded Core list, and the
        // identifier of any other contract gets no representation (Core 2498: an incompatible contract MUST NOT be served as 0.1).
        const { list, rows: seeded, unservedList } = oneContract;
        if (!seeded.length || list.requestedVersion !== CORE_HTTP_VERSION) {
          return notRun(
            reason.fixture(
              "incompatible-list-captures",
              "The controls did not identify the seeded Core list and the explicit 0.1 read."
            )
          );
        }
        const evidence = [...readEvidence(list), ...readEvidence(unservedList)];
        if (!(confirmed(list) && isDeepStrictEqual(coreRecords(rows(list.response.body)), seeded))) {
          return fail(
            `The seeded Core list was not served under 0.1 (status ${list.response.status}, ${rows(list.response.body)?.length ?? "no"} rows).`,
            evidence
          );
        }
        return refusedUnserved(unservedList)
          ? pass(evidence)
          : fail(
              `An identifier the deployment does not serve was not refused without a representation (status ${unservedList.response.status}).`,
              evidence
            );
      }
      if (!incompatibleList) {
        return notRun(
          reason.fixture(
            "incompatible-list-captures",
            "Requires paired reads on the same scope and an independently specified incompatible list format."
          )
        );
      }
      const { core, other, otherVersion, otherBody, coreRows } = incompatibleList;
      if (
        !otherVersion.trim() ||
        otherVersion === CORE_HTTP_VERSION ||
        otherBody === null ||
        otherBody === undefined ||
        rows(otherBody) ||
        !coreRows.length ||
        core.requestedVersion !== CORE_HTTP_VERSION ||
        other.requestedVersion !== otherVersion
      ) {
        return notRun(
          reason.fixture(
            "incompatible-list-captures",
            "The controls did not identify an incompatible second contract and the two requested versions."
          )
        );
      }
      if (confirmed(other, otherVersion) && other.response.body === undefined) {
        return inconclusive("The alternate contract header was confirmed, but no representation was captured.");
      }
      return confirmed(core) &&
        confirmed(other, otherVersion) &&
        isDeepStrictEqual(coreRecords(rows(core.response.body)), coreRows) &&
        !rows(other.response.body)
        ? pass([...readEvidence(core), ...readEvidence(other)])
        : fail(
            "The captures did not confirm the seeded Core list and an incompatible representation under their own versions."
          );
    }
  ),
  operatorCase(
    "RS-11",
    "continuation-is-bound-to-the-selected-contract",
    "A normal cursor works under its selected Core contract and is classified as invalid_cursor at a separately confirmed supported contract.",
    ({ cursor, oneContract }) => {
      if (!cursor && oneContract) {
        return oneContractContinuation(oneContract);
      }
      if (!cursor) {
        return notRun(
          reason.fixture(
            "versioned-continuation-captures",
            "Requires ordinary pagination captures at two independently supported HTTP contracts."
          )
        );
      }
      const { first, original, otherContractControl, otherContractContinuation } = cursor;
      const other = otherContractControl.requestedVersion;
      const marker = recordEnvelope(first)?.next_cursor;
      if (
        !(
          other &&
          other !== CORE_HTTP_VERSION &&
          confirmed(first) &&
          confirmed(original) &&
          confirmed(otherContractControl, other) &&
          typeof marker === "string" &&
          marker &&
          original.requestedVersion === CORE_HTTP_VERSION &&
          otherContractContinuation.requestedVersion === other &&
          original.query?.cursor === marker &&
          otherContractContinuation.query?.cursor === marker &&
          isDeepStrictEqual(original.query, otherContractContinuation.query) &&
          sameReadTarget(original, otherContractContinuation) &&
          sameReadTarget(original, otherContractControl) &&
          sameReadTarget(first, original)
        )
      ) {
        return notRun(
          reason.fixture(
            "versioned-continuation-captures",
            "The captured request did not establish the same working continuation and second supported contract."
          )
        );
      }
      const { response } = otherContractContinuation;
      const verdict =
        response.status === 400 &&
        object(object(response.body)?.error)?.code === "invalid_cursor" &&
        isDeepStrictEqual(headerLines(response, PDPP_VERSION_HEADER), [other]) &&
        !recordEnvelope(otherContractContinuation)
          ? pass([...readEvidence(original), ...readEvidence(otherContractContinuation)])
          : fail(
              "The second selected contract did not reject the cursor with a confirmed 400 invalid_cursor.",
              readEvidence(otherContractContinuation)
            );
      const captured = [original, otherContractContinuation].every((read) => readEvidence(read).length > 0);
      const record =
        verdict.outcome === "pass" && !captured
          ? notRun(
              reason.fixture(
                "versioned-continuation-captures",
                "Captured continuation requests at both selected contracts."
              )
            )
          : verdict;
      return { ...verdict, byRecord: { "8.L2247b": record } };
    }
  ),
  operatorCase(
    "RS-11",
    "implicit-and-explicit-contract-preserve-granted-projection",
    "Default and explicit 0.1 responses carry one selected header and the same independently approved records.",
    ({ projection }) => {
      if (
        !(
          projection?.rows.length &&
          projection.implicit.requestedVersion === undefined &&
          projection.explicit.requestedVersion === CORE_HTTP_VERSION
        )
      ) {
        return notRun(
          reason.fixture(
            "approved-row-transport-captures",
            "Requires independent approved record rows and pinned and unpinned reads under the same grant."
          )
        );
      }
      const both = [projection.implicit, projection.explicit];
      if (both.some(({ response }) => response.trailers === undefined)) {
        return notRun(
          reason.fixture("approved-row-transport-captures", "The capture did not observe the response trailer section.")
        );
      }
      return both.every(
        (capture) => confirmed(capture) && isDeepStrictEqual(coreRecords(recordEnvelope(capture)?.data), projection.rows)
      )
        ? pass([...readEvidence(projection.implicit), ...readEvidence(projection.explicit)])
        : fail("The selected header or effective authorized projection differed on the default or explicit read.");
    }
  ),
  operatorCase(
    "AS-3",
    "extension-enabled-grants-keep-owner-approved-core-terms",
    "Ordinary grants frozen while an optional extension is enabled authorize exactly the terms the owner approved, including processing permissions.",
    ({ extensionIssuance }) => {
      if (
        !(extensionIssuance?.grants.length && extensionIssuance.extension.trim()) ||
        [CORE_ACCESS, CORE_RECOVERY].includes(extensionIssuance.extension.trim())
      ) {
        return notRun(
          reason.fixture(
            "approved-extension-grant-captures",
            "Requires an enabled optional extension outside Core and ordinary frozen grants with independently retained approved terms."
          )
        );
      }
      // A malformed grant is not skipped here: a grant that departs from the approved terms is the finding.
      const problem = extensionIssuance.grants.map(({ approved }) => approvedTermsProblem(approved)).find(Boolean);
      if (problem) {
        return notRun(
          reason.fixture(
            "approved-extension-grant-captures",
            `The retained control terms cannot serve as an independent record of what was approved: ${problem}`
          )
        );
      }
      const differences = extensionIssuance.grants.flatMap(({ approved, issuedGrant }, index) =>
        grantTermDifferences(issuedGrant, approved).map((difference) => `grant ${index + 1}: ${difference}`)
      );
      return differences.length === 0
        ? pass()
        : fail(
            `With extension ${extensionIssuance.extension} enabled, a frozen grant differs from the terms the owner approved. Core Section 12: an extension MUST NOT change the meaning of Core-granted access. ${differences.slice(0, 4).join("; ")}.`
          );
    }
  ),
  operatorCase(
    "RS-11",
    "optional-response-member-preserves-known-core-list-meaning",
    "A harmless optional response member leaves the confirmed Core list unchanged when a client ignores that member.",
    ({ extension }) => {
      if (
        !extension?.member ||
        ["object", "data", "has_more", "next_cursor", "next_changes_since", "meta", "freshness"].includes(
          extension.member
        )
      ) {
        return notRun(
          reason.fixture(
            "extension-and-ordinary-list-captures",
            "Requires an explicitly arranged extension outside the known Core record-list members."
          )
        );
      }
      const { approvedRows, control, extended, member } = extension;
      const original = recordEnvelope(control);
      const added = recordEnvelope(extended);
      if (
        !(
          confirmed(control) &&
          original &&
          approvedRows.length &&
          isDeepStrictEqual(original.data, approvedRows) &&
          !Object.hasOwn(original, member)
        )
      ) {
        return notRun(
          reason.fixture(
            "extension-and-ordinary-list-captures",
            "The unextended control did not confirm a comparable versioned list."
          )
        );
      }
      if (!(added && Object.hasOwn(added, member))) {
        return notRun(
          reason.fixture(
            "extension-and-ordinary-list-captures",
            "No actual list carrying the optional fixture member was captured."
          )
        );
      }
      const carriesCursor = (page: Record<string, unknown>) =>
        page.next_cursor !== null && page.next_cursor !== undefined;
      return confirmed(extended) &&
        original.object === added.object &&
        isDeepStrictEqual(original.data, added.data) &&
        original.has_more === added.has_more &&
        carriesCursor(original) === carriesCursor(added)
        ? pass([...readEvidence(control), ...readEvidence(extended)])
        : fail("The added member changed the Core record list that a client sees when it ignores the extension.");
    }
  ),
  operatorCase(
    "RS-3",
    "ordinary-uncached-read-uses-only-authenticated-introspection",
    "The ordinary separated read records one authenticated introspection exchange and no other AS lookup.",
    ({ separatedRead }, { adapter }) => {
      const gate = topologyGate(adapter, "separated-deployment");
      if (gate) {
        return gate;
      }
      if (!separatedRead?.calls.length) {
        return notRun(reason.fixture("separated-boundary-trace", "Requires a complete per-request AS boundary trace."));
      }
      const { calls, read } = separatedRead;
      const active = object(read.introspection.body);
      if (
        !(
          read.result.status === 200 &&
          rows(read.result.body)?.length &&
          read.introspection.status === 200 &&
          active?.active === true &&
          active.pdpp_token_kind === "client"
        )
      ) {
        return notRun(
          reason.fixture(
            "separated-boundary-trace",
            "The captured operation did not establish a successful client read from a positive introspection."
          )
        );
      }
      const [call] = calls;
      return calls.length === 1 &&
        call?.operation === "introspection" &&
        call.authenticatedAsResourceServer &&
        call.status === read.introspection.status
        ? pass([...capturedExchanges(read.result, read.introspection)])
        : fail("A separated record read made more than one AS lookup or omitted authenticated introspection.");
    }
  ),
  collectionFreshnessCase(
    "freshness-capability-is-discoverable",
    "Protected resource metadata declares the granularity for freshness exercised by the collection fixture.",
    ({ before, afterExcluded, afterIncluded, protectedMetadata }) => {
      if (![before, afterExcluded, afterIncluded].some(attachedFreshness)) {
        return inconclusive("Requires a confirmed Core client record list that attaches freshness.");
      }
      const metadata = object(protectedMetadata.body);
      return protectedMetadata.status === 200 &&
        metadata &&
        Object.hasOwn(metadata, "pdpp_freshness_granularity_seconds")
        ? pass(capturedExchanges(protectedMetadata))
        : fail("Protected resource metadata did not declare a granularity for the captured client freshness.");
    }
  ),
  collectionFreshnessCase(
    "freshness-collection-captures-omit-failure-time",
    "Ordinary client record lists captured around collections omit last_failure_at.",
    ({ before, afterExcluded, afterIncluded }) => {
      let incomplete = false;
      let observed = false;
      const attached = (
        [
          ["before collection", before],
          ["after excluded collection", afterExcluded],
          ["after included collection", afterIncluded],
        ] as const
      ).filter(([, capture]) => attachedFreshness(capture));
      for (const capture of [before, afterExcluded, afterIncluded]) {
        const page = attachedFreshness(capture);
        if (!page) {
          continue;
        }
        if (
          !capture.clientRecordScope?.grantId ||
          !capture.clientRecordScope.stream ||
          !Array.isArray(page.freshness)
        ) {
          incomplete = true;
          continue;
        }
        for (const raw of page.freshness) {
          const entry = object(raw);
          if (!entry) {
            incomplete = true;
          } else if (Object.hasOwn(entry, "last_failure_at")) {
            return fail("A captured client record list disclosed last_failure_at.");
          } else {
            observed = true;
          }
        }
      }
      return observed && !incomplete
        ? pass(attached.flatMap(([, capture]) => readEvidence(capture)))
        : inconclusive("Requires readable freshness entries bound to a client grant to check for last_failure_at.");
    }
  ),
  collectionFreshnessCase(
    "freshness-collection-membership-matches-frozen-grant",
    "Comparable collection captures that attach freshness list each independently granted instance once and omit stream.",
    (freshness) => {
      const instances = collectionInventory(freshness);
      if (!instances) {
        return notRun(
          reason.fixture(
            "grant-instance-inventory",
            "Requires an independent instance inventory for the captured collection's client grant."
          )
        );
      }
      const { before, afterExcluded, afterIncluded } = freshness;
      const pages = (
        [
          ["before collection", before],
          ["after excluded collection", afterExcluded],
          ["after included collection", afterIncluded],
        ] as const
      ).flatMap(([label, capture]) => {
        const page = comparableCollectionPage(before, capture);
        return page ? [{ label, capture, page }] : [];
      });
      if (!pages.length) {
        return inconclusive("Requires a comparable Core client record list that attaches freshness.");
      }
      return pages.every(({ page }) => matchesFreshnessMembership(page.freshness, instances))
        ? pass(pages.flatMap(({ capture }) => readEvidence(capture)))
        : fail("A collection capture did not list exactly the frozen grant's instance handles without stream.");
    }
  ),
  collectionFreshnessCase(
    "freshness-stays-in-grant-scope-and-follows-committed-progress",
    "Freshness stays unchanged after an out-of-scope collection and on instances untouched by the in-scope collection.",
    (freshness) => {
      const { before, afterExcluded, afterIncluded, updatedInstance } = freshness;
      const instances = collectionInventory(freshness);
      if (!(instances && instances.length > 1 && instances.includes(updatedInstance))) {
        return notRun(
          reason.fixture(
            "collection-freshness-captures",
            "Requires independently granted instances for the fixture collections."
          )
        );
      }
      const initial = freshnessSuccessTimes(attachedFreshness(before)?.freshness, instances);
      if (!initial) {
        return notRun(
          reason.fixture(
            "collection-freshness-captures",
            "Requires initial success values for the independently authorized instances."
          )
        );
      }
      const unchanged = [
        { capture: afterExcluded, handles: instances },
        { capture: afterIncluded, handles: instances.filter((instance) => instance !== updatedInstance) },
      ];
      const comparisons = unchanged.flatMap(({ capture, handles }) => {
        const after = freshnessSuccessTimes(comparableCollectionPage(before, capture)?.freshness, instances);
        if (!after) {
          return [Number.NaN];
        }
        return handles.map((instance) =>
          compareSuccessTimes(initial.get(instance) ?? null, after.get(instance) ?? null)
        );
      });
      if (comparisons.some((order) => order < 0 || order > 0)) {
        return fail("Freshness changed for data outside the scope of the fixture collection.");
      }
      return comparisons.every((order) => order === 0)
        ? pass([...readEvidence(before), ...readEvidence(afterExcluded), ...readEvidence(afterIncluded)])
        : notRun(
            reason.fixture(
              "collection-freshness-captures",
              "Requires comparable success values for the independently authorized instances."
            )
          );
    }
  ),
  collectionProgressCase(
    "freshness-advances-after-committed-collection",
    "An independently observed committed collection advances last_success_at for the updated instance.",
    ({ order, before, boundary, granularity }) => {
      const initialSecond = wholeUnixSecond(before);
      if (before !== null && (initialSecond === undefined || initialSecond % granularity !== 0)) {
        return notRun(
          reason.fixture(
            "collection-freshness-captures",
            "The initial success time does not establish a valid collection interval for measuring progress."
          )
        );
      }
      if (initialSecond === boundary) {
        return notRun(
          reason.fixture(
            "collection-freshness-captures",
            "The fixture did not distinguish the original value from the later collection interval."
          )
        );
      }
      return order < 0 ? pass() : fail("Last success did not advance after the committed authorized collection.");
    }
  ),
  collectionProgressCase(
    "freshness-truncates-known-collection-completion",
    "Last success equals the declared interval boundary of the independently timed collection.",
    ({ order, after, boundary, granularity }) => {
      const second = wholeUnixSecond(after);
      if (after !== null && (second === undefined || second % granularity !== 0)) {
        return fail("Client last_success_at does not align with the declared granularity.");
      }
      if (after === null || order === 0) {
        return inconclusive(
          "The captured success did not advance to a value that can be compared with the new collection."
        );
      }
      return second === boundary
        ? pass()
        : fail("Client last_success_at disagreed with the truncated completion time of the committed collection.");
    }
  ),
  whenFreshnessAttached(RS_25_ATTACH, freshnessPageCase(
    "freshness-covers-instances-absent-from-record-pages",
    "Populated and empty client record pages that attach freshness include every granted instance, with null for a never-collected instance.",
    comparePageFreshness
  )),
  liveFreshnessPageMembershipCase,
  whenFreshnessAttached(RS_25_ATTACH, operatorCase(
    "RS-25",
    "freshness-snapshot-survives-collection-between-sync-pages",
    "A continuation repeats the first page's freshness snapshot while a new synchronization observes committed progress.",
    ({ freshnessSnapshot }) => {
      if (!freshnessSnapshot) {
        return notRun(
          reason.fixture(
            "intervening-freshness-captures",
            "Requires a paged sync and a new same-scope session after independent fixture collection."
          )
        );
      }
      const { first, continuation, newSession } = freshnessSnapshot;
      const old = recordEnvelope(first);
      const next = recordEnvelope(continuation);
      const cursor = old?.next_cursor;
      const instances = Array.isArray(old?.freshness)
        ? old.freshness.map((item) => object(item)?.instance_id).filter((id) => typeof id === "string")
        : [];
      const previous = freshnessMap(first, instances);
      const current = freshnessMap(newSession, instances);
      if (
        !(
          [first, continuation, newSession].every((capture) => confirmed(capture)) &&
          old?.has_more === true &&
          typeof cursor === "string" &&
          cursor &&
          continuation.query?.cursor === cursor &&
          first.query?.changes_since === "beginning" &&
          isDeepStrictEqual(first.query, newSession.query) &&
          sameRecordPath([first, continuation, newSession]) &&
          previous &&
          current &&
          !isDeepStrictEqual(previous, current)
        )
      ) {
        return notRun(
          reason.fixture(
            "intervening-freshness-captures",
            "The initial and fresh sync captures did not demonstrate the same scope and an observable intervening freshness change."
          )
        );
      }
      const evidence = [...readEvidence(first), ...readEvidence(continuation), ...readEvidence(newSession)];
      const verdict =
        next && isDeepStrictEqual(old.freshness, next.freshness)
          ? pass(evidence)
          : fail("The same sync continuation changed or omitted the first page's freshness snapshot.", evidence);
      const record =
        verdict.outcome === "pass" && evidence.length !== 3
          ? notRun(
              reason.fixture(
                "intervening-freshness-captures",
                "Recorded requests for the opening page, its continuation, and the new session."
              )
            )
          : verdict;
      return { ...verdict, byRecord: { "RS-25d": record } };
    }
  ), "RS-25d"),
  operatorCase(
    "RS-11",
    "recognized-retained-grant-schema-survives-current-declaration-change",
    "A recognized retained grant keeps its independent schema and declaration versions and still enforces the original projection under HTTP 0.1.",
    ({ retainedGrant }) => {
      if (!(retainedGrant?.rows.length && !grantSchemaViolations(retainedGrant.issuedGrant).length)) {
        return notRun(
          reason.fixture(
            "retained-grant-and-declaration-captures",
            "Requires a complete initially issued grant and independently seeded visible rows."
          )
        );
      }
      const { issuedGrant, resolvedGrant, read, currentDeclarationRevision } = retainedGrant;
      const original = object(issuedGrant);
      if (!original || object(original.source_declaration)?.version === currentDeclarationRevision) {
        return notRun(
          reason.fixture(
            "retained-grant-and-declaration-captures",
            "An independently observed change of declaration revision is required."
          )
        );
      }
      const resolved = object(resolvedGrant);
      if (
        !(
          resolved &&
          !grantSchemaViolations(resolved).length &&
          isDeepStrictEqual(normalizeGrant(original), normalizeGrant(resolved))
        )
      ) {
        return notRun(
          reason.fixture(
            "retained-grant-and-declaration-captures",
            "The RS did not receive the same complete recognized grant in the later capture."
          )
        );
      }
      const evidence = [...readEvidence(read)];
      if (isNonDecision(read.response.status) || read.response.status >= 500) {
        return inconclusive("The captured retained-grant read did not return a protocol decision.", evidence);
      }
      const projection = adjudicateRetainedProjection(retainedGrant.rows, recordEnvelope(read)?.data);
      if (projection === "fixture-incomplete") {
        return notRun(reason.fixture(
          "retained-grant-and-declaration-captures",
          "Each independently seeded row needs its id, instance_id and complete granted data."
        ));
      }
      return original.version === REQUIRED_GRANT_VERSION && confirmed(read) && projection === "matched"
        ? pass(evidence)
        : fail("The HTTP contract or new declaration version changed enforcement of the recognized retained grant.", evidence);
    }
  ),
] as const;
