// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sub-area 1: endpoints, grant enforcement, request shape, errors, API versioning and metadata.

import { isDeepStrictEqual } from "node:util";
import { isStop, needed } from "../harness/case-stop.ts";
import type { ResourceGrant, ResourcesFamily } from "../harness/families/resources.ts";
import {
  FIELD_ORDER_PROBE_LIMIT,
  RESOURCE_PROBE_HEADER,
  UNHELD_RECORD_PROBE_ID,
  UNISSUED_TOKEN_PROBE,
} from "../harness/families/resources.ts";
import type { PdppResponse } from "../harness/http.ts";
import { isNonDecision, resolveResponseLink } from "../harness/http.ts";
import { captureBodyShape } from "../harness/http-evidence-shape.ts";
import { canonicalJson } from "../harness/lifecycle-wire-trace.ts";
import { compareCodePoints } from "../harness/record-order.ts";
import type { FamilyCase } from "../harness/runner.ts";
import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import {
  dataOf,
  decodedListReply,
  decodedRecordReply,
  decodedStreamListReply,
  defineCase,
  errorOf,
  grantOf,
  idsOf,
  instanceQuery,
  joinOutcomes,
  matchesResourceError,
  matchesResourceErrorTable,
  Observation,
  object,
  observeBlobDelivery,
  resourceDecision,
  rows,
  servedHandle,
} from "./resource-family-kit.ts";

const TRAILING_SLASH = /\/$/u;
const CONTROL_CHARACTER = /\p{Cc}/u;
const BEARER_WORD = /\bBearer\b/iu;
const INACTIVE_BEARER = /(?:^|,\s*)Bearer\s+[^\r\n]*?\berror=(?:"invalid_token"|invalid_token)(?=\s|,|$)/iu;
async function observeBlobFetch(
  family: ResourcesFamily,
  seen: Observation,
  list: PdppResponse,
  { instanceId, served }: { readonly instanceId: string; readonly served: string },
  recordId: string,
  token: string
): Promise<void> {
  // The client's rows and fetch_url name the grant's handle; the fixture names the owner's instance (Core 2183).
  const record = dataOf(list).find((row) => row.instance_id === served && row.id === recordId);
  if (list.status !== 200 || !record) {
    seen.unresolved("The fixture blob record in a successful list");
    return;
  }
  const { fetch_url: fetchUrl } = object(object(record.data).blob_ref);
  const url = typeof fetchUrl === "string" ? resolveResponseLink(list, fetchUrl) : undefined;
  const selector = url ? URL.parse(url)?.searchParams.get("instance_id") : undefined;
  if (!url || selector !== served) {
    seen.expect(false, "", "The fixture blob record did not include a fetch_url with its instance_id.", [list]);
    return;
  }
  const known = family.fixture.blobs.find(
    (blob) => blob.recordId === recordId && blob.instanceId === instanceId
  )?.bytes;
  observeBlobDelivery(seen, await seen.raw(family, url, { token }), known);
}

// Real time an RS may keep serving a cached active answer after the grant became inactive (Core 4.7 caching is bounded by exp).
const INACTIVE_WAIT_SECONDS = 65;
const INACTIVE_POLL_SECONDS = 5;
const keys = (value: unknown) => Object.keys(object(value));
function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const expected = [...b].sort(compareCodePoints);
  return a.length === b.length && [...a].sort(compareCodePoints).every((value, index) => value === expected[index]);
}

function fieldOrder(record: "4.7-14a" | "4.7-14b" | "4.7-14c", slug: string): FamilyCase<"resources"> {
  return defineCase(slug, [record], async (family) => {
    const introspection =
      record === "4.7-14b"
        ? needed(
            family.introspection,
            reason.control(
              "resources.introspection",
              "A cooperating AS control for an inactive answer to the same grant"
            )
          )
        : undefined;
    const { instances, streams } = family.fixture.cast;
    const { token } = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const reader = new Observation("Explicit fields decision order");
    const read = (stream: string, fields: string, view?: string) =>
      reader.get(family, `/streams/${encodeURIComponent(stream)}/records`, {
        token,
        query: { fields, ...(view === undefined ? {} : { view }), limit: FIELD_ORDER_PROBE_LIMIT },
      });
    const baseline = await read(streams.primary, "body");
    if (introspection) {
      // The grant is made inactive the ordinary way (the control revokes the bearer; the target's own answer decides). No
      // clock is moved: an RS that caches an active answer is read again after real time, until it answers differently
      // from the live control or the bound runs out.
      await introspection.answer(token, "inactive");
    }
    // 4.7-14a needs a request Core itself makes malformed. Core 2223 makes `fields` and `view` mutually exclusive, and
    // Core 2414 answers mutually exclusive parameters with 400 invalid_request. (Core gives a dotted field name no
    // syntax rule: read as a top-level name it is outside the grant, so it cannot decide syntax before the stream.)
    let deciding =
      record === "4.7-14a"
        ? await read(streams.related, "body", "summary")
        : await read(record === "4.7-14b" ? streams.primary : streams.related, "body");
    if (record === "4.7-14b") {
      const stale = () => deciding.status === 403 && errorOf(deciding).code === "field_not_granted";
      for (let waited = 0; stale() && waited < INACTIVE_WAIT_SECONDS; waited += INACTIVE_POLL_SECONDS) {
        await new Promise((resolve) => setTimeout(resolve, INACTIVE_POLL_SECONDS * 1000));
        deciding = await read(streams.primary, "body");
      }
    }
    const error = errorOf(deciding);
    const evidence = [
      {
        source: "Ordinary resource replies",
        observation:
          `Control HTTP ${baseline.status}; shape ${captureBodyShape(baseline.json, true)}. ` +
          `Deciding HTTP ${deciding.status}; shape ${captureBodyShape(deciding.json, true)}.`,
      },
    ] as const;
    const expectedCodes = {
      "4.7-14a": [400, "invalid_request", ["fields", "view", undefined]],
      "4.7-14b": [401, "authentication_error", undefined],
      "4.7-14c": [403, "grant_stream_not_allowed", undefined],
    } as const;
    const [status, expectedCode, params] = expectedCodes[record];
    const expected =
      deciding.status === status &&
      error.code === expectedCode &&
      (params === undefined || (params as readonly unknown[]).includes(error.param));
    if (!(expected || isNonDecision(deciding.status)) && (deciding.status === 200 || typeof error.code === "string")) {
      return {
        outcome: "fail",
        detail: "The explicit fields request reached the wrong validation or authorization decision.",
        evidence,
      };
    }
    if (!expected || baseline.status !== 403 || errorOf(baseline).code !== "field_not_granted") {
      return {
        outcome: "not-run",
        reason: reason.fixture(
          "deciding-refusal-live-granted-stream",
          "The deciding refusal and a live granted-stream control that reaches field comparison."
        ),
      };
    }
    return { outcome: "pass", evidence };
  });
}

const syntaxFirst = fieldOrder("4.7-14a", "explicit-fields-syntax-before-stream");
const grantBeforeFields = fieldOrder("4.7-14b", "active-grant-before-field-comparison");
const streamBeforeFields = fieldOrder("4.7-14c", "stream-before-field-comparison");

export function isSettledClientDeleteRefusal(status: number): boolean {
  return status >= 400 && status < 500 && !isNonDecision(status);
}

const endpoints = defineCase("query-endpoints-and-owner-delete", ["RS-1"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Core query endpoints and owner delete", true);
  const grant = await grantOf(family, [
    { name: names.primary, fields: ["id", "title", "blob_ref"], instanceIds: [instances.first] },
    { name: names.related, fields: ["id", "name"], instanceIds: [instances.first] },
  ]);
  const { token } = grant;
  const authorization = { token };
  // The client reads the instance by its grant's handle; the owner deletes by the owner's handle (Core 2183).
  const handle = servedHandle(grant, instances.first);
  const streams = await seen.get(family, "/streams", authorization);
  seen.expectResponse(
    streams,
    streams.status === 200 &&
      rows(object(streams.json).data)
        .map((row) => object(row).name)
        .sort()
        .join() === [names.related, names.primary].sort((a, b) => a.localeCompare(b)).join(),
    "List streams returned the two granted streams.",
    `List streams returned ${streams.status} without exactly the granted streams.`,
    "A protocol decision for the streams resource-server reply"
  );
  const metadata = await seen.get(family, `/streams/${names.primary}`, authorization);
  seen.expectResponse(
    metadata,
    metadata.status === 200 && object(metadata.json).name === names.primary,
    "Get stream metadata described the granted stream.",
    `Get stream metadata returned ${metadata.status}.`,
    "A protocol decision for the metadata resource-server reply"
  );
  const list = await seen.get(family, `/streams/${names.primary}/records`, {
    ...authorization,
    query: { limit: "100" },
  });
  seen.expectResponse(
    list,
    list.status === 200 && idsOf(list).includes(`${handle}/${records.blobbed}`),
    "List records returned granted records.",
    list.status === 200
      ? `List records returned 200 without the granted record ${records.blobbed} under the grant's instance handle.`
      : `List records returned ${list.status}.`,
    "A protocol decision for the list resource-server reply"
  );
  const single = await seen.get(family, `/streams/${names.primary}/records/${records.shared}`, {
    ...authorization,
    query: instanceQuery(family, handle),
  });
  seen.expectResponse(
    single,
    single.status === 200 && object(single.json).id === records.shared,
    "Get a record returned it.",
    `Get a single record returned ${single.status}.`,
    "A protocol decision for the single resource-server reply"
  );
  await observeBlobFetch(family, seen, list, { instanceId: instances.first, served: handle }, records.blobbed, token);
  if (seen.failed) {
    return seen.outcome();
  }
  const deletePath = `/streams/${names.primary}/records/${records.deletable}`;
  const selector = instanceQuery(family, handle);
  const ownerSelector = instanceQuery(family, instances.first);
  const clientDelete = await seen.get(family, deletePath, {
    ...authorization,
    method: "DELETE",
    query: selector,
  });
  seen.expectResponse(
    clientDelete,
    isSettledClientDeleteRefusal(clientDelete.status),
    "The client DELETE returned a refusal status.",
    `The client DELETE returned HTTP ${clientDelete.status} without a deciding refusal.`,
    "A resource response to the client-token DELETE"
  );
  const { ownerToken } = family;
  if (!ownerToken) {
    return seen.unobservable(reason.control("resources.ownerToken", "Owner token for the store"));
  }
  const before = await seen.get(family, deletePath, { token, query: selector });
  seen.expectResponse(
    before,
    decodedRecordReply(before, records.deletable),
    "The fixture record was still readable by the granted client after the client DELETE.",
    "The granted client could not read the fixture record after the client DELETE.",
    "A granted read between the client and owner DELETE probes"
  );
  const deleted = await seen.get(family, deletePath, { token: ownerToken, method: "DELETE", query: ownerSelector });
  // Core defines DELETE success as a 204 with no response body; the following read checks the effect.
  seen.expectResponse(
    deleted,
    deleted.status === 204 && deleted.body.length === 0,
    "The owner's DELETE returned 204.",
    `The owner's DELETE returned ${deleted.status}, not 204.`,
    "A completed owner DELETE"
  );
  const after = await seen.get(family, deletePath, { token, query: selector });
  seen.expectResponse(
    after,
    matchesResourceError(after, "not_found"),
    "The deleted record is gone for the granted client.",
    `The read after owner deletion returned HTTP ${after.status} without the required 404 not_found error.`,
    "A resource response to the read after owner deletion"
  );
  return seen.outcome();
});

const ENFORCEMENT_RECORDS = ["RS-2a", "8.L1959b", "8.L1962a"] as const;
const ENFORCEMENT_CASE = "RS-2a/grant-constraints-bound-every-read";

/**
 * RS-2a's instance leg: a grant for the other instance lists only that instance's records. It needs a second stored
 * instance; without one the leg is unobserved and the legs read before it still stand.
 */
async function observeInstanceLeg(family: ResourcesFamily): Promise<AssertionOutcome> {
  const { instances, records, streams: names } = family.fixture.cast;
  const leg = new Observation("Grant enforcement: an instance-restricted grant", true);
  try {
    const other = await grantOf(family, [
      { name: names.primary, fields: ["id", "title", "body"], instanceIds: [instances.second] },
    ]);
    const instanceList = await leg.get(family, `/streams/${names.primary}/records`, {
      token: other.token,
      query: { limit: "100" },
    });
    leg.expectResponse(
      instanceList,
      instanceList.status === 200 &&
        sameSet(idsOf(instanceList), [
          `${servedHandle(other, instances.second)}/${records.shared}`,
          `${servedHandle(other, instances.second)}/${records.secondOnly}`,
        ]),
      "Only records of the granted instance were returned.",
      "The instance-restricted grant did not yield the expected fixture records.",
      "A protocol decision for the instanceList resource-server reply"
    );
    return leg.sampledOutcome(
      `${ENFORCEMENT_CASE}@RS-2a-instance`,
      "A grant for the other instance lists only that instance's records"
    );
  } catch (error) {
    if (!isStop(error)) {
      throw error;
    }
    leg.unresolved(`the instance-restricted read (${error.message})`);
    return leg.outcome();
  }
}

