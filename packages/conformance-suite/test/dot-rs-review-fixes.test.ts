// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type {
  IssuedGrant,
  ResourceReferenceFixture,
  SparseProjectionFixture,
  TargetAdapter,
} from "../src/harness/adapter.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import { makeContext } from "../src/harness/runner.ts";
import { allApplicableMustsTestedAndPassed } from "../src/report/result.ts";
import { RECORD_SYNC_CASES } from "../src/tests/record-sync.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { ACCESS_CASES } from "../src/tests/resource-family-access.ts";
import { Observation } from "../src/tests/resource-family-kit.ts";
import { legacyOutcomeName, legacyStop, runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const ORIGIN = "https://fixture.invalid";
const FAMILY = {
  resource: ORIGIN,
  queryBase: `${ORIGIN}/v1`,
  fixture: {
    cast: { instances: { first: "i-first" }, streams: { primary: "items", unrelated: "other" }, titles: {} },
  },
  grant: () => Promise.resolve({ token: "inert-fixture", issuedGrant: {} }),
} as unknown as ResourcesFamily;
const UNSUPPORTED_IDENTIFIER = /unsupported identifier/iu;
const VERSION_CASE = "RS-11a/version-selection-and-rejection";

function reply(status: number, json: unknown, version?: string): PdppResponse {
  const text = JSON.stringify(json);
  const headers = new Headers(version === undefined ? {} : { "PDPP-Version": version });
  return {
    status,
    json,
    text,
    headers,
    body: new TextEncoder().encode(text),
    evidence: { request: { method: "GET", url: ORIGIN, headers: {} }, response: { status, body: "{}", headers: {} } },
  };
}

async function records(caseId: string, family = FAMILY) {
  const candidate = ACCESS_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(candidate, caseId);
  const result = await candidate.run(family);
  assert.ok("byRecord" in result);
  return result.byRecord;
}

function versionFixture(t: TestContext, mode: "echo" | "selected" | "wrong-type") {
  // Match adoption of the synthetic reply without inventing an exchange.
  t.mock.method(Observation.prototype, "adopt", function (this: Observation) {
    this.cite("In-process deciding reply adopted from another observation");
  });
  t.mock.method(Observation.prototype, "raw", function (this: Observation) {
    this.cite("In-process metadata fixture");
    return Promise.resolve(reply(200, { pdpp_provider_connect_version: "0.1" }));
  });
  t.mock.method(
    Observation.prototype,
    "get",
    function (this: Observation, _family: ResourcesFamily, path: string, options?: Parameters<Observation["get"]>[2]) {
      this.cite("In-process decoded reply fixture");
      const version = options?.headers?.["PDPP-Version"];
      const query = options?.query;
      if (!path.endsWith("/records")) {
        return Promise.resolve(
          reply(403, { error: { code: "grant_stream_not_allowed", type: "permission_error" } }, "0.1")
        );
      }
      if (version === undefined || version === "0.1") {
        return Promise.resolve(
          reply(
            200,
            {
              object: "list",
              data: [],
              has_more: true,
              next_cursor: "first-page",
              next_changes_since: "closed-page",
            },
            "0.1"
          )
        );
      }
      if (!["0.1.0", "v0.1", "2026-04-06"].includes(version)) {
        return Promise.resolve(
          reply(400, { error: { code: "invalid_request", type: "invalid_request_error", param: "PDPP-Version" } })
        );
      }
      if (mode === "echo") {
        return Promise.resolve(reply(200, { kind: "ack" }, version));
      }
      if (mode === "selected") {
        return Promise.resolve(
          query?.cursor || query?.changes_since
            ? reply(400, { error: { code: "invalid_cursor", type: "invalid_request_error" } }, version)
            : reply(200, { object: "list", data: [], has_more: false }, version)
        );
      }
      return Promise.resolve(
        reply(400, { error: { code: "unsupported_version", type: "other", param: "PDPP-Version" } })
      );
    }
  );
}

test("an alternate version echo without a records reply fails version selection", async (t) => {
  versionFixture(t, "echo");
  const found = await records(VERSION_CASE);
  assert.equal(legacyOutcomeName(found["8.L2482e"]?.outcome), "fail");
  assert.equal(legacyOutcomeName(found["RS-11a"]?.outcome), "fail");
});

test("real alternate operations with bound continuation values do not need an invented refusal", async (t) => {
  versionFixture(t, "selected");
  const found = await records(VERSION_CASE);
  assert.equal(legacyOutcomeName(found["RS-11a"]?.outcome), "pass");
  assert.equal(legacyOutcomeName(found["8.17-18"]?.outcome), "pass");
  for (const id of ["8.L2417a", "8.L2417b", "8.L2417c"]) {
    const record = found[id];
    assert.ok(record);
    const view = legacyStop(record);
    assert.equal(legacyOutcomeName(view.outcome), "not-verified");
    assert.ok(view.outcome === "not-verified");
    assert.match(view.missingInput, UNSUPPORTED_IDENTIFIER);
  }
});

test("unsupported-version classification checks type without changing the independent field verdict", async (t) => {
  versionFixture(t, "wrong-type");
  const found = await records(VERSION_CASE);
  assert.equal(legacyOutcomeName(found["8.L2417a"]?.outcome), "fail");
  assert.equal(legacyOutcomeName(found["8.L2417b"]?.outcome), "pass");
});

test("well-formed advertised issuers cannot prove the complete independent issuer set", async (t) => {
  t.mock.method(Observation.prototype, "adopt", function (this: Observation) {
    this.cite("In-process discovery reply adopted from another observation");
  });
  t.mock.method(Observation.prototype, "raw", function (this: Observation) {
    this.cite("In-process discovery fixture");
    return Promise.resolve(reply(200, { resource: ORIGIN, authorization_servers: ["https://issuer.invalid"] }));
  });
  const id = "RS-16a/metadata-names-issuer-and-query-base";
  assert.equal(legacyOutcomeName((await records(id))["8.L2054a"]?.outcome), "not-verified");
  assert.equal(
    legacyOutcomeName(
      (await records(id, { ...FAMILY, authorizationServerInventory: ["https://issuer.invalid"] }))["8.L2054a"]?.outcome
    ),
    "pass"
  );
});

test("the complete pass gate does not turn a SHOULD observation into a missing MUST", () => {
  const base = {
    wholeRun: true,
    registeredIds: new Set(["checked"]),
    resultIds: ["checked"],
    incompleteMustClauses: [],
    failedMustClauses: [],
    section9Scenarios: [],
    unattributedMissingCaseIds: [],
  };
  assert.equal(allApplicableMustsTestedAndPassed({ ...base, applicableMusts: [{ outcome: "warning" }] }), true);
  for (const outcome of ["fail", "not-run", "inconclusive", "error"]) {
    assert.equal(allApplicableMustsTestedAndPassed({ ...base, applicableMusts: [{ outcome }] }), false);
  }
});

const GRANT: IssuedGrant = {
  accessToken: "",
  grantId: "fixture-grant",
  streams: [],
  rawGrant: { grant_id: "fixture-grant", streams: [{ name: "items", fields: ["id", "title", "note"] }] },
};
const SPARSE: SparseProjectionFixture = {
  stream: "items",
  record: { id: "item", instanceId: "instance", data: { id: "item", title: null, note: "note", inert: true } },
  grant: GRANT,
  requestedField: "title",
  omittedField: "note",
  requiredFields: ["id", "absent"],
  sync: {
    hiddenField: "inert",
    write: () => {
      throw new Error("Opening fixture never writes");
    },
  },
};

function noTransport(t: TestContext, answers: Response[]) {
  t.mock.method(globalThis, "fetch", () => {
    const answer = answers.shift();
    assert.ok(answer, "the in-process fixture has no further response");
    return Promise.resolve(answer);
  });
}

function syncReply(status: number, body: unknown) {
  return Response.json(body, { status, headers: { "PDPP-Version": "0.1" } });
}

function syncCase(prefix: string, suffix: string) {
  const found = RECORD_SYNC_CASES.find(({ caseId }) => caseId.startsWith(prefix) && caseId.endsWith(suffix));
  assert.ok(found);
  return found;
}

const sparseCases = [
  ["eligibility-uses-frozen-granted-fields", "sparse opening on independently stored fields"],
  ["stored-null-remains-null", "sparse opening on an explicitly stored null"],
] as const;

for (const [suffix, title] of sparseCases) {
  test(`${title} treats 429/503 as unobserved without forgiving a 410 beginning reply`, async (t) => {
    noTransport(t, [syncReply(429, {}), syncReply(503, {}), syncReply(410, { error: { code: "cursor_expired" } })]);
    const candidate = syncCase("RS-30/", suffix);
    const adapter = {
      baseUrl: ORIGIN,
      sparseProjectionFixture: () => Promise.resolve(SPARSE),
    } as unknown as TargetAdapter;
    const context = makeContext(adapter, []);
    assert.equal(legacyOutcomeName((await candidate.run(context)).outcome), "not-verified");
    assert.equal(legacyOutcomeName((await candidate.run(context)).outcome), "not-verified");
    assert.equal(legacyOutcomeName((await candidate.run(context)).outcome), "fail");
  });
}

function referenceFixture(t: TestContext, mode: "duplicate" | "restore-unobserved") {
  const target = { sourceId: `${ORIGIN}/inventory`, stream: "targets", recordId: "target", instanceId: "instance" };
  const targetRow = { id: target.recordId, instance_id: target.instanceId };
  const link = { source_id: target.sourceId, stream: target.stream };
  const row = (ref: object) => ({ id: "item", instance_id: "instance", data: { id: "item", ref } });
  const resolved = row({ ...link, record_id: target.recordId, instance_id: target.instanceId });
  const redacted = row({ ...link, redacted: true });
  const control = { id: "control", instance_id: "instance", data: { id: "control" } };
  const page = (checkpoint: string, data: readonly object[]) =>
    syncReply(200, { object: "list", has_more: false, next_changes_since: checkpoint, data });
  noTransport(t, [
    syncReply(200, targetRow),
    page("initial", [control, resolved]),
    page("unchanged", []),
    syncReply(200, { object: "list", has_more: true, next_cursor: "next", data: [control] }),
    syncReply(404, {}),
    page("continued", [redacted]),
    page("changed", mode === "duplicate" ? [redacted, resolved] : [redacted]),
    mode === "restore-unobserved" ? syncReply(503, {}) : syncReply(200, targetRow),
    page("replayed", [resolved]),
  ]);
  const fixture: ResourceReferenceFixture = {
    allowed: { grant: GRANT, referringInstanceId: "instance" },
    referring: { stream: "items", id: "item", field: "ref" },
    restricted: [],
    sync: { deleteTarget: () => Promise.resolve(true), restoreTarget: () => Promise.resolve(true) },
    target,
  };
  const adapter = {
    baseUrl: ORIGIN,
    resourceReferenceFixture: () => Promise.resolve(fixture),
  } as unknown as TargetAdapter;
  return syncCase("RS-23/", "target-deletion").run(makeContext(adapter, []));
}

test("duplicate inert identity rows cannot produce a pass on the changed page", async (t) => {
  assert.equal(legacyOutcomeName((await referenceFixture(t, "duplicate")).outcome), "fail");
});

test("a transient response while reading the restored fixture target leaves the check unverified", async (t) => {
  assert.equal(legacyOutcomeName((await referenceFixture(t, "restore-unobserved")).outcome), "not-verified");
});

test("an empty optional freshness list is not a client metadata failure", async (t) => {
  const first = ["id", "title", "created_at"];
  const second = ["id", "title"];
  const sorted = [first, second];
  t.mock.method(Observation.prototype, "adopt", function (this: Observation) {
    this.cite("In-process metadata reply adopted for freshness");
  });
  t.mock.method(Observation.prototype, "get", function (this: Observation) {
    this.cite("In-process client metadata fixture");
    const fields = sorted.shift();
    assert.ok(fields);
    return Promise.resolve(
      reply(200, {
        object: "stream_metadata",
        name: "items",
        schema: { properties: Object.fromEntries(fields.map((field) => [field, {}])) },
        ...(fields.includes("created_at") && { sort_field: "created_at" }),
        freshness: [],
      })
    );
  });
  // The metadata is judged against the grant as issued, so the fixture reports each issued stream with its fields and
  // the frozen sort field only when created_at is granted.
  const issuing = {
    ...FAMILY,
    grant: (streams: readonly { name: string; fields: readonly string[] }[]) =>
      Promise.resolve({
        token: "inert-fixture",
        grantId: "fixture-grant",
        issuedGrant: {
          grant_id: "fixture-grant",
          streams: streams.map(({ name, fields }) => ({
            name,
            fields,
            ...(fields.includes("created_at") && { sort_field: "created_at" }),
          })),
        },
      }),
  } as unknown as ResourcesFamily;
  const found = await records("RS-15a/client-stream-metadata-is-a-grant-projection", issuing);
  assert.equal(legacyOutcomeName(found["8.L2110f"]?.outcome), "pass");
});

// A withheld field named in any schema member (required, definitions, dependentRequired) is a leak as much as one in properties.
for (const [label, extra, leaks] of [
  ["clean", {}, false],
  ["required", { required: ["id", "created_at"] }, true],
  ["definitions", { definitions: { hidden: { properties: { created_at: {} } } } }, true],
  ["dependentRequired", { dependentRequired: { id: ["created_at"] } }, true],
  ["required of granted fields only", { required: ["id"] }, false],
] as const) {
  test(`client metadata that names a withheld field in schema ${label} ${leaks ? "fails" : "passes"} the closed projection`, async (t) => {
    const grants = [["id", "title"]];
    t.mock.method(Observation.prototype, "adopt", function (this: Observation) {
      this.cite("In-process metadata reply adopted for freshness");
    });
    t.mock.method(Observation.prototype, "get", function (this: Observation) {
      this.cite("In-process client metadata fixture");
      const fields = grants[0] ?? [];
      return Promise.resolve(
        reply(200, {
          object: "stream_metadata",
          name: "items",
          schema: { properties: Object.fromEntries(fields.map((field) => [field, {}])), ...extra },
          freshness: [],
        })
      );
    });
    const issuing = {
      ...FAMILY,
      grant: (streams: readonly { name: string; fields: readonly string[] }[]) =>
        Promise.resolve({
          token: "inert-fixture",
          grantId: "fixture-grant",
          issuedGrant: {
            grant_id: "fixture-grant",
            streams: streams.map(({ name }) => ({ name, fields: ["id", "title"] })),
          },
        }),
    } as unknown as ResourcesFamily;
    const found = await records("RS-15a/client-stream-metadata-is-a-grant-projection", issuing);
    assert.equal(
      legacyOutcomeName(found["8.L2110a"]?.outcome),
      leaks ? "fail" : "pass",
      JSON.stringify(found["8.L2110a"])
    );
  });
}

// RS-9a: Core 2234 rejects every client-token filter. A rejection only counts beside a list the same grant is served.
const LIST = {
  object: "list",
  data: [{ object: "record", id: "r1", data: { id: "r1", title: "t" } }],
  has_more: false,
};
const INVALID_REQUEST = { error: { code: "invalid_request", message: "filters are not supported" } };

function filterFixture(
  t: TestContext,
  answer: (filters: readonly string[]) => PdppResponse,
  asked: string[] = []
): void {
  t.mock.method(Observation.prototype, "adopt", function (this: Observation) {
    this.cite("In-process reply adopted");
  });
  t.mock.method(
    Observation.prototype,
    "get",
    function (this: Observation, _family: ResourcesFamily, _path: string, options?: Parameters<Observation["get"]>[2]) {
      this.cite("In-process list fixture");
      const filters = Object.keys(options?.query ?? {}).filter((name) => name.startsWith("filter["));
      asked.push(...filters);
      return Promise.resolve(answer(filters));
    }
  );
}

async function rs9a(): Promise<string | undefined> {
  const testCase = RESOURCE_CASES.find((entry) => entry.caseId === "RS-9a/filter-rejected-before-declaration");
  assert.ok(testCase);
  const results = await runLegacyFamilyAssertions(testCase, { families: { resources: FAMILY } });
  const result = results.find((entry) => entry.caseId.endsWith("@RS-9a"));
  assert.ok(result, JSON.stringify(results));
  return legacyOutcomeName(result.outcome);
}

test("RS-9a passes a product that rejects every client filter beside a served control list, and probes declared fields", async (t) => {
  const asked: string[] = [];
  filterFixture(t, (filters) => (filters.length ? reply(400, INVALID_REQUEST) : reply(200, LIST)), asked);
  assert.equal(await rs9a(), "pass");
  assert.ok(asked.includes("filter[title]") && asked.includes("filter[id][gte]"), asked.join(","));
});

test("RS-9a fails a product that serves filters on a declared field and rejects only unknown fields", async (t) => {
  filterFixture(t, (filters) =>
    filters.some((name) => name.includes("no_such_field")) ? reply(400, INVALID_REQUEST) : reply(200, LIST)
  );
  assert.equal(await rs9a(), "fail");
});

test("RS-9a is not a pass when the product rejects every list request, filtered or not", async (t) => {
  filterFixture(t, () => reply(400, INVALID_REQUEST));
  assert.notEqual(await rs9a(), "pass");
});

// Core 2234 covers every client-token request carrying a filter. A product that refuses the plain list but serves
// the sync shape or a single-record read with a filter must fail; on the base case, which probes only the plain
// list, this product passed.
function filterPathFixture(
  t: TestContext,
  answer: (path: string, query: Record<string, string | undefined>) => PdppResponse
): void {
  t.mock.method(Observation.prototype, "adopt", function (this: Observation) {
    this.cite("In-process reply adopted");
  });
  t.mock.method(
    Observation.prototype,
    "get",
    function (
      this: Observation,
      _family: ResourcesFamily,
      path: string,
      options?: Parameters<Observation["get"]>[2]
    ) {
      this.cite("In-process path fixture");
      return Promise.resolve(answer(path, { ...(options?.query ?? {}) }));
    }
  );
}

test("RS-9a fails a product that serves filters on the sync shape and single-record reads", async (t) => {
  filterPathFixture(t, (path, query) => {
    const filtered = Object.keys(query).some((name) => name.startsWith("filter["));
    if (!filtered) {
      return reply(200, LIST);
    }
    const refused =
      query.fields !== undefined || (path.endsWith("/records") && query.changes_since === undefined);
    return refused ? reply(400, INVALID_REQUEST) : reply(200, LIST);
  });
  assert.equal(await rs9a(), "fail");
});

test("RS-9a fails a product that answers unknown_field beside a filter, showing the declaration was read first", async (t) => {
  filterPathFixture(t, (_path, query) => {
    if (query.fields === "no_such_field") {
      return reply(400, { error: { code: "unknown_field", message: "no such field" } });
    }
    return Object.keys(query).some((name) => name.startsWith("filter["))
      ? reply(400, INVALID_REQUEST)
      : reply(200, LIST);
  });
  assert.equal(await rs9a(), "fail");
});

// RS-9a-lookup-order (Core 2587): the client filter refusal comes before the declaration lookup. The case withdraws the
// stream's declaration through the family control; a granted read without a filter then fails on that lookup, and each
// filtered request must keep its 400 invalid_request refusal.
const LISTED = {
  object: "list",
  data: [{ object: "record", id: "r1", instance_id: "i-first", data: { id: "r1", title: "t" } }],
  has_more: false,
};
const STREAM_GONE = { error: { code: "not_found", message: "Stream 'items' not found" } };

async function lookupOrder(t: TestContext, declarationFirst: boolean): Promise<string | undefined> {
  let withdrawn = false;
  const calls: boolean[] = [];
  filterPathFixture(t, (_path, query) => {
    const filtered = Object.keys(query).some((name) => name.startsWith("filter["));
    if (withdrawn && (!filtered || declarationFirst)) {
      return reply(404, STREAM_GONE);
    }
    return filtered ? reply(400, INVALID_REQUEST) : reply(200, LISTED);
  });
  const family = {
    ...FAMILY,
    withdrawStream: (_stream: string, gone: boolean) => {
      calls.push(gone);
      withdrawn = gone;
      return Promise.resolve(gone ? ["other"] : ["items", "other"]);
    },
  } as unknown as ResourcesFamily;
  const found = await records("RS-9a/filter-rejected-before-declaration", family);
  assert.deepEqual(calls, [true, false], "the declaration is withdrawn once and restored");
  assert.equal(withdrawn, false);
  return legacyOutcomeName(found["RS-9a-lookup-order"]?.outcome);
}

test("RS-9a-lookup-order passes a product whose filter refusal is unchanged with the stream declaration withdrawn", async (t) => {
  assert.equal(await lookupOrder(t, false), "pass");
});

test("RS-9a-lookup-order fails a product that answers the withdrawn declaration before refusing the filter", async (t) => {
  assert.equal(await lookupOrder(t, true), "fail");
});
