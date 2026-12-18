// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import type { PdppResponse } from "../harness/http.ts";
import { request } from "../harness/http.ts";
import type { Evidence } from "../report/result.ts";

export const CLIENT_FILTER_CANDIDATE = {
  status: "UNADOPTED",
  proposal: "PDP-Connect/pdpp#478",
  grantVersion: "0.2.0",
  httpVersion: "0.1",
} as const;

export const CLIENT_FILTER_FIELDS = {
  amount: { type: "number", range: ["gte"] },
  day: { type: "date", range: ["lt"] },
  id: { type: "string", range: [] },
  label: { type: "string", range: [] },
  open: { type: "boolean", range: [] },
  quantity: { type: "integer", range: ["gt"] },
  stamp: { type: "date-time", range: ["gte"] },
} as const;

/**
 * A fresh, provisioned fixture as described in the suite README. Grant
 * issuance must return the target's original grant artifact.
 */
export interface ClientFilterCandidateTarget {
  baseUrl: string;
  changeDeclaration: () => Promise<void>;
  changeFilterMembership: () => Promise<void>;
  instanceId: string;
  issueGrant: (requestedVersion?: "0.1.0" | "0.2.0") => Promise<{ token: string; grant: unknown }>;
  issueGrantWithLegacyRs?: () => Promise<{ grant: unknown }>;
  stream: string;
  streamPath: string;
}

type Query = readonly (readonly [string, string])[];
type Read = (query?: Query) => Promise<PdppResponse>;
type ReadWithToken = (token: string, path?: string) => Read;

const LABEL = ["filter[label]", "Café + tea"] as const;
const AMOUNT = ["filter[amount][gte]", "9007199254740993"] as const;
const DATE = ["filter[day][lt]", "2026-01-04"] as const;
const WIDE_TIME = ["filter[stamp][gte]", "2025-12-01T00:00:00Z"] as const;
const FIELDS = ["fields", "id"] as const;
const ASC = ["order", "asc"] as const;
const MATCHES = ["a", "d"];
const VISIBLE = ["a", "b", "c", "d", "e", "f", "g", "h"];

function record(value: unknown): Record<string, unknown> {
  assert.ok(typeof value === "object" && value !== null && !Array.isArray(value), "Expected a JSON object");
  return value as Record<string, unknown>;
}

function expectGrant(target: ClientFilterCandidateTarget, artifact: unknown, version: "0.1.0" | "0.2.0"): void {
  const grant = record(artifact);
  assert.equal(grant.version, version, "Issued grant schema version");
  assert.ok(Array.isArray(grant.streams), "Missing issued stream grants");
  const stream = grant.streams.map(record).find(({ name }) => name === target.stream);
  assert.ok(stream, "Missing issued fixture stream");
  assert.ok(Array.isArray(stream.fields), "Missing granted fields");
  assert.deepEqual(new Set(stream.fields), new Set([...Object.keys(CLIENT_FILTER_FIELDS), "tags"]));
  assert.deepEqual(stream.instance_ids, [target.instanceId], "Fixture grant instance scope");
  assert.ok(Array.isArray(stream.resources), "Missing fixture grant resource scope");
  assert.deepEqual(new Set(stream.resources), new Set(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]));
  assert.deepEqual(
    stream.time_constraint,
    {
      field: "stamp",
      since: "2026-01-01T00:00:00Z",
      type: "date-time",
    },
    "Fixture grant time scope"
  );
  if (version === "0.2.0") {
    assert.deepEqual(stream.filter_fields, CLIENT_FILTER_FIELDS, "Frozen filter entries from the retained declaration");
  } else {
    assert.ok(!Object.hasOwn(stream, "filter_fields"), "A 0.1.0 grant must omit filter_fields");
  }
}

function expectList(response: PdppResponse, ids: readonly string[], hasMore = false) {
  assert.equal(response.status, 200, "Record list HTTP status");
  const body = record(response.json);
  assert.equal(body.object, "list");
  assert.equal(body.has_more, hasMore);
  assert.ok(Array.isArray(body.data), "Expected a record list");
  const rows = body.data.map(record);
  assert.deepEqual(
    rows.map(({ id }) => id),
    ids,
    "Record list identities"
  );
  return { body, rows };
}