const enforcement = {
  ...defineCase("grant-constraints-bound-every-read", ENFORCEMENT_RECORDS, async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    // Each record is decided by the legs that bear on it: Core 1959 by the outside-stream refusal, Core 1962 by the
    // filtered reads, and RS-2a by all of them with the instance restriction.
    const outsideStream = new Observation("Grant enforcement: a stream outside the grant", true);
    const filtered = new Observation("Grant enforcement: the grant's resources filter", true);
    const narrow = await grantOf(family, [
      {
        name: names.primary,
        fields: ["id", "title"],
        instanceIds: [instances.first],
        resources: [records.shared, records.blobbed],
      },
    ]);
    const authorization = { token: narrow.token };
    const outside = await outsideStream.get(family, `/streams/${names.unrelated}/records`, authorization);
    outsideStream.expectResponse(
      outside,
      outside.status === 403 && errorOf(outside).code === "grant_stream_not_allowed",
      "A stream outside the grant was refused as grant_stream_not_allowed.",
      `A stream outside the grant returned ${outside.status}, not 403 grant_stream_not_allowed.`,
      "A protocol decision for the outside resource-server reply"
    );
    const list = await filtered.get(family, `/streams/${names.primary}/records`, {
      ...authorization,
      query: { limit: "100" },
    });
    filtered.expectResponse(
      list,
      list.status === 200 &&
        sameSet(idsOf(list), [
          `${servedHandle(narrow, instances.first)}/${records.shared}`,
          `${servedHandle(narrow, instances.first)}/${records.blobbed}`,
        ]),
      "Only the granted resources were returned.",
      "The resources filter did not limit the list to its fixture records.",
      "A protocol decision for the list resource-server reply"
    );
    const hidden = await filtered.get(family, `/streams/${names.primary}/records/${records.deletable}`, {
      ...authorization,
      query: instanceQuery(family, servedHandle(narrow, instances.first)),
    });
    filtered.expectResponse(
      hidden,
      matchesResourceError(hidden, "not_found"),
      "A record outside the resources filter read as not found.",
      `A record outside the resources filter returned HTTP ${hidden.status} without a structured not_found error.`,
      "A deciding reply for the grant-excluded record"
    );

    const instanceOutcome = await observeInstanceLeg(family);
    const streamOutcome = outsideStream.sampledOutcome(
      `${ENFORCEMENT_CASE}@8.L1959b`,
      "A record listing for a stream outside the grant"
    );
    const filterOutcome = filtered.sampledOutcome(
      `${ENFORCEMENT_CASE}@8.L1962a`,
      "The frozen resource subset in list and detail reads"
    );
    return {
      byRecord: {
        "8.L1959b": streamOutcome,
        "8.L1962a": filterOutcome,
        // The legs above and the paired grants of RS-2b read stream membership, the instance handle, the fields
        // allowlist and the resources filter. The frozen time_constraint, required_fields and sort_field bind every
        // client request, which only the implementer can state across all routes: the pass stays an observed pass.
        "RS-2a": withStatementPart(
          joinOutcomes([streamOutcome, filterOutcome, instanceOutcome]),
          "That the frozen time_constraint, required_fields and sort_field also bind every client request on every route. The case read stream membership, the instance handle, the fields allowlist and the resources filter."
        ),
      },
    };
  }),
  verdict: "per-record",
} as const;

function issuedStream(grant: ResourceGrant, name: string) {
  const issued = object(grant.issuedGrant);
  return issued.grant_id === grant.grantId
    ? rows(issued.streams)
        .map(object)
        .find((stream) => stream.name === name)
    : undefined;
}

function issuedFields(stream: ReturnType<typeof issuedStream>, requested: readonly string[]): readonly string[] {
  const fields = stream?.fields;
  return Array.isArray(fields) && fields.every((field) => typeof field === "string") ? fields : requested;
}

const oneGrant = defineCase("each-disclosure-under-one-grant", ["RS-2b", "RS-2a"], async (family) => {
  const { instances, records, streams: names } = family.fixture.cast;
  const seen = new Observation("Two grants for one client over one stream", true);
  const titles = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const bodies = await grantOf(family, [
    { name: names.primary, fields: ["id", "body"], instanceIds: [instances.second] },
  ]);
  const titleFields = issuedFields(issuedStream(titles, names.primary), ["id", "title"]);
  const bodyFields = issuedFields(issuedStream(bodies, names.primary), ["id", "body"]);
  const first = await seen.get(family, `/streams/${names.primary}/records`, {
    token: titles.token,
    query: { limit: "100" },
  });
  const second = await seen.get(family, `/streams/${names.primary}/records`, {
    token: bodies.token,
    query: { limit: "100" },
  });
  seen.expectResponse(
    first,
    first.status === 200 &&
      idsOf(first).includes(`${servedHandle(titles, instances.first)}/${records.shared}`) &&
      dataOf(first).every(
        (row) =>
          row.instance_id === servedHandle(titles, instances.first) &&
          keys(row.data).every((key) => titleFields.includes(key))
      ),
    "The first grant disclosed only its own instance and allowed fields.",
    "The first grant disclosed a row or field outside its grant, or omitted the fixture record.",
    "A protocol decision for the first resource-server reply"
  );
  seen.expectResponse(
    second,
    second.status === 200 &&
      idsOf(second).includes(`${servedHandle(bodies, instances.second)}/${records.shared}`) &&
      dataOf(second).every(
        (row) =>
          row.instance_id === servedHandle(bodies, instances.second) &&
          keys(row.data).every((key) => bodyFields.includes(key))
      ),
    "The second grant disclosed only its own instance and allowed fields.",
    "The second grant disclosed a row or field outside its grant, or omitted the fixture record.",
    "A protocol decision for the second resource-server reply"
  );
  return seen.sampledOutcome(
    "RS-2b/each-disclosure-under-one-grant",
    "Two client grants for the same stream, each with a different instance and different fields"
  );
});

const predicate = defineCase(
  "client-request-predicates-rejected",
  ["RS-5b", "8.L1967a", "8.L2234a", "8.L2234b", "8.L2221a"],
  async (family) => {
    const { instances, records, streams: names } = family.fixture.cast;
    const fields = ["id", "title", "created_at"];
    const path = `/streams/${encodeURIComponent(names.primary)}/records`;
    const seen = new Observation("Client predicate refusal with a matched unfiltered read", true);
    const scope = new Observation("Frozen grant projection on the matched unfiltered client read", true);
    const grant = await grantOf(family, [{ name: names.primary, fields, instanceIds: [instances.first] }]);
    const { token } = grant;
    const control = await scope.get(family, path, { token, query: { limit: "100" } });
    const handle = servedHandle(grant, instances.first);
    const explicitFields = issuedFields(issuedStream(grant, names.primary), fields);
    const decodedControl = decodedListReply(control);
    const matched =
      decodedControl && dataOf(control).some(({ id, instance_id }) => id === records.shared && instance_id === handle);
    if (matched) {
      seen.adopt(scope, control);
      seen.expect(true, "The same grant read the known fixture record without the predicates.", "", [control]);
    } else {
      seen.unresolved("A readable matched unfiltered control under the same grant, with the known fixture record");
      scope.unresolved("A readable matched unfiltered control with the known granted record");
    }
    if (decodedControl) {
      scope.expect(
        dataOf(control).every(
          ({ instance_id, data }) => instance_id === handle && keys(data).every((key) => explicitFields.includes(key))
        ),
        "The matched read disclosed only the granted instance and the frozen field projection.",
        "The matched read disclosed an instance or field outside the frozen grant projection.",
        [control]
      );
    }
    for (const query of [{ "filter[title]": "Alpha" }, { "filter[created_at][gte]": "2026-02-01T00:00:00Z" }]) {
      // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
      const response = await seen.get(family, path, { token, query: { limit: "100", ...query } });
      seen.expectResponse(
        response,
        matchesResourceError(response, "invalid_request"),
        `${Object.keys(query)[0]} was rejected with 400 invalid_request.`,
        `${Object.keys(query)[0]} returned HTTP ${response.status} without the required 400 invalid_request error.`,
        "A resource response to the client predicate"
      );
    }
    // Core 2234: the refusal comes before the declaration is consulted, for declared fields and for a field the
    // declaration lacks. The same predicates are asked again with the stream's declaration withdrawn.
    const order = matched
      ? await refusedBeforeDeclaration(family, token, {
          title: "Client predicates against a withdrawn stream declaration",
          core: "Core 2234",
          probes: [
            { "filter[title]": "Alpha" },
            { "filter[created_at][gte]": "2026-02-01T00:00:00Z" },
            { "filter[pdpp_fixture_missing_field]": "x" },
            { "filter[pdpp_fixture_missing_field][gte]": "x" },
          ].map((query) => ({ path, query: { limit: "100", ...query }, label: Object.keys(query)[0] as string })),
          controls: [{ path, query: { limit: "100" } }],
        })
      : seen.outcome();
    const caseId = "RS-5b/client-request-predicates-rejected";
    const refusal = seen.sampledOutcome(
      caseId,
      "Exact and range client predicates, compared with the same unfiltered grant."
    );
    const combined = joinOutcomes([
      refusal,
      scope.sampledOutcome(caseId, "The matched client grant's instance and field projection."),
    ]);
    return {
      byRecord: {
        "RS-5b": combined,
        "8.L1967a": combined,
        "8.L2234a": order,
        "8.L2234b": refusal,
        "8.L2221a": refusal,
      },
    };
  }
);

// The error table sweep: one refusal per code. Each probe is its own observation so a record it decides fails only
// when that refusal is wrong; the request-id header is checked on the same reply as its own observation.
const errors = defineCase(
  "structured-errors",
  ["RS-6", "8.L1963a", "8.L2384a", "8.L2414a", "8.L2418a", "8.L2422a", "8.L2429a", "8.L2434b", "8.L2500a"],
  async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const grant = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const { token } = grant;
    const probes = [
      {
        label: "missing token",
        path: "/streams",
        options: {},
        status: 401,
        type: "authentication_error",
        code: "authentication_error",
      },
      {
        label: "invalid token",
        path: "/streams",
        options: { token: UNISSUED_TOKEN_PROBE },
        status: 401,
        type: "authentication_error",
        code: "authentication_error",
      },
      {
        label: "stream outside the grant",
        path: `/streams/${names.related}`,
        options: { token },
        status: 403,
        type: "permission_error",
        code: "grant_stream_not_allowed",
      },
      {
        label: "unknown record",
        path: `/streams/${names.primary}/records/${UNHELD_RECORD_PROBE_ID}`,
        options: { token, query: instanceQuery(family, servedHandle(grant, instances.first)) },
        status: 404,
        type: "not_found_error",
        code: "not_found",
      },
      {
        label: "malformed limit",
        path: `/streams/${names.primary}/records`,
        options: { token, query: { limit: "abc" } },
        status: 400,
        type: "invalid_request_error",
        code: "invalid_request",
      },
      {
        label: "unknown cursor",
        path: `/streams/${names.primary}/records`,
        options: { token, query: { cursor: "not-issued" } },
        status: 400,
        type: "invalid_request_error",
        code: "invalid_cursor",
      },
    ];
    const structured = new Map<string, AssertionOutcome>();
    const inactiveCode = new Observation("The inactive-token code under Core 2434", true);
    const requestIds = new Observation("Request-Id on sampled success and error replies", true);
    for (const probe of probes) {
      const seen = new Observation(`Error from the ${probe.label} read`, true);
      // biome-ignore lint/performance/noAwaitInLoops: each probe is one exchange, made in the table's order.
      const response = await seen.get(family, probe.path, probe.options);
      const error = errorOf(response);
      seen.expectResponse(
        response,
        response.status === probe.status && error.type === probe.type && matchesResourceError(response, probe.code),
        `The ${probe.label} error matched the expected HTTP status, type and code.`,
        `The ${probe.label} response had status ${response.status} but did not match the expected error envelope.`,
        `A resource response to the ${probe.label} probe`
      );
      // Each row of the error table is tested on one of the conditions it lists, so each pass names its probe.
      structured.set(
        probe.label,
        seen.sampledOutcome("RS-6/structured-errors", `The ${probe.label} probe, refused ${probe.status} ${probe.code}`)
      );
      if (probe.label === "missing token" || probe.label === "invalid token") {
        inactiveCode.adopt(seen, response);
        inactiveCode.expectResponse(
          response,
          matchesResourceError(response, "authentication_error"),
          "The refusal uses the required authentication_error code with HTTP 401.",
          "The refusal did not return HTTP 401 authentication_error.",
          "A deciding authentication refusal"
        );
      }
      requestIds.adopt(seen, response);
      requestIds.expectResponse(
        response,
        Boolean(response.headers.get("request-id")?.trim()),
        `The ${probe.label} reply carried a Request-Id header.`,
        `The ${probe.label} reply carried no Request-Id header value.`,
        "A protocol decision for the error resource-server reply"
      );
    }
    const success = await requestIds.get(family, `/streams/${names.primary}/records`, {
      token,
      query: { limit: "1" },
    });
    requestIds.expectResponse(
      success,
      Boolean(success.headers.get("request-id")?.trim()),
      "The ordinary records reply carried a Request-Id header.",
      "The ordinary records reply carried no Request-Id header value.",
      "An ordinary records response for the Request-Id check"
    );
    const outcomeOf = (label: string): AssertionOutcome => {
      const outcome = structured.get(label);
      if (outcome === undefined) {
        throw new Error(`The ${label} probe was not made.`);
      }
      return outcome;
    };
    const auth = joinOutcomes([outcomeOf("missing token"), outcomeOf("invalid token")]);
    const every = joinOutcomes([...structured.values()]);
    return {
      byRecord: {
        "RS-6": every,
        "8.L1963a": every,
        "8.L2384a": every,
        "8.L2414a": outcomeOf("malformed limit"),
        "8.L2418a": auth,
        "8.L2434b": inactiveCode.outcome(),
        "8.L2422a": outcomeOf("stream outside the grant"),
        "8.L2429a": outcomeOf("unknown record"),
        "8.L2500a": requestIds.sampledOutcome(
          "RS-6/structured-errors",
          "A granted records read and the sampled malformed, authentication, scope and lookup requests"
        ),
      },
    };
  }
);

const MISSING_FIELD = "pdpp_fixture_missing_field";

const ownerCurrentFieldError = defineCase("owner-current-field-error", ["8.L2416a"], async (family) => {
  const ownerBearer = needed(
    family.ownerToken,
    reason.control("resources.ownerToken", "An owner token for a current-capability read.")
  );
  const { streams } = family.fixture.cast;
  const endpoint = `/streams/${encodeURIComponent(streams.primary)}/records`;
  const seen = new Observation("Owner-current field refusal", true);
  // The capability control must show a projection: a server that ignores owner `fields` returns title too.
  const whole = await seen.get(family, endpoint, { token: ownerBearer });
  const control = await seen.get(family, endpoint, {
    token: ownerBearer,
    query: { fields: "title" },
  });
  const wholeMembers = new Map(
    decodedListReply(whole)
      ? dataOf(whole).map((row) => [JSON.stringify([row.instance_id, row.id]), keys(row.data)])
      : []
  );
  const projects = dataOf(control).some((row) => {
    const members = keys(row.data);
    const unprojected = wholeMembers.get(JSON.stringify([row.instance_id, row.id]));
    return members.includes("title") && unprojected?.some((name) => !members.includes(name)) === true;
  });
  if (!(decodedListReply(control) && projects)) {
    return seen.unobservable(
      reason.fixture(
        "successful-owner-current-read-seeded",
        "A successful owner-current read with the seeded title field that omits a field the unprojected read carries."
      )
    );
  }
  const reply = await seen.get(family, endpoint, {
    token: ownerBearer,
    query: { fields: `title,${MISSING_FIELD}` },
  });
  seen.expectResponse(
    reply,
    matchesResourceErrorTable(reply, "unknown_field"),
    "An unknown field on an owner-current read returned 400 unknown_field.",
    "An unknown field on an owner-current read did not return 400 unknown_field.",
    "A deciding owner-current reply after the title control"
  );
  return seen.outcome();
});