function expectError(response: PdppResponse, status: number, code: string, param?: string) {
  assert.equal(response.status, status, "Filter error HTTP status");
  const body = record(response.json);
  const error = record(body.error);
  assert.equal(error.code, code);
  assert.equal(error.type, status === 403 ? "permission_error" : "invalid_request_error");
  if (param) {
    assert.equal(error.param, param, "First rejected parameter");
  }
  assert.ok(!Object.hasOwn(body, "data"), "An error must not disclose records");
  return body;
}

function opaqueToken(value: unknown): string {
  assert.ok(typeof value === "string" && value.length > 0, "Expected a continuation token");
  return value;
}

interface CandidateCaseResult {
  detail?: string;
  evidence: Evidence[];
  id: string;
  outcome: "pass" | "fail" | "skip";
}

/**
 * Run only the #478 candidate clauses in Sections 4, 6–9. This report does
 * not feed the Core requirement matrix. A caller should require every
 * result to pass before claiming these cases were demonstrated.
 */
export async function runClientFilterCandidate(target: ClientFilterCandidateTarget) {
  const cases: CandidateCaseResult[] = [];

  async function run(id: string, check: (read: ReadWithToken) => Promise<void>) {
    const evidence: Evidence[] = [];
    const read: ReadWithToken =
      (token, path = `${target.streamPath}/records`) =>
      async (query = [ASC]) => {
        const params = new URLSearchParams(query.map(([key, value]) => [key, value]));
        const response = await request(target.baseUrl, `${path}?${params}`, {
          headers: { "PDPP-Version": CLIENT_FILTER_CANDIDATE.httpVersion },
          token,
        });
        evidence.push(response.evidence);
        return response;
      };
    try {
      await check(read);
      cases.push({ id, outcome: "pass", evidence });
    } catch (error) {
      cases.push({ id, outcome: "fail", detail: error instanceof Error ? error.message : String(error), evidence });
    }
  }

  for (const requestedVersion of [undefined, "0.1.0"] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: fixture grants are issued and exercised sequentially.
    await run(requestedVersion ? "as/explicit-legacy" : "as/default-legacy", async (read) => {
      const { token, grant } = await target.issueGrant(requestedVersion);
      expectGrant(target, grant, "0.1.0");
      const list = read(token);
      expectList(await list(), VISIBLE);
      expectError(await list([LABEL]), 400, "invalid_request");
      expectError(await list([AMOUNT]), 400, "invalid_request");
    });
  }

  if (target.issueGrantWithLegacyRs) {
    const { issueGrantWithLegacyRs } = target;
    await run("as/fallback-with-legacy-rs", async () => {
      const { grant } = await issueGrantWithLegacyRs();
      const artifact = record(grant);
      assert.equal(artifact.version, "0.1.0", "Grant issued with a legacy resource server");
      assert.ok(Array.isArray(artifact.streams) && artifact.streams.length > 0, "Missing issued stream grants");
      assert.ok(artifact.streams.map(record).every((stream) => !Object.hasOwn(stream, "filter_fields")));
    });
  } else {
    cases.push({
      id: "as/fallback-with-legacy-rs",
      outcome: "skip",
      detail: "Adapter did not arrange issuance with a resource server that lacks client filters",
      evidence: [],
    });
  }

  let candidateToken: string | undefined;
  await run("as/opt-in-and-freeze", async () => {
    const { token, grant } = await target.issueGrant("0.2.0");
    expectGrant(target, grant, "0.2.0");
    assert.ok(token.length > 0, "Missing issued access token");
    candidateToken = token;
  });

  async function runCandidate(id: string, check: (list: Read, metadata: Read) => Promise<void>) {
    const token = candidateToken;
    if (token === undefined) {
      cases.push({ id, outcome: "skip", detail: "Candidate grant issuance failed", evidence: [] });
      return;
    }
    await run(id, (read) => check(read(token), read(token, target.streamPath)));
  }

  await runCandidate("rs/typed-intersection-and-projection", async (list) => {
    expectList(await list(), VISIBLE);
    const { rows } = expectList(await list([ASC, LABEL, AMOUNT, DATE, WIDE_TIME, FIELDS]), MATCHES);
    assert.deepEqual(
      rows.map(({ data }) => data),
      [{ id: "a" }, { id: "d" }]
    );
    expectList(await list([ASC, ["filter[amount]", "9007199254740993"]]), ["a", "c", "d"]);
    expectList(await list([ASC, ["filter[open]", "false"]]), ["c"]);
    expectList(await list([ASC, ["filter[quantity][gt]", "1e0"]]), ["a", "d"]);
    expectList(await list([ASC, ["filter[stamp]", "2026-01-01T19:00:00-05:00"]]), ["a"]);
    expectList(await list([ASC, [LABEL[0], "Cafe\u0301 + tea"]]), ["b"]);
  });

  await runCandidate("rs/error-order", async (list) => {
    expectList(await list([ASC, LABEL, AMOUNT, DATE]), MATCHES);
    const invalidBoolean = ["filter[open]", "False"] as const;
    const ungranted = ["filter[hidden]", "x"] as const;
    expectError(
      await list([invalidBoolean, ungranted, ["filter[unknown]", "x"]]),
      403,
      "field_not_granted",
      ungranted[0]
    );
    expectError(await list([ungranted, ["fields", "id,private"]]), 403, "field_not_granted", "fields");
    for (const filter of [
      ["filter[tags]", "x"],
      ["filter[amount][lt]", "9007199254740993"],
      ["filter[quantity]", "1.2"],
      ["filter[day]", "2026-02-30"],
      invalidBoolean,
    ] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: issue the malformed requests one at a time.
      expectError(await list([filter, ["filter[quantity]", "01"]]), 400, "invalid_request", filter[0]);
    }
    expectError(await list([LABEL, LABEL]), 400, "invalid_request", LABEL[0]);
    expectError(await list([AMOUNT, AMOUNT]), 400, "invalid_request", AMOUNT[0]);
    expectError(await list([LABEL, ["filter[quantity]", "01"], LABEL]), 400, "invalid_request", "filter[quantity]");
  });

  await runCandidate("rs/cursor-context", async (list) => {
    const limit = ["limit", "1"] as const;
    const { body } = expectList(await list([ASC, LABEL, AMOUNT, DATE, limit]), ["a"], true);
    const cursor = ["cursor", opaqueToken(body.next_cursor)] as const;
    expectList(await list([ASC, DATE, AMOUNT, LABEL, limit, cursor]), ["d"]);
    expectError(await list([ASC, LABEL, AMOUNT, limit, cursor]), 400, "invalid_cursor");
    expectError(
      await list([ASC, LABEL, [AMOUNT[0], "9007199254740993e0"], DATE, limit, cursor]),
      400,
      "invalid_cursor"
    );
  });

  await runCandidate("rs/frozen-after-declaration-change", async (list, readMetadata) => {
    const ungranted = ["filter[hidden]", "x"] as const;
    const before = expectError(await list([ungranted]), 403, "field_not_granted", ungranted[0]);
    await target.changeDeclaration();
    expectList(await list([ASC, LABEL, AMOUNT, DATE]), MATCHES);
    expectError(await list([["filter[amount][lt]", "9007199254740993"]]), 400, "invalid_request", "filter[amount][lt]");
    const after = expectError(await list([ungranted]), 403, "field_not_granted", ungranted[0]);
    assert.deepEqual(after, before, "Ungranted filter errors must be independent of the current schema");

    const metadata = await readMetadata([]);
    assert.equal(metadata.status, 200);
    const body = record(metadata.json);
    assert.deepEqual(body.filter_fields, CLIENT_FILTER_FIELDS);
    assert.ok(!Object.hasOwn(body, "query"), "Client metadata must omit current filter capabilities");
  });

  await runCandidate("rs/change-feed-context-and-membership", async (list) => {
    const beginning = [LABEL, AMOUNT, DATE, ["changes_since", "beginning"]] as const;
    expectList(await list(beginning), ["d", "a"]);
    const first = expectList(await list([ASC, ...beginning]), MATCHES);
    const since = ["changes_since", opaqueToken(first.body.next_changes_since)] as const;
    expectError(await list([LABEL, AMOUNT, DATE, since]), 400, "invalid_cursor");
    expectError(await list([ASC, LABEL, [AMOUNT[0], "9007199254740993e0"], DATE, since]), 400, "invalid_cursor");
    await target.changeFilterMembership();
    const { body, rows } = expectList(await list([ASC, DATE, AMOUNT, LABEL, since]), ["a", "c"]);
    assert.deepEqual(rows[0], {
      deleted: true,
      id: "a",
      instance_id: target.instanceId,
      object: "record",
      stream: target.stream,
    });
    assert.deepEqual(record(rows[1]?.data).label, LABEL[1], "Filter entrant must carry the new record data");
    opaqueToken(body.next_changes_since);
  });

  return { candidate: CLIENT_FILTER_CANDIDATE, cases };
}