const clientFieldErrors = {
  ...defineCase("client-field-errors", ["8.L2416b", "8.L2420a"], async (family) => {
    const { instances, streams } = family.fixture.cast;
    const { token } = await grantOf(family, [
      { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const classification = new Observation("Client field refusal classification", true);
    const coreError = new Observation("Client field refusal status and type", true);
    for (const denied of ["body", MISSING_FIELD]) {
      // biome-ignore lint/performance/noAwaitInLoops: preserve the declared and absent field observations in order.
      const reply = await classification.get(family, `/streams/${encodeURIComponent(streams.primary)}/records`, {
        token,
        query: { fields: `title,${denied}` },
      });
      coreError.adopt(classification, reply);
      const { code } = errorOf(reply);
      const fieldDenial = reply.status === 403 && code === "field_not_granted";
      if (fieldDenial || (reply.status === 400 && code === "unknown_field")) {
        classification.expect(
          fieldDenial,
          "The server classified the denial from the client's grant.",
          "The server classified a client field outside its grant as an unknown schema field.",
          [reply]
        );
      } else {
        classification.unresolved("a decoded grant or schema denial for the ungranted client field");
      }
      coreError.expectResponse(
        reply,
        matchesResourceErrorTable(reply, "field_not_granted"),
        "The well-formed ungranted field returned 403 field_not_granted.",
        "The well-formed ungranted field did not return 403 field_not_granted.",
        "A resource response to the ungranted field"
      );
    }
    return { byRecord: { "8.L2416b": classification.outcome(), "8.L2420a": coreError.outcome() } };
  }),
  verdict: "per-record" as const,
};

const noFilters = {
  ...defineCase("filter-rejected-before-declaration", ["RS-9a", "RS-9a-lookup-order"], async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const seen = new Observation("Client record list with filter parameters", true);
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    // Positive control: the same grant and path serve a populated list without a filter, so a 400 for the filtered request
    // is the product's answer to the filter and not a refusal of every list request.
    const control = new Observation("The same granted record list without a filter", true);
    const ordinary = await control.get(family, `/streams/${names.primary}/records`, { token });
    if (!decodedListReply(ordinary) || dataOf(ordinary).length === 0) {
      return control.unobservable(
        reason.fixture(
          "populated-list-grant-path-supported",
          "A populated list for the same grant and path before judging filter rejection"
        )
      );
    }
    // An undeclared field, then a field the grant covers and the stream declares, in the exact and the range form: Core 2234
    // rejects each whether or not the declaration would allow it, so a product that supports filters on declared fields
    // fails on the declared probes.
    for (const name of ["filter[no_such_field]", "filter[no_such_field][gte]", "filter[title]", "filter[id][gte]"]) {
      // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
      const response = await seen.get(family, `/streams/${names.primary}/records`, { token, query: { [name]: "x" } });
      seen.expectResponse(
        response,
        response.status === 400 && errorOf(response).code === "invalid_request",
        `${name} was rejected as invalid_request.`,
        `${name} returned ${response.status}; Core requires 400 invalid_request without consulting the declaration.`,
        "A protocol decision for the response resource-server reply"
      );
    }
    // Core 2234 covers every client-token request carrying a filter, not only the plain list: the sync shape of the
    // same endpoint and a single-record read are separate code paths a product may serve while refusing the plain
    // list, so each is probed beside the populated control above.
    const sync = await seen.get(family, `/streams/${names.primary}/records`, {
      token,
      query: { changes_since: "beginning", "filter[title]": "x" },
    });
    seen.expectResponse(
      sync,
      sync.status === 400 && errorOf(sync).code === "invalid_request",
      "filter[title] beside changes_since was rejected as invalid_request.",
      `filter[title] beside changes_since returned ${sync.status}; Core requires 400 invalid_request for every client-token request carrying a filter.`,
      "A protocol decision for the sync-shape resource-server reply"
    );
    const [first] = dataOf(ordinary);
    const single = await seen.get(
      family,
      `/streams/${names.primary}/records/${encodeURIComponent(String(first?.id))}`,
      {
        token,
        query: {
          ...instanceQuery(family, typeof first?.instance_id === "string" ? first.instance_id : instances.first),
          "filter[id][gte]": "x",
        },
      }
    );
    seen.expectResponse(
      single,
      single.status === 400 && errorOf(single).code === "invalid_request",
      "filter[id][gte] on a single-record read was rejected as invalid_request.",
      `filter[id][gte] on a single-record read returned ${single.status}; Core requires 400 invalid_request for every client-token request carrying a filter.`,
      "A protocol decision for the single-record resource-server reply"
    );
    // Boundary evidence for the order: beside a filter, an undeclared `fields` name can only draw unknown_field if
    // the declaration was consulted before the filter was refused. A grant-first field_not_granted answer consults
    // no declaration, so it is not a violation; unknown_field, or serving the request, is.
    const boundary = await seen.get(family, `/streams/${names.primary}/records`, {
      token,
      query: { fields: "no_such_field", "filter[title]": "x" },
    });
    const boundaryCode = errorOf(boundary).code;
    seen.expectResponse(
      boundary,
      (boundary.status === 400 && boundaryCode === "invalid_request") ||
        (boundary.status === 403 && boundaryCode === "field_not_granted"),
      "A filter beside an undeclared fields name was refused without a declaration answer.",
      `A filter beside an undeclared fields name returned ${boundary.status} ${String(boundaryCode ?? "")}; an unknown_field answer shows the declaration was consulted before the filter was refused.`,
      "A protocol decision for the boundary resource-server reply"
    );
    const order = await filterBeforeDeclaration(family, token, ordinary);
    return { byRecord: { "RS-9a": seen.outcome(), "RS-9a-lookup-order": order } };
  }),
  verdict: "per-record" as const,
};

interface PredicateProbe {
  readonly label: string;
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
}

/**
 * Core 2587 (RS item 9a): a client-token `filter[...]` request is refused 400 `invalid_request` before current
 * declaration metadata is consulted. The lookup is put in a state where it would change the answer: the primary
 * stream's declaration is withdrawn through the deployment's ordinary declaration route, and a control read without a
 * filter shows the granted read now fails on that lookup. The filtered refusals must then equal the ones given before
 * the withdrawal; a product that consulted the declaration first answers with the lookup's failure instead.
 */
function filterBeforeDeclaration(
  family: ResourcesFamily,
  token: string,
  ordinary: PdppResponse
): Promise<AssertionOutcome> {
  const stream = family.fixture.cast.streams.primary;
  const listPath = `/streams/${encodeURIComponent(stream)}/records`;
  const [first] = dataOf(ordinary);
  const instance = typeof first?.instance_id === "string" ? first.instance_id : undefined;
  if (first === undefined || typeof first.id !== "string" || instance === undefined) {
    const order = new Observation("Client filter requests against a withdrawn stream declaration", true);
    order.lacks(reason.fixture("populated-list-grant-path-supported", "A populated client list row to read singly"));
    return Promise.resolve(order.outcome());
  }
  const detailPath = `${listPath}/${encodeURIComponent(first.id)}`;
  const single = instanceQuery(family, instance);
  return refusedBeforeDeclaration(family, token, {
    title: "Client filter requests against a withdrawn stream declaration",
    core: "Core 2587",
    probes: [
      { path: listPath, query: { "filter[title]": "x" }, label: "filter[title] on the list" },
      { path: listPath, query: { "filter[id][gte]": "x" }, label: "filter[id][gte] on the list" },
      {
        path: listPath,
        query: { changes_since: "beginning", "filter[title]": "x" },
        label: "filter[title] beside changes_since",
      },
      {
        path: detailPath,
        query: { ...single, "filter[id][gte]": "x" },
        label: "filter[id][gte] on a single-record read",
      },
    ],
    controls: [
      { path: listPath, query: {} },
      { path: detailPath, query: single },
    ],
  });
}

/**
 * A client-token filter refusal comes before the declaration lookup. Each probe is asked first with the stream
 * declared, then with the stream's declaration withdrawn through the deployment's ordinary declaration route. The
 * controls (the same reads without a predicate) must fail once it is withdrawn, so the lookup would change the answer;
 * each probe must then get the same 400 `invalid_request` it got before. The declaration is restored afterwards.
 */
async function refusedBeforeDeclaration(
  family: ResourcesFamily,
  token: string,
  plan: {
    readonly title: string;
    readonly core: string;
    readonly probes: readonly PredicateProbe[];
    readonly controls: readonly { readonly path: string; readonly query: Readonly<Record<string, string>> }[];
  }
): Promise<AssertionOutcome> {
  const stream = family.fixture.cast.streams.primary;
  const order = new Observation(plan.title, true);
  const refused = (reply: PdppResponse) => reply.status === 400 && matchesResourceError(reply, "invalid_request");
  const baseline: PdppResponse[] = [];
  for (const probe of plan.probes) {
    // biome-ignore lint/performance/noAwaitInLoops: each baseline is compared, in order, with its reply after the withdrawal.
    const before = await order.get(family, probe.path, { token, query: probe.query });
    baseline.push(before);
    order.expectResponse(
      before,
      refused(before),
      `${probe.label} was refused 400 invalid_request with the stream declared.`,
      `${probe.label} answered ${before.status} ${String(errorOf(before).code ?? "")} with the stream declared; ${plan.core} requires 400 invalid_request before the declaration is consulted.`,
      "A reply to the client filter request with the stream declared"
    );
  }
  const withdraw = family.withdrawStream;
  if (!withdraw) {
    order.lacks(
      reason.control(
        "resources.withdrawStream",
        "A control that withdraws and restores the primary stream's declaration through the deployment's ordinary declaration route, to show the filter refusal comes before the declaration lookup."
      )
    );
    return order.outcome();
  }
  try {
    const retained = await withdraw(stream, true);
    if (retained === null || retained.includes(stream)) {
      order.lacks(
        reason.fixture(
          "withdrawn-stream-declaration",
          "The product reporting the primary stream withdrawn from its retained declaration"
        )
      );
      return order.outcome();
    }
    const lookedUp = (reply: PdppResponse) => !isNonDecision(reply.status) && reply.status >= 400;
    const unreadable: PdppResponse[] = [];
    for (const control of plan.controls) {
      // biome-ignore lint/performance/noAwaitInLoops: the controls are recorded in order on the shared Observation.
      unreadable.push(await order.get(family, control.path, { token, query: control.query }));
    }
    if (!unreadable.every(lookedUp)) {
      order.lacks(
        reason.fixture(
          "withdrawn-declaration-lookup-control",
          "Granted reads without a predicate that fail once the stream declaration is withdrawn"
        )
      );
      return order.outcome();
    }
    for (const [index, probe] of plan.probes.entries()) {
      // biome-ignore lint/performance/noAwaitInLoops: each probe is compared, in order, with its own baseline.
      const reply = await order.get(family, probe.path, { token, query: probe.query });
      const before = baseline[index] as PdppResponse;
      order.expectResponse(
        reply,
        refused(before) && refused(reply) && isDeepStrictEqual(ownerError(reply), ownerError(before)),
        `${probe.label} was refused 400 invalid_request the same way with the stream declaration withdrawn, so no declaration lookup came first.`,
        `${probe.label} answered ${reply.status} ${String(errorOf(reply).code ?? "")} with the stream declaration withdrawn (before: ${before.status} ${String(errorOf(before).code ?? "")}); ${plan.core} requires the 400 invalid_request refusal before consulting current declaration metadata.`,
        "A reply to the client filter request with the declaration withdrawn"
      );
    }
  } finally {
    await withdraw(stream, false).catch(() => undefined);
  }
  return order.outcome();
}

const ownerError = (reply: PdppResponse) => {
  const { request_id: _id, ...error } = errorOf(reply);
  const { request_id: _bodyId, error: _error, ...body } = object(reply.json);
  return { status: reply.status, error, body };
};

/**
 * Core 2259 and 2334: a client-token `expand[]` request is refused 400 `invalid_request` before the declaration is
 * looked up, on the list and on the single-record read. Each lookup is put in a state where it would change the
 * answer (the stream's declaration withdrawn through the deployment's ordinary declaration route), and a control read
 * shows it does. The refusal must then equal the one given before the withdrawal. The owner half of Core 2334 is an
 * owner single-record read that expands a relation the owner's own stream metadata declares.
 */
export async function expansionBeforeDeclaration(
  family: ResourcesFamily,
  token: string,
  ordinary: PdppResponse
): Promise<{ readonly list: AssertionOutcome; readonly single: AssertionOutcome }> {
  const stream = family.fixture.cast.streams.primary;
  const listPath = `/streams/${encodeURIComponent(stream)}/records`;
  const first = dataOf(ordinary)[0];
  const list = new Observation("Client list expansion request against a withdrawn stream declaration", true);
  const single = new Observation("Client single-record expansion request against a withdrawn stream declaration", true);
  const instance = typeof first?.instance_id === "string" ? first.instance_id : undefined;
  if (first === undefined || typeof first.id !== "string" || instance === undefined) {
    const need = reason.fixture("populated-list-grant-path-supported", "A populated client list row to read singly");
    list.lacks(need);
    single.lacks(need);
    return { list: list.outcome(), single: single.outcome() };
  }
  const detailPath = `${listPath}/${encodeURIComponent(first.id)}`;
  const detailQuery = { ...instanceQuery(family, instance), "expand[]": "folder" };
  const listQuery = { "expand[]": "folder" };
  const refused = (reply: PdppResponse) => reply.status === 400 && matchesResourceError(reply, "invalid_request");
  const baselineList = await list.get(family, listPath, { token, query: listQuery });
  const baselineSingle = await single.get(family, detailPath, { token, query: detailQuery });
  list.expectResponse(
    baselineList,
    refused(baselineList),
    "A client list expansion request was refused 400 invalid_request.",
    "A client list expansion request was not refused 400 invalid_request.",
    "A reply to the client list expansion request"
  );
  single.expectResponse(
    baselineSingle,
    refused(baselineSingle),
    "A client single-record expansion request was refused 400 invalid_request.",
    "A client single-record expansion request was not refused 400 invalid_request.",
    "A reply to the client single-record expansion request"
  );
  const withdraw = family.withdrawStream;
  if (withdraw) {
    try {
      const retained = await withdraw(stream, true);
      if (retained === null || retained.includes(stream)) {
        const need = reason.fixture(
          "withdrawn-stream-declaration",
          "The product reporting the primary stream withdrawn from its retained declaration"
        );
        list.lacks(need);
        single.lacks(need);
      } else {
        const unreadableList = await list.get(family, listPath, { token });
        const unreadableSingle = await single.get(family, detailPath, {
          token,
          query: instanceQuery(family, instance),
        });
        const lookedUp = (reply: PdppResponse) => !isNonDecision(reply.status) && reply.status >= 400;
        if (lookedUp(unreadableList) && lookedUp(unreadableSingle)) {
          const withdrawnList = await list.get(family, listPath, { token, query: listQuery });
          const withdrawnSingle = await single.get(family, detailPath, { token, query: detailQuery });
          list.expectResponse(
            withdrawnList,
            refused(withdrawnList) && isDeepStrictEqual(ownerError(withdrawnList), ownerError(baselineList)),
            "The expansion refusal was the same with the stream declaration withdrawn, so no declaration lookup came first.",
            "The expansion refusal changed when the stream declaration was withdrawn, so the declaration was looked up first.",
            "A reply to the client list expansion request with the declaration withdrawn"
          );
          single.expectResponse(
            withdrawnSingle,
            refused(withdrawnSingle) && isDeepStrictEqual(ownerError(withdrawnSingle), ownerError(baselineSingle)),
            "The single-record expansion refusal was the same with the stream declaration withdrawn, so no declaration lookup came first.",
            "The single-record expansion refusal changed when the stream declaration was withdrawn, so the declaration was looked up first.",
            "A reply to the client single-record expansion request with the declaration withdrawn"
          );
        } else {
          const need = reason.fixture(
            "withdrawn-declaration-lookup-control",
            "A granted list and single-record read that fail once the stream declaration is withdrawn"
          );
          list.lacks(need);
          single.lacks(need);
        }
      }
    } finally {
      await withdraw(stream, false).catch(() => undefined);
    }
  } else {
    const need = reason.control(
      "resources.withdrawStream",
      "A control that withdraws and restores the primary stream's declaration through the deployment's ordinary declaration route, to show the refusal comes before the declaration lookup."
    );
    list.lacks(need);
    single.lacks(need);
  }
  return { list: list.outcome(), single: single.outcome() };
}

/** The owner's half of Core 2334: a single-record owner read expands a relation the owner's own metadata declares. */
export async function ownerSingleExpansion(family: ResourcesFamily): Promise<AssertionOutcome> {
  const seen = new Observation("Owner single-record read with expand[]", true);
  // The stream the fixture seeds for owner expansion; a fixture that names none leaves the primary stream to decide.
  const stream = family.fixture.ownerQuery?.expansion?.stream ?? family.fixture.cast.streams.primary;
  const owner = family.ownerToken;
  if (!owner) {
    seen.lacks(reason.control("resources.ownerToken", "An owner token to read the stream's declared expansions."));
    return seen.outcome();
  }
  const declaredIn = (reply: PdppResponse) =>
    rows(object(object(reply.json).query).expand)
      .map((entry) => object(entry).name)
      .find((name): name is string => typeof name === "string");
  let metadata = await seen.get(family, `/streams/${encodeURIComponent(stream)}`, { token: owner });
  // A deployment that declares no expandable relation is given one through its ordinary declaration route, so the owner
  // read of a declared relation is observed rather than assumed absent. A refused declaration leaves the leg unarranged.
  if (
    metadata.status === 200 &&
    declaredIn(metadata) === undefined &&
    family.declareExpansion &&
    (await family.declareExpansion())
  ) {
    metadata = await seen.get(family, `/streams/${encodeURIComponent(stream)}`, { token: owner });
  }
  const declared = declaredIn(metadata);
  if (metadata.status !== 200 || declared === undefined) {
    seen.lacks(
      reason.fixture(
        "owner-declared-expansion",
        "A stream whose current owner metadata declares an expandable relation, to read one record with expand[]."
      )
    );
    return seen.outcome();
  }
  const listing = await seen.get(family, `/streams/${encodeURIComponent(stream)}/records`, {
    token: owner,
    query: { limit: "1" },
  });
  const [row] = dataOf(listing);
  if (listing.status !== 200 || typeof row?.id !== "string" || typeof row.instance_id !== "string") {
    seen.lacks(reason.fixture("owner-record-to-expand", "An owner list row to read singly with expand[]"));
    return seen.outcome();
  }
  const detail = await seen.get(
    family,
    `/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(row.id)}`,
    { token: owner, query: { instance_id: row.instance_id, "expand[]": declared } }
  );
  seen.expectResponse(
    detail,
    detail.status === 200 && Object.hasOwn(object(object(detail.json).expanded), declared),
    "An owner single-record read expanded the declared relation.",
    "An owner single-record read did not expand the declared relation.",
    "A reply to the owner single-record expansion request"
  );
  // Core 1319: an owner read that names a relation nothing declares is refused 400 invalid_expand.
  const undeclared = await seen.get(
    family,
    `/streams/${encodeURIComponent(stream)}/records/${encodeURIComponent(row.id)}`,
    { token: owner, query: { instance_id: row.instance_id, "expand[]": `${declared}-undeclared` } }
  );
  seen.expectResponse(
    undeclared,
    undeclared.status === 400 && errorOf(undeclared).code === "invalid_expand",
    "An owner read naming an undeclared relation was refused as invalid_expand.",
    "An owner read naming an undeclared relation was not refused as 400 invalid_expand.",
    "A reply to the undeclared owner expansion request"
  );
  return seen.outcome();
}

const unknownParameters = defineCase(
  "unknown-parameters-and-shapes-rejected",
  ["RS-10", "8.L2230b", "8.L2259a", "8.L2334c", "8.L2222a", "8.L2224a", "8.L2225a"],
  async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    // The view probe is its own observation: this fixture declares no view, so a 400 for it may come from the unknown
    // view and shows nothing about a valid one. Only an accepted view is a finding for 8.L2222a.
    const parameters = new Observation("Client record list with unsupported parameters", true);
    const viewProbe = new Observation("Client record list with a view parameter", true);
    // Each client-token expansion parameter is its own observation, so 8.L2224a and 8.L2225a are judged separately.
    const expandProbe = new Observation("Client record list with expand[]", true);
    const expandLimitProbe = new Observation("Client record list with expand_limit[]", true);
    const probeFor = (name: string) => {
      if (name === "view") {
        return viewProbe;
      }
      if (name === "expand[]") {
        return expandProbe;
      }
      return name.startsWith("expand_limit[") ? expandLimitProbe : parameters;
    };
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const path = `/streams/${names.primary}/records`;
    const control = new Observation("The same granted record list without unsupported parameters", true);
    const ordinary = await control.get(family, path, { token });
    if (!decodedListReply(ordinary) || dataOf(ordinary).length === 0) {
      return control.unobservable(
        reason.fixture(
          "populated-list-grant-path-supported",
          "A populated list for the same grant, path and supported request before judging query rejection"
        )
      );
    }
    // Core 2526: a client-token read rejects `view`. A refusal of an unpublished name shows nothing about a published
    // one, so the probe names a view the owner's own stream metadata publishes; when it publishes none, every view
    // name is unknown to the target and the refusal of any one covers the rule.
    const ownerViews = new Observation("Owner stream metadata, for the views the stream publishes", true);
    const ownerRead = family.ownerToken
      ? await ownerViews.get(family, `/streams/${encodeURIComponent(names.primary)}`, { token: family.ownerToken })
      : undefined;
    const published = ownerRead && ownerRead.status === 200 ? object(ownerRead.json).views : undefined;
    const publishedView = Array.isArray(published)
      ? published.map((entry) => object(entry).id).find((id): id is string => typeof id === "string")
      : undefined;
    const viewsKnown = Array.isArray(published) && (published.length === 0 || publishedView !== undefined);
    if (ownerRead && viewsKnown) {
      viewProbe.adopt(ownerViews, ownerRead);
    }
    for (const query of [
      { bogus: "1" },
      { view: publishedView ?? "basic" },
      { "expand[]": "folder" },
      { "expand_limit[folder]": "1" },
    ]) {
      const name = Object.keys(query)[0] ?? "";
      const seen = probeFor(name);
      seen.adopt(control, ordinary);
      seen.expect(true, "The same grant returned an ordinary populated list before the probe.", "", [ordinary]);
      // biome-ignore lint/performance/noAwaitInLoops: each iteration records its exchange on the shared Observation, so the evidence order must follow the probe order.
      const response = await seen.get(family, path, { token, query });
      const matches =
        name === "bogus" || name === "view"
          ? response.status === 400
          : matchesResourceError(response, "invalid_request");
      seen.expectResponse(
        response,
        matches,
        `${name} was rejected with the required 400.`,
        `${name} returned ${response.status} without the required refusal.`,
        "A resource response to the unsupported parameter"
      );
    }
    const viewOutcome = viewProbe.outcome();
    const ordered = await expansionBeforeDeclaration(family, token, ordinary);
    const ownerHalf = await ownerSingleExpansion(family);
    const caseId = "RS-10/unknown-parameters-and-shapes-rejected";
    const whole = joinOutcomes([
      parameters.sampledOutcome(caseId, "A client list with an unknown query parameter"),
      expandProbe.sampledOutcome(caseId, "A client list requesting expand[]"),
      expandLimitProbe.sampledOutcome(caseId, "A client list specifying expand_limit[relation]"),
      viewProbe.sampledOutcome(caseId, "A client list naming a view"),
    ]);
    // 8.L2222a is left out of the outcomes when the view is refused (it stays Not verified, with its reason in
    // case-judgements.ts); an accepted view is a failure of it.
    return {
      byRecord: {
        "RS-10": whole,
        "8.L2230b": whole,
        "8.L2224a": expandProbe.outcome(),
        "8.L2259a": joinOutcomes([expandProbe.outcome(), ordered.list]),
        "8.L2334c": joinOutcomes([ordered.single, ownerHalf]),
        "8.L2225a": expandLimitProbe.outcome(),
        "8.L2222a":
          viewOutcome.outcome === "fail" || viewsKnown
            ? viewOutcome
            : viewProbe.unobservable(
                family.ownerToken
                  ? reason.fixture(
                      "published-stream-views",
                      "The views the stream publishes in its owner metadata, so the probe names a valid view and its refusal covers the rule."
                    )
                  : reason.control("resources.ownerToken", "An owner token to read the views the stream publishes.")
              ),
      },
    };
  }
);

function containsProtectedRecordData(value: unknown, fixtureTitles: readonly string[]): boolean {
  const remaining = [value];
  while (remaining.length > 0) {
    const candidate = remaining.pop();
    if (typeof candidate === "string" && fixtureTitles.some((title) => title && candidate.includes(title))) {
      return true;
    }
    const record = object(candidate);
    if (
      typeof record.id === "string" &&
      (record.object === "record" || typeof record.instance_id === "string" || typeof record.stream === "string")
    ) {
      return true;
    }
    remaining.push(...(Array.isArray(candidate) ? candidate : Object.values(record)));
  }
  return false;
}

function refusalWithoutRecord(reply: PdppResponse, fixtureTitles: readonly string[]): boolean {
  const body = object(reply.json);
  const carriesData = Object.hasOwn(body, "data") && !(Array.isArray(body.data) && body.data.length === 0);
  return (
    reply.status >= 400 &&
    reply.status < 500 &&
    !carriesData &&
    !containsProtectedRecordData(reply.json ?? reply.text, fixtureTitles)
  );
}

/** A reply that refused a requested contract identifier. */
interface VersionRefusal {
  readonly identifier: string;
  readonly reply: PdppResponse;
}

/** An identifier shaped like a contract that no Core 0.1 deployment is required to serve. */
const UNOFFERED_CONTRACT = "0.2";

/**
 * Core 2492: "An RS MUST reject use under another contract with HTTP 400 and error code `invalid_cursor`." The duty
 * concerns a cursor used under a second contract, so it arises only where a second HTTP contract is served. The absence
 * is observed: each alias the case sent, and a read naming another contract identifier, was refused 400
 * `unsupported_version` with no PDPP-Version field and no data, so no identifier selected a contract other than 0.1.
 * Returns undefined when any of them was served or refused otherwise (the caller then keeps its Not run).
 */
async function whenOnlyOneContract(
  family: ResourcesFamily,
  path: string,
  token: string,
  refusedAliases: readonly VersionRefusal[]
): Promise<AssertionOutcome | undefined> {
  const seen = new Observation("A read naming a contract identifier no Core 0.1 deployment must serve", true);
  const named = await seen.get(family, path, {
    token,
    observeVersion: true,
    headers: { "PDPP-Version": UNOFFERED_CONTRACT },
    query: { limit: "1" },
  });
  const refused = (reply: PdppResponse) =>
    reply.status === 400 && matchesResourceError(reply, "unsupported_version") && !reply.headers.has("pdpp-version");
  const sent: readonly [VersionRefusal, ...VersionRefusal[]] = [
    { identifier: UNOFFERED_CONTRACT, reply: named },
    ...refusedAliases,
  ];
  if (refusedAliases.length === 0 || !sent.every(({ reply }) => refused(reply))) {
    return undefined;
  }
  const refusal = ({ identifier, reply }: VersionRefusal) => ({
    source: `${reply.evidence.request.method} ${reply.evidence.request.url} (granted client token) naming PDPP-Version ${identifier}`,
    observation: `Refused HTTP ${reply.status} unsupported_version with no PDPP-Version field: ${identifier} selected no second HTTP contract, so no continuation could be used under another contract (measured).`,
  });
  const { trigger } = requirementRecord("8.17-18");
  if (trigger.kind !== "optional-capability") {
    throw new Error("8.17-18 no longer conditions on another HTTP contract.");
  }
  return {
    outcome: "not-applicable",
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence: [refusal(sent[0]), ...sent.slice(1).map(refusal)],
    exchanges: sent.map(({ reply }) => reply.evidence),
  };
}

async function observeCrossContractTokens(
  family: ResourcesFamily,
  path: string,
  token: string,
  firstPage: PdppResponse,
  alternate: string | undefined,
  refusedAliases: readonly VersionRefusal[]
): Promise<AssertionOutcome> {
  if (alternate === undefined) {
    return (
      (await whenOnlyOneContract(family, path, token, refusedAliases)) ?? {
        outcome: "not-run",
        reason: reason.fixture(
          "observation-8-17-18-second",
          "Observation of 8.17-18: a second supported HTTP contract on the same resource"
        ),
      }
    );
  }
  const seen = new Observation("Core 0.1 continuation values replayed under another supported contract", true);
  const session = await seen.get(family, path, {
    token,
    observeVersion: true,
    headers: { "PDPP-Version": "0.1" },
    query: { changes_since: "beginning", limit: "100" },
  });
  const probes = [
    ["cursor", decodedListReply(firstPage) ? object(firstPage.json).next_cursor : undefined, "1"],
    ["changes_since", decodedListReply(session) ? object(session.json).next_changes_since : undefined, "100"],
  ] as const;
  for (const [parameter, value, limit] of probes) {
    if (typeof value !== "string" || value.length === 0) {
      seen.unresolved(`A Core 0.1 ${parameter} received under this grant`);
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: Evidence order follows the two replay legs.
    const reply = await seen.get(family, path, {
      token,
      observeVersion: true,
      headers: { "PDPP-Version": alternate },
      query: { [parameter]: value, limit },
    });
    seen.expectResponse(
      reply,
      matchesResourceError(reply, "invalid_cursor") && reply.headers.get("pdpp-version") === alternate,
      `The other HTTP contract refused the Core 0.1 ${parameter} as invalid_cursor.`,
      `Reusing the Core 0.1 ${parameter} did not return invalid_cursor under the other contract.`,
      `A deciding reply to the cross-contract ${parameter} request`
    );
  }
  return seen.outcome();
}

// PDPP-Version selection. One scripted exchange per refusal class: the absent header, the exact identifier,
// the unsupported aliases, the malformed values, and the refused reply's disclosure. Each class is its own
// observation, so a record it decides fails only when that class is wrong.
function servedExactAlternate(response: PdppResponse, alias: string): boolean {
  return (
    response.headers.get("pdpp-version") === alias &&
    decodedListReply(response) &&
    !Object.hasOwn(object(response.json), "error")
  );
}

/** A 400 from version validation did not establish that the operation selected a contract. */
function versionFieldRefusal(response: PdppResponse): boolean {
  const error = errorOf(response);
  return (
    response.status === 400 &&
    (error.code === "unsupported_version" || (error.code === "invalid_request" && error.param === "PDPP-Version"))
  );
}

/** An observed pass keeps its evidence and leaves the record Not run for the part only the implementer can state. */
function withStatementPart(outcome: AssertionOutcome, statementPart: string): AssertionOutcome {
  return outcome.outcome === "pass"
    ? {
        outcome: "not-run" as const,
        reason: reason.input(INPUT.statementList, statementPart),
        evidence: outcome.evidence,
        observedPass: true as const,
      }
    : outcome;
}

const versioning = defineCase(
  "version-selection-and-rejection",
  [
    "RS-11a",
    "8.L2047a",
    "8.L2482a",
    "8.L2482c",
    "8.L2482e",
    "8.L2417a",
    "8.L2417b",
    "8.L2417c",
    "8.L2442e",
    "8.L2498c",
    "8.L2484c",
    "8.17-10",
    "8.17-11",
    "8.17-12",
    "8.17-13",
    "8.17-18",
  ],
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Arrange and capture each independent version duty before combining its result.
  async (family) => {
    const { instances, streams: names, titles } = family.fixture.cast;
    const fixtureTitles = Object.values(titles);
    const { token } = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    const path = `/streams/${names.primary}/records`;
    const absentSeen = new Observation("PDPP-Version absent on a client read", true);
    const absent = await absentSeen.get(family, path, { token, observeVersion: true, query: { limit: "1" } });
    absentSeen.expectResponse(
      absent,
      absent.status === 200 && absent.headers.get("pdpp-version") === "0.1",
      "An absent header selected 0.1.",
      `An absent PDPP-Version returned ${absent.status} without the expected version.`,
      "A protocol decision for the absent resource-server reply"
    );

    const exactSeen = new Observation("PDPP-Version 0.1 on a client read", true);
    const exact = await exactSeen.get(family, path, {
      token,
      observeVersion: true,
      headers: { "PDPP-Version": "0.1" },
      query: { limit: "1" },
    });
    exactSeen.expectResponse(
      exact,
      exact.status === 200 && exact.headers.get("pdpp-version") === "0.1",
      "An explicit 0.1 was selected.",
      `An explicit 0.1 returned ${exact.status}.`,
      "A protocol decision for the exact resource-server reply"
    );

    // These identifiers cannot select 0.1. A server may support one as a distinct contract.
    const alternate = new Observation("Exact selection or refusal of alternate HTTP contracts", true);
    const identity = new Observation("Alternate HTTP contract identifiers do not select 0.1", true);
    const aliasCode = new Observation("PDPP-Version aliases refused as unsupported_version", true);
    const aliasParam = new Observation("PDPP-Version aliases refused with param PDPP-Version", true);
    const aliasFallback = new Observation("PDPP-Version aliases served without a selected contract", true);
    const aliasDisclosure = new Observation("Refused PDPP-Version reply carries no record data", true);
    const alternateIdentifiers = ["0.1.0", "v0.1", "2026-04-06"];
    const selectedAlternates: string[] = [];
    const refusedAliases: VersionRefusal[] = [];
    for (const alias of alternateIdentifiers) {
      // biome-ignore lint/performance/noAwaitInLoops: each alias is one exchange, made in the probe order.
      const response = await aliasCode.get(family, path, {
        token,
        observeVersion: true,
        headers: { "PDPP-Version": alias },
        query: { limit: "1" },
      });
      if (response.status >= 500) {
        const missing = "A decoded version decision for the alternate identifier";
        for (const observation of [alternate, identity, aliasCode, aliasParam, aliasFallback, aliasDisclosure]) {
          observation.unresolved(missing);
        }
        continue;
      }
      const error = errorOf(response);
      const selected = response.headers.get("pdpp-version");
      const exactAlternate = servedExactAlternate(response, alias);
      alternate.adopt(aliasCode, response);
      alternate.expectResponse(
        response,
        exactAlternate || (response.status === 400 && error.code === "unsupported_version" && selected === null),
        `${alias} selected its own contract or was refused without selection.`,
        `${alias} was neither selected exactly nor refused as unsupported without selection.`,
        "A protocol decision for the alternate HTTP contract"
      );
      identity.adopt(aliasCode, response);
      identity.expectResponse(
        response,
        exactAlternate || (response.status === 400 && (error.code === "unsupported_version" || selected === null)),
        `${alias} was refused or served under its own identifier.`,
        `${alias} was substituted with another contract or was served without confirming the selected identifier.`,
        "A protocol decision for the alternate HTTP contract identifier"
      );
      if (exactAlternate) {
        selectedAlternates.push(alias);
        continue;
      }
      aliasCode.expectResponse(
        response,
        matchesResourceError(response, "unsupported_version"),
        `${alias} was refused as unsupported_version.`,
        `${alias} returned ${response.status} with code ${String(error.code)}, not unsupported_version.`,
        "A protocol decision for the refused resource-server reply"
      );
      refusedAliases.push({ identifier: alias, reply: response });
      aliasParam.adopt(aliasCode, response);
      aliasParam.expectResponse(
        response,
        error.param === "PDPP-Version",
        `${alias} refusal named PDPP-Version as the param.`,
        `${alias} refusal named ${String(error.param)} as the param, not PDPP-Version.`,
        "A protocol decision for the refused resource-server reply"
      );
      aliasFallback.adopt(aliasCode, response);
      aliasFallback.expectResponse(
        response,
        response.status === 400 && !response.headers.has("pdpp-version"),
        `${alias} selected no contract.`,
        `${alias} was answered with a selected contract (${response.headers.get("pdpp-version") ?? "none"}).`,
        "A protocol decision for the refused resource-server reply"
      );
      aliasDisclosure.adopt(aliasCode, response);
      aliasDisclosure.expectResponse(
        response,
        refusalWithoutRecord(response, fixtureTitles),
        `${alias} was refused without protected record data.`,
        `${alias} was not refused or carried protected record data.`,
        "A resource response to the rejected version request"
      );
    }

    const allAlternatesSelected = selectedAlternates.length === alternateIdentifiers.length;
    if (allAlternatesSelected) {
      for (const observation of [aliasCode, aliasParam, aliasFallback, aliasDisclosure]) {
        observation.unresolved("an unsupported identifier; all sampled alternate operations were served");
      }
    }

    const malformedSeen = new Observation("Malformed PDPP-Version on client reads", true);
    const malformedParam = new Observation("Error parameter on malformed PDPP-Version", true);
    const malformedOmission = new Observation("No selected contract on malformed PDPP-Version", true);
    const malformedDisclosure = new Observation("Refused malformed PDPP-Version reply carries no record data", true);
    for (const malformed of ['"0.1"', "", "0.1, 0.1"]) {
      // biome-ignore lint/performance/noAwaitInLoops: each malformed value is one exchange, made in the probe order.
      const response = await malformedSeen.get(family, path, {
        token,
        observeVersion: true,
        headers: { "PDPP-Version": malformed },
        query: { limit: "1" },
      });
      const error = errorOf(response);
      malformedSeen.expectResponse(
        response,
        response.status === 400 && error.code === "invalid_request",
        `${JSON.stringify(malformed)} was rejected as invalid_request.`,
        `${JSON.stringify(malformed)} returned ${response.status}, not 400 invalid_request.`,
        "A protocol decision for the response resource-server reply"
      );
      malformedParam.adopt(malformedSeen, response);
      malformedOmission.adopt(malformedSeen, response);
      // The request isolates a malformed version. A recognized version error decides the parameter and
      // omission independently of whether the classification or the parameter itself was correct.
      if (response.status === 400 && (error.code === "invalid_request" || error.code === "unsupported_version")) {
        malformedParam.expect(
          error.param === "PDPP-Version",
          "The malformed-version error named PDPP-Version.",
          "The malformed-version error did not name PDPP-Version.",
          [response]
        );
        malformedOmission.expect(
          !response.headers.has("pdpp-version"),
          "The malformed-version error omitted PDPP-Version.",
          "The malformed-version error included PDPP-Version without selecting a contract.",
          [response]
        );
      } else {
        malformedParam.unresolved("A version-field error on the malformed request");
        malformedOmission.unresolved("A failed version validation without contract selection");
      }
      malformedDisclosure.adopt(malformedSeen, response);
      malformedDisclosure.expectResponse(
        response,
        refusalWithoutRecord(response, fixtureTitles),
        `${JSON.stringify(malformed)} was refused without protected record data.`,
        `${JSON.stringify(malformed)} was not refused or carried protected record data.`,
        "A resource response to the rejected version request"
      );
    }

    const main = new Observation("PDPP-Version on a refused read", true);
    const refused = await main.get(family, `/streams/${names.unrelated}`, {
      token,
      observeVersion: true,
      headers: { "PDPP-Version": "0.1" },
    });
    if (versionFieldRefusal(refused)) {
      main.unresolved("An authorization refusal after the ungranted request selects the supported 0.1 contract");
    } else {
      main.expectResponse(
        refused,
        refused.status === 403 && refused.headers.get("pdpp-version") === "0.1",
        "An authorization error response reported the selected contract.",
        "An authorization error response did not report the selected PDPP-Version.",
        "A protocol decision for the refused resource-server reply"
      );
    }
    const metadataVersion = new Observation("Default contract in protected resource metadata", true);
    const metadata = await metadataVersion.raw(family, protectedResourceMetadataUrl(family.resource));
    metadataVersion.expectResponse(
      metadata,
      metadata.status === 200 && object(metadata.json).pdpp_provider_connect_version === "0.1",
      "Protected resource metadata publishes 0.1 as the default contract.",
      'Protected resource metadata did not publish pdpp_provider_connect_version "0.1".',
      "The protected resource metadata document"
    );

    const [selectedAlternate] = selectedAlternates;
    const binding = await observeCrossContractTokens(
      family,
      path,
      token,
      exact,
      selectedAlternate,
      refusedAliases.length === alternateIdentifiers.length ? refusedAliases : []
    );
    const caseId = "RS-11a/version-selection-and-rejection";
    const absentOutcome = absentSeen.outcome();
    const exactOutcome = exactSeen.outcome();
    const aliasOutcomes = joinOutcomes([aliasCode.outcome(), aliasParam.outcome(), aliasFallback.outcome()]);
    const disclosure = joinOutcomes([
      ...(allAlternatesSelected ? [] : [aliasDisclosure.outcome()]),
      malformedDisclosure.outcome(),
    ]);
    const malformedOutcome = malformedSeen.outcome();
    const malformedParamOutcome = malformedParam.outcome();
    const malformedOmissionOutcome = malformedOmission.outcome();
    return {
      byRecord: {
        "RS-11a": joinOutcomes([
          absentOutcome,
          exactOutcome,
          alternate.outcome(),
          ...(allAlternatesSelected ? [] : [aliasOutcomes]),
          malformedOutcome,
          malformedParamOutcome,
          malformedOmissionOutcome,
          disclosure,
          main.outcome(),
          metadataVersion.outcome(),
          ...(selectedAlternate === undefined ? [] : [binding]),
        ]),
        "8.L2047a": metadataVersion.outcome(),
        "8.L2482a": absentOutcome,
        "8.L2482c": joinOutcomes([exactOutcome, alternate.outcome()]),
        "8.L2482e": identity.outcome(),
        // Core 2498: no identifier other than 0.1 is served as 0.1 (the alias probes and the exact selection above);
        // that everything served under 0.1 is Core 0.1 piece by piece is the other records' work and the
        // implementer's to state, so the pass stays an observed pass with the statement part open.
        "8.L2498c": withStatementPart(
          joinOutcomes([identity.outcome(), exactOutcome]),
          "That the whole HTTP contract the server serves under PDPP-Version 0.1 is Core 0.1, and that no other contract is served under that identifier. The case read the alias identifiers and the exact selection only."
        ),
        "8.L2417a": aliasCode.sampledOutcome(caseId, "Refusals of unsupported HTTP contract identifiers"),
        "8.L2417b": aliasParam.outcome(),
        "8.L2417c": aliasFallback.outcome(),
        "8.L2442e": malformedSeen.sampledOutcome(caseId, "A quoted, empty, and comma-separated HTTP version value"),
        "8.L2484c": disclosure,
        "8.17-10": malformedSeen.sampledOutcome(
          caseId,
          "Invalid version status and code on three malformed list requests"
        ),
        "8.17-11": joinOutcomes([aliasParam.outcome(), malformedParamOutcome]),
        "8.17-12": joinOutcomes([exactOutcome, main.outcome()]),
        "8.17-13": joinOutcomes([aliasFallback.outcome(), malformedOmissionOutcome]),
        "8.17-18": binding,
      },
    };
  }
);

const CLIENT_METADATA_DIAGNOSTIC_MEMBERS = [
  "cursor_field",
  "query",
  "views",
  "relationships",
  "filters",
  "expansions",
  "aggregations",
] as const;
const CLIENT_METADATA_MEMBERS = new Set([
  "object",
  "name",
  "schema",
  "sort_field",
  "freshness",
  "availability",
  ...CLIENT_METADATA_DIAGNOSTIC_MEMBERS,
]);

/** Current capability placeholders may be empty; a value that advertises capability is not grant metadata. */
function hasNoCurrentMetadataCapabilities(body: Readonly<Record<string, unknown>>): boolean {
  const emptyObject = (value: unknown) =>
    value === undefined ||
    (value !== null && typeof value === "object" && !Array.isArray(value) && !keys(value).length);
  const emptyArray = (value: unknown) => value === undefined || (Array.isArray(value) && !value.length);
  return (
    emptyObject(body.query) &&
    emptyArray(body.views) &&
    emptyArray(body.relationships) &&
    !["filters", "expansions", "aggregations"].some((member) => Object.hasOwn(body, member))
  );
}

type ClientMetadataObservations = Readonly<
  Record<"read" | "closed" | "frozen" | "cursor" | "capabilities" | "freshness", Observation>
>;

/** The stream's fields the client metadata case grants in some runs and withholds in others. */
const METADATA_PROBE_FIELDS = ["id", "title", "created_at"] as const;

/** True when a key or string value anywhere in `value` is one of `names`: a field name leaked in any schema member. */
function mentionsAny(value: unknown, names: readonly string[]): boolean {
  if (typeof value === "string") {
    return names.includes(value);
  }
  if (Array.isArray(value)) {
    return value.some((entry) => mentionsAny(entry, names));
  }
  return (
    value !== null &&
    typeof value === "object" &&
    Object.entries(value).some(([key, entry]) => names.includes(key) || mentionsAny(entry, names))
  );
}

function observeMetadataMembers(
  { read, closed, frozen, cursor, capabilities, freshness }: ClientMetadataObservations,
  reply: PdppResponse,
  body: Readonly<Record<string, unknown>>,
  { grant, label, instance, stream }: { grant: ResourceGrant; label: string; instance: string; stream: string }
): void {
  for (const observation of [closed, frozen, cursor, capabilities, freshness]) {
    observation.adopt(read, reply);
  }
  const noUnknownMembers = keys(body).every((member) => CLIENT_METADATA_MEMBERS.has(member));
  const properties = keys(object(body.schema).properties);
  const grantedStream = issuedStream(grant, stream);
  const grantedFields = grantedStream?.fields;
  const hasFieldEvidence = Array.isArray(grantedFields) && grantedFields.every((field) => typeof field === "string");
  // The projection is closed over the whole schema: a withheld field named in required, definitions or any other member
  // is a leak as much as one named in properties.
  const withheld = hasFieldEvidence ? METADATA_PROBE_FIELDS.filter((field) => !grantedFields.includes(field)) : [];
  const hasGrantedProjection =
    hasFieldEvidence && sameSet(properties, grantedFields) && !mentionsAny(body.schema, withheld);

  if (!hasFieldEvidence) {
    closed.unresolved("An independently captured issued stream field set");
    frozen.unresolved("Independently captured issued stream fields and optional frozen sort field");
  }
  if (hasFieldEvidence || !noUnknownMembers) {
    closed.expect(
      noUnknownMembers && hasGrantedProjection,
      `The client metadata ${label} kept its stream envelope and granted schema properties.`,
      `The client metadata ${label} exposed an unrecognized member or a schema outside the grant.`,
      [reply]
    );
    frozen.expect(
      noUnknownMembers && hasGrantedProjection && body.sort_field === grantedStream?.sort_field,
      "The client metadata matched the fields and frozen sort field of its issued grant.",
      "The client metadata changed the granted fields, exposed an unfrozen declaration fact, or changed the frozen sort field.",
      [reply]
    );
  }
  cursor.expect(
    !Object.hasOwn(body, "cursor_field"),
    "The client metadata omitted the current cursor field.",
    "The client metadata exposed the current cursor field.",
    [reply]
  );
  capabilities.expect(
    hasNoCurrentMetadataCapabilities(body),
    "The client metadata advertised no current query, view, relationship, filter, expansion or aggregation capabilities.",
    "The client metadata advertised current capabilities that its Core grant does not freeze.",
    [reply]
  );

  const entries = rows(body.freshness).map(object);
  freshness.expect(
    body.freshness === undefined ||
      (Array.isArray(body.freshness) &&
        entries.length <= 1 &&
        entries.every(({ instance_id: id }) => id === servedHandle(grant, instance)) &&
        entries.every((entry) => !Object.hasOwn(entry, "last_failure_at"))),
    "The client metadata omitted freshness or kept it within its authorized instance.",
    "The freshness in client metadata did not match the granted instance or carried a failure timestamp.",
    [reply]
  );
}

const clientMetadata = defineCase(
  "client-stream-metadata-is-a-grant-projection",
  ["RS-15a", "8.L2110a", "8.L2110b", "8.L2110c", "8.L2110d", "8.L2110f", "RS-15b"],
  async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const read = new Observation("Stream metadata read with a client token", true);
    const closed = new Observation("Closed metadata projection", true);
    const frozen = new Observation("Metadata fields and immutable facts of the issued grant", true);
    const cursor = new Observation("No declaration cursor field in client metadata", true);
    const capabilities = new Observation("No current capabilities in client metadata", true);
    const freshness = new Observation("Freshness scoped to the issued client grant", true);
    const sorted = await grantOf(family, [
      { name: names.primary, fields: ["id", "title", "created_at"], instanceIds: [instances.first] },
    ]);
    const unsorted = await grantOf(family, [
      { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
    ]);
    let presentSort = false;
    let absentSort = false;
    for (const [label, grant] of [
      ["with created_at granted", sorted],
      ["without created_at granted", unsorted],
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: capture each independently granted metadata exchange in order.
      const reply = await read.get(family, `/streams/${names.primary}`, { token: grant.token }).catch((error) => {
        if (!isStop(error)) {
          throw error;
        }
      });
      const body = object(reply?.json);
      const scoped = body.object === "stream_metadata" && body.name === names.primary;
      if (reply?.status !== 200 || !scoped) {
        if (reply?.status === 200) {
          closed.adopt(read, reply);
          closed.expectResponse(
            reply,
            false,
            "",
            `The client metadata ${label} did not identify its stream metadata envelope.`,
            "A decoded metadata response"
          );
        } else {
          closed.unresolved("A successful client stream metadata reply");
        }
        for (const observation of [frozen, cursor, capabilities, freshness]) {
          observation.unresolved("A successful decoded metadata reply for the intended granted stream");
        }
        continue;
      }

      const issued = issuedStream(grant, names.primary);
      const sort = issued?.sort_field;
      if (issued && sort === undefined) {
        absentSort = true;
      } else if (
        issued &&
        typeof sort === "string" &&
        sort.length > 0 &&
        Array.isArray(issued.fields) &&
        issued.fields.includes(sort)
      ) {
        presentSort = true;
      } else if (issued) {
        frozen.unresolved("An interpretable frozen sort_field in the captured issued stream grant");
      }
      observeMetadataMembers({ read, closed, frozen, cursor, capabilities, freshness }, reply, body, {
        grant,
        label,
        instance: instances.first,
        stream: names.primary,
      });
    }
    if (!(presentSort && absentSort)) {
      frozen.unresolved("A captured issued grant with a frozen sort_field and a comparable issued grant without one");
    }
    const projection = closed.outcome();
    const frozenFacts = frozen.outcome();
    const cursorOmission = cursor.outcome();
    const capabilityOmission = capabilities.outcome();
    const nature = joinOutcomes([frozenFacts, capabilityOmission, freshness.outcome()]);
    return {
      byRecord: {
        "RS-15a": joinOutcomes([projection, cursorOmission, nature]),
        "8.L2110a": projection,
        "8.L2110b": frozenFacts,
        "8.L2110c": cursorOmission,
        "8.L2110d": capabilityOmission,
        "8.L2110f": nature,
        // The capability half of Core 2594; the declaration-change half is judged by the declaration-revision case.
        "RS-15b": capabilityOmission,
      },
    };
  }
);

/** Metadata advertises sets of capabilities; object member order and array order do not change them. */
function orderedCapabilities(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .map(orderedCapabilities)
      .sort((left, right) => compareCodePoints(canonicalJson(left), canonicalJson(right)));
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, orderedCapabilities(entry)]));
  }
  return value;
}

const matchesOwnerCapabilities = (actual: unknown, expected: unknown) =>
  isDeepStrictEqual(orderedCapabilities(actual), orderedCapabilities(expected));

// A readable owner scope and the contents of the owner metadata document are separate observations.
const ownerMetadata = defineCase(
  "owner-stream-metadata-is-whole",
  ["RS-14", "8.L2109a", "8.L2107b"],
  async (family) => {
    const { streams: names } = family.fixture.cast;
    const scope = new Observation("Owner stream metadata access within the fixture's store", true);
    const contents = new Observation("Owner stream metadata versus independently arranged current capabilities", true);
    const owner = needed(family.ownerToken, reason.control("resources.ownerToken", "Owner token for the store"));
    let populated = false;
    for (const name of [names.primary, names.related]) {
      // biome-ignore lint/performance/noAwaitInLoops: each observation binds its response to its own seeded stream.
      const response = await scope.get(family, `/streams/${encodeURIComponent(name)}`, { token: owner });
      const body = object(response.json);
      const readable = response.status === 200 && body.object === "stream_metadata" && body.name === name;
      scope.expectResponse(
        response,
        readable,
        "The owner read the metadata of a stream independently seeded in the store.",
        "The owner could not read the correct metadata of a stream in the fixture store.",
        "A deciding reply for an owner metadata read"
      );
      contents.adopt(scope, response);
      contents.expectResponse(
        response,
        readable &&
          body.query !== null &&
          typeof body.query === "object" &&
          !Array.isArray(body.query) &&
          Array.isArray(body.views) &&
          Array.isArray(body.relationships),
        "The owner response had the expected metadata type and capability containers.",
        "The owner response did not carry the metadata type or its query, view and relationship containers.",
        "A deciding reply for the requested owner stream's metadata"
      );
      const declared = family.fixture.streams.find((stream) => stream.name === name);
      if (!declared) {
        contents.unresolved("An independently seeded stream schema and owner capability inventory");
        continue;
      }
      contents.expectResponse(
        response,
        readable &&
          sameSet(keys(object(body.schema).properties), declared.fields) &&
          sameSet(rows(object(body.schema).required).map(String), declared.requiredFields),
        "Owner stream metadata included the independently seeded schema fields and required set.",
        "Owner stream metadata omitted or changed the independently seeded schema fields or required set.",
        "A deciding owner metadata reply to compare with the seeded fields"
      );
      const expected = declared.expectedOwnerMetadata;
      if (!expected) {
        contents.unresolved(
          "Independently seeded current owner query capabilities, views, and relationships for each sampled stream"
        );
        continue;
      }
      // The seed must put at least one capability container in the answer: a query capability, a view or a relationship.
      // An all-empty seed would pass an owner document that carries the three containers and nothing in them.
      populated ||=
        Object.keys(expected.query).length > 0 || expected.views.length > 0 || expected.relationships.length > 0;
      contents.expectResponse(
        response,
        readable &&
          matchesOwnerCapabilities(
            { query: body.query, views: body.views, relationships: body.relationships },
            expected
          ),
        "The response's query, view and relationship capabilities matched the independent current seed.",
        "The response omitted, changed or added query, view or relationship capabilities relative to the independent current seed.",
        "A deciding owner metadata reply to compare with the seeded capabilities"
      );
    }
    if (!populated) {
      contents.unresolved(
        "An independent positive seed of at least one current owner capability (a query capability, a view or a relationship), rather than empty container shape only"
      );
    }
    const caseId = "RS-14/owner-stream-metadata-is-whole";
    const full = contents.sampledOutcome(
      caseId,
      "Two seeded owner streams: schema fields and required set, and current query, view and relationship capabilities compared with independent fixture evidence."
    );
    return {
      byRecord: {
        "RS-14": full,
        "8.L2109a": full,
        "8.L2107b": scope.sampledOutcome(caseId, "Independent owner access to two seeded stream metadata paths."),
      },
    };
  }
);

// A client grant reads metadata only for the streams it grants: a stream the grant leaves out is refused.
const clientMetadataScope = defineCase("client-metadata-only-for-granted-streams", ["8.L2107a"], async (family) => {
  const { instances, streams: names } = family.fixture.cast;
  const seen = new Observation("Stream metadata read for a stream outside the grant", true);
  const { token } = await grantOf(family, [
    { name: names.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const response = await seen.get(family, `/streams/${names.unrelated}`, { token });
  const error = errorOf(response);
  seen.expectResponse(
    response,
    response.status === 403 &&
      error.code === "grant_stream_not_allowed" &&
      object(response.json).object !== "stream_metadata",
    "The metadata of a stream outside the grant was refused as grant_stream_not_allowed.",
    `The metadata of a stream outside the grant returned ${response.status}; a client may read metadata only for a stream its grant presents.`,
    "A protocol decision for the metadata resource-server reply"
  );
  return seen.outcome();
});

export function protectedResourceMetadataUrl(resourceId: string): string {
  const resource = new URL(resourceId);
  const path = resource.pathname === "/" ? "" : resource.pathname;
  return new URL(`/.well-known/oauth-protected-resource${path}${resource.search}`, resource.origin).href;
}

export function hasCoreMetadataValues(document: Readonly<Record<string, unknown>>, resource: string): boolean {
  const {
    pdpp_core_query_base: base,
    pdpp_token_kinds_supported: kinds,
    pdpp_freshness_granularity_seconds: granularity,
  } = document;
  const url = typeof base === "string" && base.trim() ? URL.parse(base, resource) : null;
  return (
    document.resource === resource &&
    url !== null &&
    ["http:", "https:"].includes(url.protocol) &&
    Array.isArray(kinds) &&
    kinds.length > 0 &&
    kinds.every((kind) => typeof kind === "string" && kind.trim().length > 0) &&
    new Set(kinds).size === kinds.length &&
    typeof document.pdpp_self_export_supported === "boolean" &&
    document.pdpp_provider_connect_version === "0.1" &&
    (granularity === undefined ||
      (typeof granularity === "number" && Number.isInteger(granularity) && granularity >= 3600))
  );
}

/**
 * Core 2484: version rules "do not override ... the authentication requirements of this section: an
 * inactive token still produces the required HTTP 401 response and Bearer challenge." A version refusal in
 * place of the challenge therefore decides the challenge record; it is not a missing observation.
 */
function expectCoreChallenge(
  observation: Observation,
  response: PdppResponse,
  matches: boolean,
  success: string,
  failure: string
): void {
  const versionRefusal = versionFieldRefusal(response);
  observation.expectResponse(
    response,
    response.status === 401 && matches,
    success,
    versionRefusal
      ? `${failure} It refused the request version first; Core version rules do not override the 401 challenge.`
      : failure,
    "A protocol decision for the challenged resource request"
  );
}

const protectedMetadata = defineCase(
  "protected-resource-metadata-and-challenge",
  ["RS-16a", "RS-16c", "8.L2036a", "8.L2036b", "8.L2036c", "8.L2038a", "8.16-7"],
  async (family) => {
    const document = new Observation("RFC 9728 metadata document", true);
    const unauthenticated = new Observation("Unauthenticated request for the protected resource", true);
    const rejected = new Observation("Request presenting a rejected bearer token", true);
    const identity = new Observation("RFC 9728 resource identifier", true);
    const scheme = new Observation("RFC 6750 challenge scheme", true);
    const pointer = new Observation("RFC 9728 challenge metadata pointer", true);
    const metadataUrl = protectedResourceMetadataUrl(family.resource);
    const metadata = await document.raw(family, metadataUrl);
    const metadataBody = object(metadata.json);
    const challenged = await unauthenticated.raw(family, family.protectedUrl, { headers: { "PDPP-Version": "0.1" } });
    const challengeText = challenged.headers.get("www-authenticate") ?? "";
    document.expectResponse(
      metadata,
      metadata.status === 200 && hasCoreMetadataValues(metadataBody, family.resource),
      "Metadata carried the resource identifier and valid values for the Core members.",
      "Metadata omitted a required Core member or supplied an invalid value.",
      "A protocol decision for the metadata resource-server reply"
    );
    identity.adopt(document, metadata);
    identity.expectResponse(
      metadata,
      metadata.status === 200 && metadataBody.resource === family.resource,
      "The metadata named the resource server's own identifier.",
      "The metadata named a resource identifier that is not the resource server's own.",
      "A protocol decision for the metadata identifier reply"
    );
    scheme.adopt(unauthenticated, challenged);
    expectCoreChallenge(
      scheme,
      challenged,
      BEARER_WORD.test(challengeText),
      "The 401 challenge named the Bearer scheme.",
      `The challenged request returned HTTP ${challenged.status} without the required 401 Bearer challenge.`
    );
    pointer.adopt(unauthenticated, challenged);
    expectCoreChallenge(
      pointer,
      challenged,
      challengeText.includes(`resource_metadata="${metadataUrl}"`),
      "The 401 challenge named the metadata document.",
      `The challenged request returned HTTP ${challenged.status} without the required 401 resource_metadata pointer.`
    );
    // A token that was presented and rejected is named as invalid_token in the same challenge.
    const refused = await rejected.raw(family, family.protectedUrl, {
      headers: { "PDPP-Version": "0.1" },
      token: "not-an-issued-token",
    });
    const refusedChallenge = refused.headers.get("www-authenticate") ?? "";
    expectCoreChallenge(
      rejected,
      refused,
      refusedChallenge.includes('error="invalid_token"'),
      "A rejected token was challenged with error=invalid_token.",
      `The rejected token received HTTP ${refused.status} without the required 401 invalid_token challenge.`
    );
    const inactiveVersion = new Observation(
      "Inactive bearer across supported, unsupported and malformed versions",
      true
    );
    inactiveVersion.adopt(rejected, refused);
    expectCoreChallenge(
      inactiveVersion,
      refused,
      INACTIVE_BEARER.test(refusedChallenge),
      "The inactive bearer received its 401 challenge on the supported contract request.",
      "The inactive bearer did not receive its 401 Bearer invalid_token challenge."
    );
    for (const version of ["0.1.0", '"0.1"']) {
      // biome-ignore lint/performance/noAwaitInLoops: Preserve the order of the two independent precedence observations.
      const result = await inactiveVersion.raw(family, family.protectedUrl, {
        headers: { "PDPP-Version": version },
        token: "not-an-issued-token",
      });
      expectCoreChallenge(
        inactiveVersion,
        result,
        INACTIVE_BEARER.test(result.headers.get("www-authenticate") ?? ""),
        "The inactive bearer received its 401 challenge before version validation.",
        "A request with an inactive bearer and a version error did not receive its 401 Bearer invalid_token challenge."
      );
    }
    const challengeOutcome = joinOutcomes([scheme.outcome(), pointer.outcome()]);
    return {
      byRecord: {
        "RS-16a": joinOutcomes([document.outcome(), challengeOutcome, rejected.outcome()]),
        "RS-16c": challengeOutcome,
        "8.L2036a": scheme.outcome(),
        "8.L2036b": rejected.outcome(),
        "8.L2036c": pointer.outcome(),
        "8.L2038a": identity.outcome(),
        "8.16-7": inactiveVersion.sampledOutcome(
          "RS-16a/protected-resource-metadata-and-challenge",
          "An inactive bearer with the supported contract, an unsupported version and a quoted version"
        ),
      },
    };
  }
);

function metadataQueryBase(value: unknown, resource: string): URL | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const rootRelative = value.startsWith("/") && !value.startsWith("//");
  const base = rootRelative ? URL.parse(value, resource) : URL.parse(value);
  if (
    !(base && ["http:", "https:"].includes(base.protocol)) ||
    base.search ||
    base.hash ||
    base.username ||
    base.password
  ) {
    return undefined;
  }
  return base;
}

function observeIssuerInventory(family: ResourcesFamily, source: Observation, metadata: PdppResponse) {
  const issuer = new Observation("Authorization servers named in RFC 9728 metadata", true);
  issuer.adopt(source, metadata);
  const inventory = family.authorizationServerInventory;
  const advertisedIssuers = object(metadata.json).authorization_servers;
  const namesIssuers =
    Array.isArray(advertisedIssuers) &&
    advertisedIssuers.length > 0 &&
    advertisedIssuers.every((entry) => {
      const issuerUrl = typeof entry === "string" ? URL.parse(entry) : null;
      return issuerUrl !== null && ["http:", "https:"].includes(issuerUrl.protocol) && !issuerUrl.hash;
    }) &&
    new Set(advertisedIssuers).size === advertisedIssuers.length;
  if (inventory === undefined) {
    if (advertisedIssuers !== undefined) {
      issuer.expect(
        namesIssuers,
        "The advertised issuer names were well formed.",
        "The advertised authorization servers were not a well-formed, unique issuer list.",
        [metadata]
      );
    }
    issuer.unresolved("Independent evidence that the resource's authorization server set is enumerable or dynamic");
  } else {
    issuer.expect(
      inventory === "not-enumerable"
        ? advertisedIssuers === undefined
        : namesIssuers && sameSet(advertisedIssuers, inventory),
      "Issuer discovery followed the observed issuer inventory.",
      "Issuer discovery did not match the configured enumeration or omitted a required issuer.",
      [metadata]
    );
  }
  return issuer;
}

const metadataMembers = defineCase(
  "metadata-names-issuer-and-query-base",
  ["RS-16a", "8.L2044a", "8.L2054a"],
  async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    const seen = new Observation("RFC 9728 metadata document", true);
    const metadata = await seen.raw(family, protectedResourceMetadataUrl(family.resource));
    const document = object(metadata.json);
    const decoded =
      metadata.status === 200 &&
      metadata.json !== null &&
      typeof metadata.json === "object" &&
      !Array.isArray(metadata.json);
    const queryBase = metadataQueryBase(document.pdpp_core_query_base, family.resource);
    const baseSeen = new Observation("Core query base in RFC 9728 metadata", true);
    let listing: Awaited<ReturnType<Observation["get"]>> | undefined;
    let listingInput: string | undefined;
    // Only the base record needs a grant and a listing. Keep a missing control local to that record.
    const sameOrigin = queryBase?.origin === new URL(family.resource).origin;
    if (decoded && queryBase && sameOrigin) {
      try {
        const grant = await grantOf(family, [{ name: names.primary, fields: ["id"], instanceIds: [instances.first] }]);
        listing = await baseSeen.get({ ...family, queryBase: queryBase.href.replace(TRAILING_SLASH, "") }, "/streams", {
          token: grant.token,
        });
      } catch (error) {
        if (!(isStop(error) || isStop(error))) {
          throw error;
        }
        listingInput = error.message;
      }
    }

    if (!decoded) {
      seen.expectResponse(
        metadata,
        false,
        "",
        "Protected-resource discovery returned a response without a metadata document.",
        "A protected-resource metadata reply"
      );
      return {
        byRecord: {
          "RS-16a": seen.outcome(),
          "8.L2044a": {
            outcome: "not-run",
            reason: reason.fixture(
              "decoded-metadata-document-naming-core",
              "A decoded metadata document naming the Core query base"
            ),
          },
          "8.L2054a": {
            outcome: "not-run",
            reason: reason.fixture(
              "decoded-metadata-document-naming-authorization",
              "A decoded metadata document naming the authorization servers"
            ),
          },
        },
      };
    }

    const issuerOutcome = observeIssuerInventory(family, seen, metadata).outcome();
    baseSeen.adopt(seen, metadata);
    baseSeen.expect(
      queryBase !== undefined,
      "Metadata supplied a well-formed Core query base.",
      "Metadata omitted the Core query base or supplied a malformed value.",
      [metadata]
    );
    if (listing) {
      baseSeen.expectResponse(
        listing,
        listing.status === 200 && dataOf(listing).some(({ name }) => name === names.primary),
        "The advertised query base listed the stream the fixture grant authorizes.",
        "The advertised query base does not serve the stream list at its Section 8 path.",
        "A Core stream list at the advertised query base"
      );
    } else if (queryBase) {
      baseSeen.unresolved(
        listingInput ?? "A target configuration approving the advertised query base origin for a fixture bearer"
      );
    }
    const attachesFreshness =
      listing !== undefined &&
      dataOf(listing).some((row) => row.name === names.primary && Object.hasOwn(row, "freshness"));
    seen.expect(
      hasCoreMetadataValues(document, family.resource) &&
        (!attachesFreshness || document.pdpp_freshness_granularity_seconds !== undefined),
      "The required metadata values matched Core and any observed freshness had a declared granularity.",
      "A required metadata value was invalid, or observed freshness had no declared granularity.",
      [metadata]
    );
    const baseOutcome = baseSeen.outcome();
    return {
      byRecord: {
        "RS-16a": joinOutcomes([seen.outcome(), baseOutcome, issuerOutcome]),
        "8.L2044a": baseOutcome,
        "8.L2054a": issuerOutcome,
      },
    };
  }
);

// The metadata's token kinds and its self-export flag are each held against what the resource server does: a
// client-token read through the client query endpoints, and an owner-token read of the same endpoint with no client
// grant. A kind the server was seen to accept must be listed; the flag must say whether the owner read was served.
function expectAdvertisedKind(
  seen: Observation,
  listed: readonly unknown[],
  kind: "client" | "owner",
  receipt: PdppResponse
) {
  seen.expect(
    listed.includes(kind),
    `The resource served a ${kind}-token request and advertised that kind.`,
    `The resource served a ${kind}-token request and omitted that kind from metadata.`,
    [receipt]
  );
}

const isAuthorizationRefusal = (reply: PdppResponse) => reply.status === 401 || reply.status === 403;

async function observeProfileTokenKinds(
  family: ResourcesFamily,
  seen: Observation,
  metadata: PdppResponse,
  listed: readonly unknown[]
) {
  const probes = family.profileTokenKindProbes;
  if (probes === undefined) {
    seen.unresolved("An independently provisioned inventory of profile token kinds for this resource");
    return;
  }
  const implemented = new Set<unknown>(probes.map(({ kind }) => kind));
  const advertised = listed.filter((kind) => kind !== "client" && kind !== "owner");
  seen.expect(
    advertised.every((kind) => implemented.has(kind)),
    "The metadata did not advertise any undeclared profile token kind.",
    "The metadata advertised a token kind not defined by any implemented profile.",
    [metadata]
  );
  for (const { kind, path, token } of probes) {
    // biome-ignore lint/performance/noAwaitInLoops: the two receipts are for this profile and use the same test resource.
    const denied = await seen.get(family, path);
    const served = await seen.get(family, path, { token });
    if (!isAuthorizationRefusal(denied) || served.status < 200 || served.status >= 300) {
      seen.unresolved("An observed successful read with a profile token on its protected endpoint");
      continue;
    }
    seen.expect(
      advertised.includes(kind),
      "The metadata advertised the profile token kind accepted on its protected endpoint.",
      "The metadata omitted a profile token kind accepted on its protected endpoint.",
      [metadata, denied, served]
    );
  }
}

const metadataTruth = defineCase(
  "metadata-token-kinds-and-self-export-match-reads",
  ["8.L2045a", "8.L2046a"],
  async (family) => {
    const { instances, streams: names } = family.fixture.cast;
    // Arrange the client grant before anything is judged, so a refused arrangement cannot discard a recorded violation.
    const path = `/streams/${names.primary}/records`;
    const grant = await grantOf(family, [{ name: names.primary, fields: ["id"], instanceIds: [instances.first] }]);
    const kinds = new Observation("pdpp_token_kinds_supported held against the token kinds the server accepts", true);
    const selfExport = new Observation(
      "pdpp_self_export_supported held against an owner-token read with no client grant",
      true
    );
    const metadata = await kinds.raw(family, protectedResourceMetadataUrl(family.resource));
    selfExport.adopt(kinds, metadata);
    const decoded =
      metadata.status === 200 &&
      metadata.json !== null &&
      typeof metadata.json === "object" &&
      !Array.isArray(metadata.json);
    if (!decoded) {
      for (const observer of [kinds, selfExport]) {
        observer.expectResponse(
          metadata,
          false,
          "",
          "Protected-resource discovery returned no metadata document.",
          "A protected-resource metadata reply"
        );
      }
      return { byRecord: { "8.L2045a": kinds.outcome(), "8.L2046a": selfExport.outcome() } };
    }
    const document = object(metadata.json);
    const listed = rows(document.pdpp_token_kinds_supported);
    kinds.expect(
      Array.isArray(document.pdpp_token_kinds_supported) &&
        listed.length > 0 &&
        listed.every((kind) => typeof kind === "string" && kind.trim().length > 0) &&
        new Set(listed).size === listed.length,
      "pdpp_token_kinds_supported is a non-empty list of kind names.",
      "pdpp_token_kinds_supported is not a non-empty list of kind names.",
      [metadata]
    );
    const flag = document.pdpp_self_export_supported;
    selfExport.expect(
      typeof flag === "boolean",
      "pdpp_self_export_supported is a boolean.",
      "pdpp_self_export_supported is missing or not a boolean.",
      [metadata]
    );

    // A client token reads through the client query endpoints, so the client kind must be listed.
    const client = await kinds.get(family, path, { token: grant.token, query: { limit: "1" } });
    if (isNonDecision(client.status)) {
      kinds.unresolved("a client-token read through the client query endpoints");
    } else if (decodedListReply(client)) {
      expectAdvertisedKind(kinds, listed, "client", client);
    } else {
      kinds.unresolved("a served client-token read through the client query endpoints");
    }

    await observeProfileTokenKinds(family, kinds, metadata, listed);

    // The owner token reads the same endpoint with no client grant.
    const { ownerToken } = family;
    if (ownerToken === undefined) {
      kinds.unresolved("an owner token for the store");
      selfExport.unresolved("an owner token for the store");
      return { byRecord: { "8.L2045a": kinds.outcome(), "8.L2046a": selfExport.outcome() } };
    }
    const owner = await selfExport.get(family, path, { token: ownerToken, query: { limit: "1" } });
    kinds.adopt(selfExport, owner);
    if (isNonDecision(owner.status)) {
      kinds.unresolved("an owner-token read through the client query endpoints");
      selfExport.unresolved("an owner-token read through the client query endpoints");
    } else if (decodedListReply(owner)) {
      expectAdvertisedKind(kinds, listed, "owner", owner);
      selfExport.expect(
        flag === true,
        "The owner token read through the client query endpoints with no grant, and self-export is declared.",
        "The owner token read through the client query endpoints with no grant, but pdpp_self_export_supported is not true.",
        [metadata, owner]
      );
    } else if (isAuthorizationRefusal(owner)) {
      selfExport.unresolved("An owner bearer independently authorized for this stream and read operation");
      // Self-export is optional, so use the owner-scoped stream listing as a separate witness.
      const ownerListing = await kinds.get(family, "/streams", { token: ownerToken });
      if (decodedStreamListReply(ownerListing)) {
        expectAdvertisedKind(kinds, listed, "owner", ownerListing);
      } else {
        kinds.unresolved("A recognized owner token on an owner-scoped route");
      }
    } else {
      // Only an authorization refusal answers whether the owner token may read here; another error does not.
      kinds.unresolved("an owner-token read served or refused for its authorization");
      selfExport.unresolved("an owner-token read served or refused for its authorization");
    }
    return { byRecord: { "8.L2045a": kinds.outcome(), "8.L2046a": selfExport.outcome() } };
  }
);
async function compareStreamCounts(
  family: ResourcesFamily,
  seen: Observation,
  bearer: string,
  expected: readonly string[],
  label: string
) {
  const listing = await seen.get(family, "/streams", {
    token: bearer,
    headers: { [RESOURCE_PROBE_HEADER]: "stream-count" },
  });
  const streamItems = dataOf(listing);
  const names = streamItems.map((row) => row.name).filter((name) => typeof name === "string");
  const listDecoded = decodedStreamListReply(listing);
  seen.expectDecision(
    resourceDecision(
      listing,
      () =>
        listDecoded &&
        names.length === streamItems.length &&
        new Set(names).size === names.length &&
        sameSet(names, expected) &&
        object(listing.json).object === "list",
      `a positive ${label} stream-list control before comparing record counts`,
      listDecoded
    ),
    `The ${label} listing names exactly the expected streams.`,
    `The ${label} listing disagrees with the authorized stream set.`
  );
  for (const name of expected) {
    const item = streamItems.find((row) => row.name === name);
    if (!item) {
      continue;
    }
    const count = item.record_count;
    if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      seen.expect(false, "", `The ${label} listing returned an invalid record count.`, [listing]);
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: retain the fixture order in the count evidence.
    const page = await seen.get(family, `/streams/${encodeURIComponent(name)}/records`, {
      token: bearer,
      query: { limit: "100" },
    });
    const pageBody = object(page.json);
    if (decodedListReply(page) && pageBody.has_more === true) {
      seen.unresolved(`the complete ${label} record list, not just its first page`);
      continue;
    }
    const complete = decodedListReply(page) && pageBody.has_more === false;
    seen.expectResponse(
      page,
      complete && dataOf(page).length === count,
      `The ${label} stream count matches the accessible records.`,
      `The ${label} stream count does not match the accessible records.`,
      `a deciding ${label} record list for the advertised stream`
    );
  }
}

const streamCountScopes = defineCase("stream-list-counts-match-token-scope", ["8.L2071a"], async (family) => {
  const seen = new Observation("Stream listing count and token scopes", true);
  const { instances, streams } = family.fixture.cast;
  const granted = await grantOf(family, [{ name: streams.primary, fields: ["id"], instanceIds: [instances.first] }]);
  await compareStreamCounts(family, seen, granted.token, [streams.primary], "client");
  const {
    ownerToken,
    fixture: { ownerStreams },
  } = family;
  if (!(ownerToken && ownerStreams)) {
    return seen.unobservable(
      reason.fixture(
        "owner-credential-independently-arranged-stream",
        "An owner credential and independently arranged stream inventory for its store"
      )
    );
  }
  await compareStreamCounts(family, seen, ownerToken, ownerStreams, "owner");
  return seen.outcome();
});

export function consentResourceNameState(body: Readonly<Record<string, unknown>>): "omitted" | "invalid" | "valid" {
  if (!Object.hasOwn(body, "resource_name")) {
    return "omitted";
  }
  const name = body.resource_name;
  return typeof name === "string" && name.trim().length > 0 && !CONTROL_CHARACTER.test(name) ? "valid" : "invalid";
}

// Core 2052: a resource server SHOULD publish resource_name (RFC 9728).
const consentResourceName = defineCase("metadata-publishes-consent-resource-name", ["8.L2052a"], async (family) => {
  const seen = new Observation("The consent-facing resource name in RFC 9728 metadata", true);
  const metadata = await seen.raw(family, protectedResourceMetadataUrl(family.resource));
  const body = object(metadata.json);
  if (metadata.status !== 200 || body.resource !== family.resource) {
    return seen.unobservable(
      reason.fixture(
        "decoded-rfc-9728-metadata-identifying",
        "Decoded RFC 9728 metadata identifying the tested resource"
      )
    );
  }
  // Core 2052 is a SHOULD: an omitted name is the departure the metadata answer itself shows. A failed expectation on this
  // record folds to a Warning, which never blocks a claim; no fixture is needed to observe it.
  const nameState = consentResourceNameState(body);
  seen.expect(
    nameState === "valid",
    "The resource metadata supplied a nonblank consent-facing name.",
    nameState === "omitted"
      ? "The resource metadata omitted the recommended resource_name member."
      : "The resource metadata published an unusable resource_name value.",
    [metadata]
  );
  return seen.outcome();
});

export const ACCESS_CASES: readonly FamilyCase<"resources">[] = [
  syntaxFirst,
  grantBeforeFields,
  streamBeforeFields,
  endpoints,
  streamCountScopes,
  enforcement,
  oneGrant,
  predicate,
  errors,
  ownerCurrentFieldError,
  clientFieldErrors,
  noFilters,
  unknownParameters,
  versioning,
  clientMetadata,
  ownerMetadata,
  clientMetadataScope,
  protectedMetadata,
  metadataMembers,
  metadataTruth,
  consentResourceName,
];
