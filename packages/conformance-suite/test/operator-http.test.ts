// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import type { IssuedGrant, SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import type { ApprovedGrantTerms } from "../src/harness/approved-grant-terms.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import type { OperatorHttpFixture, OperatorRead } from "../src/harness/operator-http.ts";
import { makeContext, runCase, runCases } from "../src/harness/runner.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import { buildReport } from "../src/report/result.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { ALL_CASES } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { OPERATOR_HTTP_CASES } from "../src/tests/operator-http.ts";
import { outcomeForRecord } from "./fixtures/legacy-record-outcomes.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const ROWS = [{ id: "row", instance_id: "instance-a", data: { title: "Permitted" } }];
const LIST = { object: "list", data: ROWS, has_more: false };
const TIME_WINDOW_CASE = "ordinary-date-time-window-selects-exact-record-list-membership";
const OWNER_SORT_CASE = "owner-list-uses-current-cursor-field";
const FRESHNESS_PAGE_CASE = "freshness-covers-instances-absent-from-record-pages";
const FRESHNESS_PAGE_MEMBERSHIP_CASE = "freshness-page-membership-matches-frozen-grant";
const COLLECTED = { instance_id: "instance-a", last_success_at: "2026-01-01T02:00:00Z" };
const NEVER_COLLECTED = { instance_id: "instance-b", last_success_at: null };
const FRESHNESS_SCOPE = { grantId: "freshness-client-grant", stream: "items" };
const POPULATED_FRESHNESS_PAGE = {
  ...LIST,
  url: "/v1/streams/items/records",
  data: ROWS.map((row) => ({ ...row, stream: FRESHNESS_SCOPE.stream })),
};
const EMPTY_SYNC_PAGE = { ...POPULATED_FRESHNESS_PAGE, data: [], next_changes_since: "current-checkpoint" };
const CORE_TYPES = ["https://pdpp.dev/data-access", "https://pdpp.dev/grant-lifecycle"];
const GRANT = {
  version: "0.1.0",
  grant_id: "issued",
  issued_at: "2026-01-01T00:00:00Z",
  source: { kind: "connector", id: "https://fixture.invalid/source" },
  source_declaration: { version: "declaration-v7" },
  subject: { id: "pairwise" },
  client: { client_id: "fixture-client" },
  purpose_code: "https://pdpp.dev/purpose/personalization",
  access_mode: "continuous",
  streams: [{ name: "items", fields: ["title"], required_fields: [], instance_ids: ["instance-a"] }],
};
const TRAINING = "https://pdpp.dev/processing/ai_training";
const APPROVED: ApprovedGrantTerms = {
  accessMode: "continuous",
  purposeCode: "https://pdpp.dev/purpose/personalization",
  processingPermissions: [],
  streams: [{ name: "items", fields: ["title"], requiredFields: [], instanceIds: ["instance-a"] }],
};
const APPROVED_TRAINING: ApprovedGrantTerms = {
  ...APPROVED,
  expiresAt: "2027-01-01T00:00:00Z",
  processingPermissions: [TRAINING],
};
const TRAINING_GRANT = {
  ...GRANT,
  grant_id: "issued-training",
  expires_at: "2027-01-01T00:00:00Z",
  processing_permissions: [TRAINING],
};
const STREAM: SeededStream = {
  name: "items",
  fields: ["title"],
  primaryKey: ["id"],
  recordCount: 1,
  semantics: "append_only",
};
// A sync session needs a stream with changes_since, so the live freshness page case reads this one.
const MUTABLE_STREAM: SeededStream = { ...STREAM, semantics: "mutable_state" };

// The request the synthetic adapter records for each read: the route and the names of the headers it sent.
const LIST_REQUEST = {
  method: "GET",
  url: "https://fixture.invalid/v1/streams/items/records",
  headerNames: ["authorization", "pdpp-version"],
};

const LIST_SCOPE = { grantId: "issued-grant", stream: "items" };

function observed(body: unknown, version?: string, headers: OperatorRead["response"]["headers"] = []): OperatorRead {
  return {
    request: LIST_REQUEST,
    clientRecordScope: LIST_SCOPE,
    ...(version === undefined ? {} : { requestedVersion: version }),
    response: { status: 200, headers: [["PDPP-Version", version ?? "0.1"], ...headers], trailers: [], body },
  };
}

function withFreshness(success: string | null) {
  return observed(
    {
      ...LIST,
      freshness: [
        { instance_id: "instance-a", last_success_at: success },
        { instance_id: "instance-b", last_success_at: null },
      ],
    },
    "0.1"
  );
}

function fixture(): OperatorHttpFixture {
  const pinned = observed(LIST, "0.1");
  const page = { ...LIST, has_more: true, next_cursor: "ordinary-page" };
  const continuation = { cursor: "ordinary-page" };
  const continuationRequest = { ...LIST_REQUEST, url: `${LIST_REQUEST.url}?${new URLSearchParams(continuation)}` };
  return {
    incompatibleList: {
      core: pinned,
      other: observed({ items: ROWS }, "fixture-v2"),
      otherVersion: "fixture-v2",
      otherBody: { items: ROWS },
      coreRows: ROWS,
    },
    cache: {
      first: observed(LIST, "0.1", [
        ["Vary", "Accept, PDPP-Version"],
        ["Cache-Control", "private, max-age=30"],
      ]),
      other: observed({ ...LIST, representation: "other" }, "fixture-v2", [
        ["Vary", "*"],
        ["Cache-Control", "private, max-age=30"],
      ]),
    },
    cursor: {
      first: observed(page, "0.1"),
      original: { ...pinned, request: continuationRequest, query: continuation, clientRecordScope: LIST_SCOPE },
      otherContractControl: observed(LIST, "fixture-v2"),
      otherContractContinuation: {
        request: continuationRequest,
        clientRecordScope: LIST_SCOPE,
        requestedVersion: "fixture-v2",
        query: continuation,
        response: {
          status: 400,
          headers: [["PDPP-Version", "fixture-v2"]],
          body: { error: { code: "invalid_cursor" } },
        },
      },
    },
    projection: { explicit: pinned, implicit: observed(LIST), rows: ROWS },
    extensionIssuance: {
      extension: "https://fixture.invalid/profile/search",
      grants: [
        { approved: APPROVED, issuedGrant: GRANT },
        { approved: APPROVED_TRAINING, issuedGrant: TRAINING_GRANT },
      ],
    },
    extension: {
      approvedRows: ROWS,
      control: pinned,
      extended: observed({ ...LIST, extra_member: true }, "0.1"),
      member: "extra_member",
    },
    separatedRead: {
      calls: [{ operation: "introspection", authenticatedAsResourceServer: true, status: 200 }],
      read: {
        contract: "0.1",
        selection: { stream: "items" },
        introspection: { status: 200, body: { active: true, pdpp_token_kind: "client" } },
        result: { status: 200, body: LIST },
      },
    },
    freshness: {
      before: withFreshness(null),
      afterExcluded: withFreshness(null),
      afterIncluded: withFreshness("2026-01-01T02:00:00.000Z"),
      completion: "2026-01-01T02:17:00Z",
      observedAt: "2026-01-01T04:00:00Z",
      granularity: 3600,
      instances: ["instance-a", "instance-b"],
      updatedInstance: "instance-a",
      protectedMetadata: {
        request: {
          method: "GET",
          url: "https://fixture.invalid/.well-known/oauth-protected-resource",
          headerNames: [],
        },
        status: 200,
        headers: [],
        body: { pdpp_freshness_granularity_seconds: 3600 },
      },
    },
    freshnessPageCoverage: {
      scope: FRESHNESS_SCOPE,
      // The synthetic grant and provisioning history provide these handles independently of the wire captures.
      instances: ["instance-a", "instance-b"],
      collectedInstance: "instance-a",
      neverCollectedInstance: "instance-b",
      populated: {
        ...observed({ ...POPULATED_FRESHNESS_PAGE, freshness: [COLLECTED, NEVER_COLLECTED] }),
        clientRecordScope: FRESHNESS_SCOPE,
      },
      empty: {
        ...observed({ ...EMPTY_SYNC_PAGE, freshness: [NEVER_COLLECTED, COLLECTED] }),
        query: { changes_since: "current-checkpoint" },
        clientRecordScope: FRESHNESS_SCOPE,
      },
    },
    freshnessSnapshot: {
      first: {
        ...withFreshness(null),
        clientRecordScope: FRESHNESS_SCOPE,
        query: { changes_since: "beginning" },
        response: {
          ...withFreshness(null).response,
          body: {
            ...LIST,
            freshness: [
              { instance_id: "instance-a", last_success_at: null },
              { instance_id: "instance-b", last_success_at: null },
            ],
            has_more: true,
            next_cursor: "freshness-continued",
          },
        },
      },
      continuation: {
        ...withFreshness(null),
        clientRecordScope: FRESHNESS_SCOPE,
        query: { cursor: "freshness-continued" },
        response: {
          ...withFreshness(null).response,
          body: {
            ...LIST,
            freshness: [
              { instance_id: "instance-a", last_success_at: null },
              { instance_id: "instance-b", last_success_at: null },
            ],
          },
        },
      },
      newSession: {
        ...withFreshness("2026-01-01T02:00:00Z"),
        clientRecordScope: FRESHNESS_SCOPE,
        query: { changes_since: "beginning" },
      },
    },
    retainedGrant: {
      currentDeclarationRevision: "declaration-v9",
      issuedGrant: GRANT,
      resolvedGrant: GRANT,
      read: pinned,
      rows: ROWS,
    },
  };
}

function caseFor(slug: string) {
  const candidate = OPERATOR_HTTP_CASES.find((item) => item.caseId.endsWith(`/${slug}`));
  assert.ok(candidate, slug);
  return candidate;
}

function adapterWith(observation: OperatorHttpFixture, properties: Partial<TargetAdapter> = {}): TargetAdapter {
  const target = new SelfTestAdapter();
  return Object.defineProperties(
    target,
    Object.getOwnPropertyDescriptors({
      capabilities: { ...target.capabilities, separatedDeployment: true },
      operatorHttpFixture: () => Promise.resolve(observation),
      ...properties,
    })
  );
}

type Fault = (value: OperatorHttpFixture) => OperatorHttpFixture;
const FAULTS: Readonly<Record<string, Fault>> = {
  "incompatible-list-format-keeps-its-own-http-version": (source) => {
    const { incompatibleList } = source;
    assert.ok(incompatibleList);
    return { ...source, incompatibleList: { ...incompatibleList, core: observed(incompatibleList.otherBody, "0.1") } };
  },
  "reusable-versioned-representations-vary-by-contract": (source) => {
    const { cache } = source;
    assert.ok(cache);
    return {
      ...source,
      cache: {
        ...cache,
        first: observed(LIST, "0.1", [
          ["Vary", "Accept"],
          ["Cache-Control", "private, max-age=30"],
        ]),
      },
    };
  },
  "continuation-is-bound-to-the-selected-contract": (source) => {
    const { cursor } = source;
    assert.ok(cursor);
    const request = cursor.otherContractContinuation;
    return {
      ...source,
      cursor: {
        ...cursor,
        otherContractContinuation: {
          ...request,
          response: observed(LIST, "fixture-v2").response,
        },
      },
    };
  },
  "implicit-and-explicit-contract-preserve-granted-projection": (source) => {
    const { projection } = source;
    assert.ok(projection);
    return { ...source, projection: { ...projection, explicit: observed(LIST, "0.1", [["PDPP-Version", "0.1"]]) } };
  },
  "optional-response-member-preserves-known-core-list-meaning": (source) => {
    const { extension } = source;
    assert.ok(extension);
    return {
      ...source,
      extension: { ...extension, extended: observed({ ...LIST, data: [], extra_member: true }, "0.1") },
    };
  },
  "extension-enabled-grants-keep-owner-approved-core-terms": (source) => {
    const { extensionIssuance } = source;
    assert.ok(extensionIssuance);
    return {
      ...source,
      extensionIssuance: {
        ...extensionIssuance,
        grants: [
          { approved: APPROVED, issuedGrant: { ...GRANT, processing_permissions: [TRAINING] } },
          ...extensionIssuance.grants.slice(1),
        ],
      },
    };
  },
  "ordinary-uncached-read-uses-only-authenticated-introspection": (source) => {
    const { separatedRead } = source;
    assert.ok(separatedRead);
    return {
      ...source,
      separatedRead: {
        ...separatedRead,
        calls: [...separatedRead.calls, { operation: "grant", authenticatedAsResourceServer: true, status: 200 }],
      },
    };
  },
  "freshness-stays-in-grant-scope-and-follows-committed-progress": (source) => {
    const { freshness } = source;
    assert.ok(freshness);
    return { ...source, freshness: { ...freshness, afterExcluded: freshness.afterIncluded } };
  },
  [FRESHNESS_PAGE_CASE]: (source) => {
    const { freshnessPageCoverage } = source;
    assert.ok(freshnessPageCoverage);
    return {
      ...source,
      freshnessPageCoverage: {
        ...freshnessPageCoverage,
        empty: {
          ...freshnessPageCoverage.empty,
          response: { ...freshnessPageCoverage.empty.response, body: { ...EMPTY_SYNC_PAGE, freshness: [] } },
        },
      },
    };
  },
  "freshness-snapshot-survives-collection-between-sync-pages": (source) => {
    const { freshnessSnapshot } = source;
    assert.ok(freshnessSnapshot);
    return {
      ...source,
      freshnessSnapshot: {
        ...freshnessSnapshot,
        continuation: {
          ...freshnessSnapshot.continuation,
          response: freshnessSnapshot.newSession.response,
        },
      },
    };
  },
  "recognized-retained-grant-schema-survives-current-declaration-change": (source) => {
    const { retainedGrant } = source;
    assert.ok(retainedGrant);
    return { ...source, retainedGrant: { ...retainedGrant, read: observed({ ...LIST, data: [] }, "0.1") } };
  },
};

for (const [slug, breakFixture] of Object.entries(FAULTS)) {
  it(`${slug} distinguishes a bad response from the matching control`, async () => {
    const testCase = caseFor(slug);
    const initial = fixture();
    const clean = await runCase(testCase, makeContext(adapterWith(initial), []));
    const faulty = await runCase(testCase, makeContext(adapterWith(breakFixture(initial)), []));
    const unavailable = await runCase(testCase, makeContext(adapterWith({}), []));
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
    assert.equal(legacyOutcomeName(unavailable.outcome), "not-verified", legacyDetail(unavailable));
  });
}

it("a member a product adds beside a record's own members does not change the list, and one inside data does", async () => {
  const { projection } = fixture();
  assert.ok(projection);
  const candidate = caseFor("implicit-and-explicit-contract-preserve-granted-projection");
  const run = (data: unknown) => {
    const read = (version?: string) => observed({ ...LIST, data }, version);
    return runCase(candidate, makeContext(adapterWith({ projection: { ...projection, explicit: read("0.1"), implicit: read() } }), []));
  };
  assert.equal(legacyOutcomeName((await run(ROWS.map((row) => ({ ...row, display_name: "My account" })))).outcome), "pass");
  assert.equal(
    legacyOutcomeName((await run(ROWS.map((row) => ({ ...row, data: { ...row.data, display_name: "My account" } })))).outcome),
    "fail"
  );
});

it("the distinct incompatible version does not prescribe the second contract body", async () => {
  const { incompatibleList } = fixture();
  assert.ok(incompatibleList);
  const candidate = caseFor("incompatible-list-format-keeps-its-own-http-version");
  const run = (other: OperatorRead) =>
    runCase(candidate, makeContext(adapterWith({ incompatibleList: { ...incompatibleList, other } }), []));
  const alternate = observed({ items: ROWS, continuation: "another-response" }, incompatibleList.otherVersion);
  assert.equal(legacyOutcomeName((await run(alternate)).outcome), "pass");
  assert.equal(legacyOutcomeName((await run(observed(undefined, incompatibleList.otherVersion))).outcome), "not-verified");
  assert.equal(legacyOutcomeName((await run(observed(LIST, incompatibleList.otherVersion))).outcome), "fail");
});

it("version-selected caching is not decided by captures of different requests", async () => {
  const { cache } = fixture();
  assert.ok(cache);
  const candidate = caseFor("reusable-versioned-representations-vary-by-contract");
  const first = observed(LIST, "0.1", [["Cache-Control", "private, max-age=30"]]);
  for (const other of [
    { ...cache.other, request: { ...LIST_REQUEST, method: "HEAD" } },
    { ...cache.other, request: { ...LIST_REQUEST, url: `${LIST_REQUEST.url}?limit=5` } },
    { ...cache.other, query: { limit: "5" } },
    { ...cache.other, clientRecordScope: { ...LIST_SCOPE, grantId: "another-grant" } },
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: each recorded request is assessed independently.
    const result = await runCase(candidate, makeContext(adapterWith({ cache: { first, other } }), []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  }
});

it("an optional list member does not have to preserve the opaque cursor string", async () => {
  const candidate = caseFor("optional-response-member-preserves-known-core-list-meaning");
  const control = observed({ ...LIST, has_more: true, next_cursor: "original-cursor" });
  const run = (body: unknown) =>
    runCase(
      candidate,
      makeContext(
        adapterWith({ extension: { approvedRows: ROWS, control, extended: observed(body), member: "extra_member" } }),
        []
      )
    );
  const changed = { ...LIST, has_more: true, next_cursor: "new-cursor", extra_member: true };
  assert.equal(legacyOutcomeName((await run(changed)).outcome), "pass");
  assert.equal(legacyOutcomeName((await run({ ...changed, has_more: false })).outcome), "fail");
  assert.equal(legacyOutcomeName((await run({ ...changed, next_cursor: null })).outcome), "fail");
});

it("collection freshness failure-time evidence must be captured using a client grant", async () => {
  const { freshness } = fixture();
  assert.ok(freshness);
  const candidate = caseFor("freshness-collection-captures-omit-failure-time");
  const body = { ...LIST, freshness: [{ ...COLLECTED, last_failure_at: "2026-01-01T01:00:00Z" }] };
  const client = observed(body);
  const { clientRecordScope: _scope, ...unscoped } = client;
  const run = (before: OperatorRead) =>
    runCase(candidate, makeContext(adapterWith({ freshness: { ...freshness, before } }), []));
  assert.equal(legacyOutcomeName((await run(freshness.before)).outcome), "pass");
  assert.equal(legacyOutcomeName((await run(unscoped)).outcome), "not-verified");
  assert.equal(legacyOutcomeName((await run(client)).outcome), "fail");
});

function oneContractFixture(): OperatorHttpFixture {
  const { cursor, incompatibleList: _two, ...rest } = fixture();
  assert.ok(cursor);
  const unservedRead = (query?: Record<string, string>): OperatorRead => ({
    request: LIST_REQUEST,
    clientRecordScope: LIST_SCOPE,
    requestedVersion: "0.2",
    ...(query ? { query } : {}),
    response: {
      status: 400,
      headers: [],
      trailers: [],
      body: { error: { type: "invalid_request_error", code: "unsupported_version", param: "PDPP-Version" } },
    },
  });
  return {
    ...rest,
    oneContract: {
      first: cursor.first,
      original: cursor.original,
      unserved: unservedRead(cursor.original.query),
      list: observed(LIST, "0.1"),
      unservedList: unservedRead(),
      rows: ROWS,
    },
  };
}

it("a deployment with one contract is measured on the cursor and the list under 0.1 and an unserved identifier", async () => {
  const clean = oneContractFixture();
  const run = (slug: string, data: OperatorHttpFixture) => {
    const testCase = caseFor(slug);
    return runCase(testCase, makeContext(adapterWith(data), []));
  };
  for (const slug of ["continuation-is-bound-to-the-selected-contract", "incompatible-list-format-keeps-its-own-http-version"]) {
    // biome-ignore lint/performance/noAwaitInLoops: one case at a time.
    assert.equal(legacyOutcomeName((await run(slug, clean)).outcome), "pass", slug);
  }
  assert.equal(
    legacyOutcomeName(outcomeForRecord(await run("continuation-is-bound-to-the-selected-contract", clean), "8.L2247b")?.outcome),
    "pass"
  );
  const { oneContract } = clean;
  assert.ok(oneContract);
  // An unserved identifier that is served (200 with data) is a failure on both cases.
  const servedRead = (like: OperatorRead): OperatorRead => ({ ...like, response: observed(LIST, "0.2").response });
  const served = { ...oneContract, unserved: servedRead(oneContract.unserved), unservedList: servedRead(oneContract.unservedList) };
  for (const slug of ["continuation-is-bound-to-the-selected-contract", "incompatible-list-format-keeps-its-own-http-version"]) {
    // biome-ignore lint/performance/noAwaitInLoops: one case at a time.
    const result = await run(slug, { ...clean, oneContract: served });
    assert.equal(legacyOutcomeName(result.outcome), "fail", slug);
  }
  // A refusal that selects a contract (carries PDPP-Version) is a failure.
  const echoed = {
    ...oneContract,
    unserved: { ...oneContract.unserved, response: { ...oneContract.unserved.response, headers: [["PDPP-Version", "0.2"]] as const } },
  };
  const result = await run("continuation-is-bound-to-the-selected-contract", { ...clean, oneContract: echoed as never });
  assert.equal(legacyOutcomeName(result.outcome), "fail");
  // A cursor that does not continue under 0.1 is a failure of the binding.
  const stalled = { ...oneContract, original: { ...oneContract.original, response: { ...oneContract.original.response, status: 400 } } };
  assert.notEqual(legacyOutcomeName((await run("continuation-is-bound-to-the-selected-contract", { ...clean, oneContract: stalled })).outcome), "pass");
});

it("contract and freshness records follow only their own captured legs", async () => {
  const clean = fixture();
  const continuation = caseFor("continuation-is-bound-to-the-selected-contract");
  const run = (testCase: typeof continuation, data: OperatorHttpFixture) =>
    runCase(testCase, makeContext(adapterWith(data), []));
  const breakContract = FAULTS["continuation-is-bound-to-the-selected-contract"];
  assert.ok(breakContract);
  const invalidContract = breakContract(clean);
  assert.equal(
    legacyOutcomeName(outcomeForRecord(await run(continuation, invalidContract), "8.L2247b")?.outcome),
    "fail"
  );
  const { cursor } = clean;
  assert.ok(cursor);
  const { request: _capture, ...missingRequest } = cursor.otherContractContinuation;
  const incomplete = await run(continuation, {
    ...clean,
    cursor: { ...cursor, otherContractContinuation: missingRequest },
  });
  // A continuation with no recorded request cannot be shown to share the path of the original read.
  assert.equal(legacyOutcomeName(incomplete.outcome), "not-verified");
  assert.equal(legacyOutcomeName(outcomeForRecord(incomplete, "8.L2247b")?.outcome), "not-verified");
  // The continuation sent to another stream or grant is not a contract-only difference: Not verified, not a pass.
  const otherStream = await run(continuation, {
    ...clean,
    cursor: {
      ...cursor,
      otherContractContinuation: {
        ...cursor.otherContractContinuation,
        clientRecordScope: { ...LIST_SCOPE, stream: "other" },
      },
    },
  });
  assert.equal(legacyOutcomeName(outcomeForRecord(otherStream, "8.L2247b")?.outcome), "not-verified");
  const otherPath = await run(continuation, {
    ...clean,
    cursor: {
      ...cursor,
      otherContractContinuation: {
        ...cursor.otherContractContinuation,
        request: { ...LIST_REQUEST, url: "https://fixture.invalid/v1/streams/other/records?cursor=ordinary-page" },
      },
    },
  });
  assert.equal(legacyOutcomeName(outcomeForRecord(otherPath, "8.L2247b")?.outcome), "not-verified");
  const pages = clean.freshnessPageCoverage;
  assert.ok(pages);
  const invalidMembership = {
    ...clean,
    freshnessPageCoverage: {
      ...pages,
      empty: {
        ...pages.empty,
        response: { ...pages.empty.response, body: { ...EMPTY_SYNC_PAGE, freshness: [COLLECTED] } },
      },
    },
  };
  assert.equal(
    legacyOutcomeName(outcomeForRecord(await run(continuation, invalidMembership), "8.L2247b")?.outcome),
    "pass"
  );
});

it("a continuation using newer freshness fails the snapshot", async () => {
  const clean = fixture();
  const slug = "freshness-snapshot-survives-collection-between-sync-pages";
  const change = FAULTS[slug];
  assert.ok(change);
  const run = (name: string, data: OperatorHttpFixture) => runCase(caseFor(name), makeContext(adapterWith(data), []));
  const moved = change(clean);
  assert.equal(legacyOutcomeName(outcomeForRecord(await run(slug, clean), "RS-25d")?.outcome), "pass");
  assert.equal(legacyOutcomeName(outcomeForRecord(await run(slug, moved), "RS-25d")?.outcome), "fail");
});

it("RS-25 snapshot case is not verified when the new session reads another grant or endpoint", async () => {
  const clean = fixture();
  const { freshnessSnapshot } = clean;
  assert.ok(freshnessSnapshot);
  const slug = "freshness-snapshot-survives-collection-between-sync-pages";
  const run = (data: OperatorHttpFixture) => runCase(caseFor(slug), makeContext(adapterWith(data), []));
  const fault = (change: Partial<typeof freshnessSnapshot.newSession>): OperatorHttpFixture => ({
    ...clean,
    freshnessSnapshot: { ...freshnessSnapshot, newSession: { ...freshnessSnapshot.newSession, ...change } },
  });
  assert.equal(legacyOutcomeName((await run(clean)).outcome), "pass");
  const other = await run(fault({ clientRecordScope: { grantId: "another-grant", stream: "items" } }));
  assert.equal(legacyOutcomeName(other.outcome), "not-verified", legacyDetail(other));
  const { clientRecordScope: _scope, ...unbound } = freshnessSnapshot.newSession;
  const unscoped = await run({ ...clean, freshnessSnapshot: { ...freshnessSnapshot, newSession: unbound } });
  assert.equal(legacyOutcomeName(unscoped.outcome), "not-verified", legacyDetail(unscoped));
  const moved = await run(fault({ request: { method: "GET", url: "https://rs.example/v1/streams/other/records" } }));
  assert.equal(legacyOutcomeName(moved.outcome), "not-verified", legacyDetail(moved));
});

// Exercise clause attribution through the same matrix and report used by a conformance run.
it("RS-25 attributes freshness timing and frozen instance membership independently", async (t) => {
  const spec = readSpecText();
  const clauseIds = ["8.5-4", "8.10-2", "8.10-3", "8.10-4", "8.10-5", "8.10-6", "8.10-7", "8.10-11", "12.4-2"];
  const clauses = CLAUSE_MATRIX.filter(({ clauseId }) => clauseIds.includes(clauseId));
  const clean = fixture();
  const { freshness: collection, freshnessPageCoverage: pageCoverage } = clean;
  assert.ok(collection);
  const offBoundary = "2026-01-01T02:01:00Z";
  const offBoundaryEntry = { ...COLLECTED, last_success_at: offBoundary };
  const offBoundaryCapture = { ...clean, freshness: { ...collection, afterIncluded: withFreshness(offBoundary) } };
  assert.ok(pageCoverage);
  const operatorFixture = (change: Partial<typeof collection>): OperatorHttpFixture => ({
    ...clean,
    freshness: { ...collection, ...change },
  });
  const twoHourFixture = (change: Partial<typeof collection>) =>
    operatorFixture({
      completion: "2026-01-01T01:17:00.000000001Z",
      protectedMetadata: { ...collection.protectedMetadata, body: { pdpp_freshness_granularity_seconds: 7200 } },
      ...change,
    });
  const { freshness: _collection, ...withoutCollection } = clean;
  const omittedFreshness = observed(LIST, "0.1");
  const duplicateMembership = observed({ ...LIST, freshness: [COLLECTED, COLLECTED] });
  const leakedFailureTime = observed({
    ...LIST,
    freshness: [{ ...COLLECTED, last_failure_at: null }, NEVER_COLLECTED],
  });
  const rawGrant = { ...GRANT, streams: [{ ...GRANT.streams[0], instance_ids: pageCoverage.instances }] };
  const emptyPage = (freshness: unknown): OperatorHttpFixture => ({
    ...clean,
    freshnessPageCoverage: {
      ...pageCoverage,
      empty: {
        ...pageCoverage.empty,
        response: { ...pageCoverage.empty.response, body: { ...EMPTY_SYNC_PAGE, freshness } },
      },
    },
  });

  for (const [label, granularity, wireFreshness, pageFixture, grantArtifact, failed, membership = "not-verified"] of [
    ["clean capture", 3600, [COLLECTED, NEVER_COLLECTED], clean, rawGrant, []],
    ["invalid granularity alone", 1800, [COLLECTED, NEVER_COLLECTED], clean, rawGrant, ["8.10-5"]],
    ["02:01 in both captures", 3600, [offBoundaryEntry, NEVER_COLLECTED], offBoundaryCapture, rawGrant, ["8.10-4"]],
    ["02:01 in the operator capture", 3600, [COLLECTED, NEVER_COLLECTED], offBoundaryCapture, rawGrant, ["8.10-4"]],
    [
      "two-hour declaration keeps an already observed interval unchanged",
      7200,
      [COLLECTED, NEVER_COLLECTED],
      twoHourFixture({
        before: withFreshness("2026-01-01T00:00:00Z"),
        afterExcluded: withFreshness("2026-01-01T00:00:00Z"),
        afterIncluded: withFreshness("2026-01-01T00:00:00Z"),
      }),
      rawGrant,
      [],
    ],
    [
      "unchanged fractional success fails alignment alone",
      7200,
      [COLLECTED, NEVER_COLLECTED],
      twoHourFixture({
        before: withFreshness("2026-01-01T00:00:00.000000001Z"),
        afterExcluded: withFreshness("2026-01-01T00:00:00.000000001Z"),
        afterIncluded: withFreshness("2026-01-01T00:00:00.000000001Z"),
      }),
      rawGrant,
      ["8.10-4"],
    ],
    [
      "hourly truncation contradicts the actual two-hour declaration",
      7200,
      [COLLECTED, NEVER_COLLECTED],
      twoHourFixture({ afterIncluded: withFreshness("2026-01-01T01:00:00Z") }),
      rawGrant,
      ["8.10-4"],
    ],
    [
      "two-hour truncation is assessable without an excluded collection capture",
      7200,
      [COLLECTED, NEVER_COLLECTED],
      twoHourFixture({
        afterExcluded: omittedFreshness,
        afterIncluded: withFreshness("2026-01-01T00:00:00.000000000Z"),
      }),
      rawGrant,
      [],
    ],
    [
      "two-hour interval is still open a fraction before it ends",
      7200,
      [COLLECTED, NEVER_COLLECTED],
      twoHourFixture({
        completion: collection.completion,
        observedAt: "2026-01-01T03:59:59.999999999Z",
        afterIncluded: collection.before,
      }),
      rawGrant,
      [],
    ],
    [
      "operator capture discloses a fractional part below millisecond precision",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({ afterIncluded: withFreshness("2026-01-01T02:00:00.000000001Z") }),
      rawGrant,
      ["8.10-4"],
    ],
    [
      "wire response discloses a fractional part below millisecond precision",
      3600,
      [{ ...COLLECTED, last_success_at: "2026-01-01T02:00:00.000000001Z" }, NEVER_COLLECTED],
      clean,
      rawGrant,
      ["8.10-4"],
    ],
    ["missing metadata member", undefined, [COLLECTED, NEVER_COLLECTED], clean, rawGrant, ["8.5-4"]],
    [
      "missing operator metadata member",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({ protectedMetadata: { ...collection.protectedMetadata, body: {} } }),
      rawGrant,
      ["8.5-4", "12.4-2"],
    ],
    [
      "operator capture leaks a failure time",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({ afterIncluded: leakedFailureTime }),
      rawGrant,
      ["8.10-3"],
    ],
    [
      "one attached collection capture discloses failure time",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({ before: omittedFreshness, afterExcluded: omittedFreshness, afterIncluded: leakedFailureTime }),
      rawGrant,
      ["8.10-3"],
    ],
    [
      "one attached collection capture requires a metadata declaration",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({
        before: omittedFreshness,
        afterExcluded: omittedFreshness,
        protectedMetadata: { ...collection.protectedMetadata, body: {} },
      }),
      rawGrant,
      ["8.5-4", "12.4-2"],
    ],
    [
      "operator collection duplicates a handle despite a clean wire grant and clean pages",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({ afterIncluded: duplicateMembership }),
      rawGrant,
      ["8.10-7"],
      "fail",
    ],
    [
      "operator collection omits a handle with no inventory for the other grant's wire sample",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({ afterIncluded: observed({ ...LIST, freshness: [COLLECTED] }) }),
      undefined,
      ["8.10-7"],
      "fail",
    ],
    [
      "operator collection without an inventory cannot use its sibling samples as a substitute",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({ instances: [], afterIncluded: duplicateMembership }),
      rawGrant,
      [],
      "not-verified",
    ],
    [
      "a different client grant's capture cannot be graded against the collection inventory",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({
        before: { ...collection.before, clientRecordScope: FRESHNESS_SCOPE },
        afterExcluded: { ...collection.afterExcluded, clientRecordScope: FRESHNESS_SCOPE },
        afterIncluded: { ...duplicateMembership, clientRecordScope: { ...FRESHNESS_SCOPE, grantId: "another-grant" } },
      }),
      rawGrant,
      [],
    ],
    [
      "out-of-scope collection changes freshness",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({ afterExcluded: collection.afterIncluded }),
      rawGrant,
      ["8.10-2"],
    ],
    [
      "committed collection does not advance freshness",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      operatorFixture({ afterIncluded: collection.before }),
      rawGrant,
      ["8.10-11"],
    ],
    [
      "forbidden failure time",
      3600,
      [{ ...COLLECTED, last_failure_at: null }, NEVER_COLLECTED],
      clean,
      rawGrant,
      ["8.10-3"],
    ],
    [
      "open aligned interval",
      3600,
      [{ ...COLLECTED, last_success_at: "2999-01-01T02:00:00Z" }, NEVER_COLLECTED],
      clean,
      rawGrant,
      ["8.10-6"],
    ],
    [
      "empty page has a bad success time",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      emptyPage([{ ...COLLECTED, last_success_at: "invalid" }, NEVER_COLLECTED]),
      rawGrant,
      [],
    ],
    [
      "empty page omits a handle",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      emptyPage([COLLECTED]),
      rawGrant,
      ["8.10-7"],
      "fail",
    ],
    [
      "empty page adds a stream member",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      emptyPage([COLLECTED, { ...NEVER_COLLECTED, stream: STREAM.name }]),
      rawGrant,
      ["8.10-7"],
      "fail",
    ],
    ["wire response duplicates a handle", 3600, [COLLECTED, COLLECTED], clean, rawGrant, ["8.10-7"], "fail"],
    [
      "missing frozen grant artifact",
      3600,
      [COLLECTED, NEVER_COLLECTED],
      withoutCollection,
      undefined,
      [],
      "not-verified",
    ],
    ["missing page inventory", 3600, [COLLECTED, NEVER_COLLECTED], {}, rawGrant, [], "not-verified"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each subtest owns a disposable wire fixture.
    await t.test(label, async (subtest) => {
      const requests = new Map<string, number>();
      let operatorReads = 0;
      // The next sync session's empty page carries the freshness the fixture sets on its empty capture.
      const emptySessionFreshness =
        (pageFixture.freshnessPageCoverage?.empty.response.body as { freshness?: unknown } | undefined)?.freshness ??
        wireFreshness;
      const server = createServer((request, response) => {
        const url = new URL(request.url ?? "/", "http://fixture.invalid");
        requests.set(url.pathname, (requests.get(url.pathname) ?? 0) + 1);
        const sample = { name: STREAM.name, freshness: wireFreshness };
        const payloads: Record<string, unknown> = {
          "/.well-known/oauth-protected-resource": { pdpp_freshness_granularity_seconds: granularity },
          "/v1/streams": { ...LIST, data: [sample] },
          "/v1/streams/items": { object: "stream_metadata", ...sample },
          "/v1/streams/items/records":
            url.searchParams.has("changes_since") && url.searchParams.get("changes_since") !== "beginning"
              ? { ...EMPTY_SYNC_PAGE, freshness: emptySessionFreshness }
              : { ...POPULATED_FRESHNESS_PAGE, freshness: wireFreshness, next_changes_since: "current-checkpoint" },
        };
        const payload = payloads[url.pathname];
        if (!payload) {
          response.writeHead(404).end();
          return;
        }
        response.writeHead(200, { "Content-Type": "application/json", "PDPP-Version": "0.1" });
        response.end(JSON.stringify(payload));
      });
      await listenLoopback(server);
      subtest.after(() => closeLoopback(server));

      const address = server.address();
      assert.ok(address && typeof address !== "string");
      const adapter = adapterWith(pageFixture, {
        baseUrl: `http://127.0.0.1:${address.port}`,
        operatorHttpFixture: () => {
          operatorReads += 1;
          return Promise.resolve(pageFixture);
        },
        issueGrant: () =>
          Promise.resolve({
            accessToken: "fixture-client-token",
            grantId: GRANT.grant_id,
            streams: [STREAM],
            ...(grantArtifact && { rawGrant: grantArtifact }),
          }),
      });
      const context = makeContext(adapter, [STREAM, MUTABLE_STREAM]);
      const selected = ALL_CASES.filter(({ caseId }) => clauses.some(({ caseIds }) => caseIds.includes(caseId)));
      const cases = await runCases(selected, context);
      const report = buildReport({
        suite: { name: "freshness", version: "0" },
        target: { id: "fixture", version: "0", baseUrl: adapter.baseUrl, roles: ["resource-server"] },
        run: { startedAt: "2026-01-01T00:00:00Z", finishedAt: "2026-01-01T00:00:01Z", timestampsFixed: true },
        cases,
      });
      const selectedIds = new Set(cases.map(({ caseId }) => caseId));
      const linked = CLAUSE_MATRIX.filter(({ caseIds }) => caseIds.some((id) => selectedIds.has(id)));
      const { must } = buildRequirementsReport(report, spec, linked);
      assert.deepEqual(
        must.filter(({ result }) => result === "fail").map(({ clauseId }) => clauseId),
        failed
      );
      const resultOf = (id: string) => legacyOutcomeName(must.find(({ clauseId }) => clauseId === id)?.result);
      const outcomeOf = (slug: string) =>
        legacyOutcomeName(cases.find(({ caseId }) => caseId === `RS-25/${slug}`)?.outcome);
      assert.equal(resultOf("8.10-7"), membership);
      if (label === "two-hour truncation is assessable without an excluded collection capture") {
        assert.equal(outcomeOf("freshness-advances-after-committed-collection"), "pass");
        assert.equal(outcomeOf("freshness-truncates-known-collection-completion"), "pass");
      }
      if (
        label === "two-hour declaration keeps an already observed interval unchanged" ||
        label === "two-hour interval is still open a fraction before it ends"
      ) {
        assert.equal(outcomeOf("freshness-advances-after-committed-collection"), "not-verified");
        assert.equal(outcomeOf("freshness-truncates-known-collection-completion"), "not-verified");
      }
      if (label === "clean capture") {
        assert.equal(operatorReads, 1);
        const sampled = ["8.5-4", "8.10-4"];
        assert.deepEqual(
          clauseIds.map(resultOf),
          clauseIds.map((id) => (id === "8.10-5" || sampled.includes(id) ? "pass" : "not-verified"))
        );
        // Since e723bc1ee5 the closure case (8.10-6) passes only around a collection the seed control completes inside
        // the open interval; a closed value alone shows nothing withheld, so it waits on that control.
        assert.deepEqual(
          must.find(({ clauseId }) => clauseId === "8.10-6")?.reasons?.map(({ code }) => code),
          ["control:seed"]
        );
        for (const id of sampled) {
          const entry = must.find(({ clauseId }) => clauseId === id);
          assert.ok(entry?.testedOn?.length, `${id} names its tested examples`);
          assert.deepEqual(
            entry.testedOn.map(({ caseId }) => caseId),
            entry.cases.map(({ caseId }) => caseId)
          );
        }
        assert.deepEqual(
          requests,
          new Map([
            ["/.well-known/oauth-protected-resource", 1],
            ["/v1/streams", 2],
            ["/v1/streams/items", 2],
            // Two sampled reads, plus the page membership case's first sync session and its next session.
            ["/v1/streams/items/records", 4],
          ])
        );
      }
      if (label === "02:01 in both captures") {
        assert.equal(resultOf("8.5-4"), "pass");
        assert.equal(resultOf("8.10-3"), "not-verified");
        assert.equal(resultOf("8.10-5"), "pass");
        assert.equal(resultOf("8.10-6"), "not-verified");
      }
      if (label === "missing metadata member") {
        assert.equal(resultOf("8.10-3"), "not-verified");
        assert.equal(resultOf("8.10-4"), "not-verified");
        assert.equal(resultOf("8.10-5"), "not-verified");
        assert.equal(resultOf("8.10-6"), "not-verified");
      }
    });
  }
});

it("judges precise date-time list membership from passive captures on a co-located deployment", async (t) => {
  const testCase = caseFor(TIME_WINDOW_CASE);
  const capabilities = { ...new SelfTestAdapter().capabilities, separatedDeployment: false };
  const scope = { ...GRANT.streams[0], fields: ["title", "event_at"] };
  const window = {
    field: "event_at",
    type: "date-time",
    since: "2026-01-01T01:00:00.123456789+01:00",
    until: "2025-12-31T19:00:00.123456791-05:00",
  };
  const controlRows = [
    ["last", "2026-01-01T00:00:00.123456791Z"],
    ["middle", "2026-01-01T00:00:00.123456790Z"],
    ["first", "2026-01-01T00:00:00.123456789Z"],
    ["earlier", "2026-01-01T00:00:00.123456788Z"],
  ].map(([id, event_at]) => ({
    object: "record",
    id,
    instance_id: "instance-a",
    stream: "items",
    data: { title: id, event_at },
  }));
  const [last, middle, first, earlier] = controlRows;
  const seededRecords = {
    before: { id: "earlier", time: "2026-01-01T00:00:00.123456788Z" },
    atSince: { id: "first", time: "2026-01-01T00:00:00.123456789Z" },
    inside: { id: "middle", time: "2026-01-01T00:00:00.123456790Z" },
    atUntil: { id: "last", time: "2026-01-01T00:00:00.123456791Z" },
  };
  const listBody = (data: unknown[], has_more = false) => ({
    ...LIST,
    url: "/v1/streams/items/records",
    data,
    has_more,
  });
  const read = (grantId: string, data: unknown[], hasMore?: boolean): OperatorRead => ({
    ...observed(listBody(data, hasMore)),
    clientRecordScope: { grantId, stream: "items" },
    query: {},
  });
  const unbounded = { grant: { ...GRANT, streams: [scope] }, read: read("issued", controlRows) };
  const boundedRead = (data: unknown[], hasMore?: boolean) => read("bounded", data, hasMore);
  const bounded = {
    grant: {
      ...GRANT,
      grant_id: "bounded",
      issued_at: "2026-01-02T00:00:00Z",
      streams: [{ ...scope, fields: ["event_at", "title"], time_constraint: window }],
    },
    read: boundedRead([middle, first]),
  };
  const capture = { field: window.field, bounded, unbounded, seededRecords };
  const { seededRecords: _seeds, ...withoutSeeds } = capture;
  const lexicalRows = controlRows.filter(({ data }) => {
    const value = String(data.event_at);
    return value >= window.since && value < window.until;
  });
  for (const [label, recordListTimeWindow, outcome] of [
    ["exact membership", capture, "pass"],
    ["exclusive start", { ...capture, bounded: { ...bounded, read: boundedRead([middle]) } }, "fail"],
    ["inclusive end", { ...capture, bounded: { ...bounded, read: boundedRead([last, middle, first]) } }, "fail"],
    ["rounded start", { ...capture, bounded: { ...bounded, read: boundedRead([middle, first, earlier]) } }, "fail"],
    [
      "all instants collapse to one millisecond",
      { ...capture, bounded: { ...bounded, read: boundedRead([]) } },
      "fail",
    ],
    ["compares as text", { ...capture, bounded: { ...bounded, read: boundedRead(lexicalRows) } }, "fail"],
    ["duplicate record", { ...capture, bounded: { ...bounded, read: boundedRead([first, first]) } }, "fail"],
    [
      "partial bounded list",
      { ...capture, bounded: { ...bounded, read: boundedRead([middle], true) } },
      "not-verified",
    ],
    ["partial bounded list leaks", { ...capture, bounded: { ...bounded, read: boundedRead([last], true) } }, "fail"],
    ["missing frozen grant", { ...capture, bounded: { ...bounded, grant: undefined } }, "not-verified"],
    [
      "no control for start edge",
      { ...capture, unbounded: { ...unbounded, read: read("issued", [last, middle, earlier]) } },
      "not-verified",
    ],
    ["missing seed evidence", withoutSeeds, "not-verified"],
    [
      "control and bounded page agree on an unseeded ID",
      {
        ...capture,
        bounded: { ...bounded, read: boundedRead([middle, { ...first, id: "substitute" }]) },
        unbounded: { ...unbounded, read: read("issued", [last, middle, { ...first, id: "substitute" }, earlier]) },
      },
      "not-verified",
    ],
    ["missing captures", undefined, "not-verified"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each capture is judged independently by the same case.
    await t.test(label, async () => {
      const options = recordListTimeWindow ? { recordListTimeWindow } : {};
      const result = await runCase(testCase, makeContext(adapterWith(options, { capabilities }), []));
      assert.equal(legacyOutcomeName(result.outcome), outcome, legacyDetail(result));
    });
  }
  const { clientRecordScope: _scope, ...withoutScope } = bounded.read;
  const { query: _query, ...withoutQuery } = bounded.read;
  for (const [label, captured, bodyPatch] of [
    ["missing request scope", withoutScope, {}],
    ["mismatched request grant", { ...bounded.read, clientRecordScope: { grantId: "issued", stream: "items" } }, {}],
    ["mismatched request stream", { ...bounded.read, clientRecordScope: { grantId: "bounded", stream: "other" } }, {}],
    ["missing request query", withoutQuery, {}],
    ["sync request", { ...bounded.read, query: { changes_since: "beginning" } }, {}],
    ["sync page", bounded.read, { next_changes_since: "checkpoint" }],
    ["wrong list endpoint", bounded.read, { url: "/v1/streams/other/records" }],
    ["same list path at a different server", bounded.read, { url: "https://other.example/v1/streams/items/records" }],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: report each independent capture.
    await t.test(label, async () => {
      const recordListTimeWindow = {
        ...capture,
        bounded: {
          ...bounded,
          read: {
            ...captured,
            response: { ...captured.response, body: { ...listBody([middle, first]), ...bodyPatch } },
          },
        },
      };
      const result = await runCase(testCase, makeContext(adapterWith({ recordListTimeWindow }, { capabilities }), []));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    });
  }
  // The AS stamps these three at issuance (Core 1389), so they never count as a difference in what was requested.
  for (const [label, grantPatch] of [
    ["different expiry instant", { expires_at: "2027-01-03T00:00:00Z" }],
    ["different lifetime", { issued_at: "2026-01-02T00:00:00Z", expires_at: "2027-06-03T00:00:00Z" }],
    ["different issuance time", { issued_at: "2026-02-02T00:00:00Z" }],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: report each independent grant pair.
    await t.test(`AS-stamped member: ${label}`, async () => {
      const recordListTimeWindow = { ...capture, bounded: { ...bounded, grant: { ...bounded.grant, ...grantPatch } } };
      const result = await runCase(testCase, makeContext(adapterWith({ recordListTimeWindow }, { capabilities }), []));
      assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    });
  }
  for (const [label, grantPatch] of [
    ["different purpose", { purpose_description: "A different purpose" }],
    ["different extension", { extensions: { "https://fixture.invalid/profile": { value: 1 } } }],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: report each independent grant pair.
    await t.test(label, async () => {
      const recordListTimeWindow = { ...capture, bounded: { ...bounded, grant: { ...bounded.grant, ...grantPatch } } };
      const result = await runCase(testCase, makeContext(adapterWith({ recordListTimeWindow }, { capabilities }), []));
      assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
    });
  }
});

it("RS-25 does not credit freshness when the populated page includes an unrelated record", async () => {
  const { freshnessPageCoverage } = fixture();
  assert.ok(freshnessPageCoverage);
  const { populated } = freshnessPageCoverage;
  const body = {
    ...POPULATED_FRESHNESS_PAGE,
    data: [...POPULATED_FRESHNESS_PAGE.data, { ...POPULATED_FRESHNESS_PAGE.data[0], instance_id: "outside" }],
    freshness: [COLLECTED, NEVER_COLLECTED],
  };
  const result = await runCase(
    caseFor(FRESHNESS_PAGE_CASE),
    makeContext(
      adapterWith({
        freshnessPageCoverage: {
          ...freshnessPageCoverage,
          populated: { ...populated, response: { ...populated.response, body } },
        },
      }),
      []
    )
  );
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});

it("distinguishes current owner order from frozen client order using passive bounded list captures", async () => {
  const seededRecords = {
    a: { instance: 1, prior_at: "2026-01-05", current_at: "2026-02-02" },
    b: { instance: 0, prior_at: "2026-01-01", current_at: "2026-02-02" },
    c: { instance: 0, prior_at: "2026-01-04", current_at: "2026-02-02" },
    d: { instance: 1, prior_at: "2026-01-06", current_at: "2026-02-01" },
    e: { instance: 0, prior_at: "2026-01-03", current_at: null },
    f: { instance: 1, prior_at: "2026-01-02" },
  } as const;
  const instances = [
    { owner: "a-owner", client: "z-client" },
    { owner: "b-owner", client: "a-client" },
  ] as const;
  const read = (kind: "owner" | "client", order: "asc" | "desc", ids: readonly (keyof typeof seededRecords)[]) => ({
    ...observed({
      ...LIST,
      data: ids.map((id) => {
        const { instance, ...data } = seededRecords[id];
        return { object: "record", stream: "items", id, instance_id: instances[instance][kind], data: { id, ...data } };
      }),
    }),
    stream: "items",
    query: { order, limit: "6" },
  });
  const priorDeclaration = {
    sourceId: GRANT.source.id,
    stream: "items",
    version: "declaration-v7",
    cursorField: "prior_at",
  };
  const currentDeclaration = {
    ...priorDeclaration,
    version: "declaration-v8",
    cursorField: "current_at",
    primaryKey: ["id"],
  };
  const grant = {
    ...GRANT,
    streams: [
      {
        ...GRANT.streams[0],
        sort_field: "prior_at",
        fields: ["id", "prior_at", "current_at"],
        instance_ids: ["a-client", "z-client"],
      },
    ],
  };
  const owner = {
    scope: { sourceId: GRANT.source.id, stream: "items", instanceIds: ["a-owner", "b-owner"] },
    asc: read("owner", "asc", ["d", "b", "c", "a", "e", "f"]),
    desc: read("owner", "desc", ["a", "c", "b", "d", "f", "e"]),
  };
  const client = { grant, asc: read("client", "asc", ["b", "f", "e", "c", "a", "d"]) };
  const capture = { currentDeclaration, priorDeclaration, seededRecords, instances, owner, client };
  const candidate = caseFor(OWNER_SORT_CASE);
  // A deployment that issues no grant over two instances of one stream: one historical grant per instance.
  const perInstance = (first: readonly (keyof typeof seededRecords)[], secondInstances = ["a-client"]) => ({
    grants: [
      {
        grant: { ...grant, streams: [{ ...grant.streams[0], instance_ids: ["z-client"] }] },
        asc: read("client", "asc", first),
      },
      {
        grant: { ...grant, streams: [{ ...grant.streams[0], instance_ids: secondInstances }] },
        asc: read("client", "asc", ["f", "a", "d"]),
      },
    ] as const,
  });
  for (const [label, evidence, outcome] of [
    ["both current orders and historical control", capture, "pass"],
    ["one historical grant per instance", { ...capture, client: perInstance(["b", "e", "c"]) }, "pass"],
    [
      "per-instance historical control out of order",
      { ...capture, client: perInstance(["c", "e", "b"]) },
      "not-verified",
    ],
    [
      "per-instance grant names both instances",
      { ...capture, client: perInstance(["b", "e", "c"], ["a-client", "z-client"]) },
      "not-verified",
    ],
    [
      "owner uses historical field",
      { ...capture, owner: { ...owner, asc: read("owner", "asc", ["b", "f", "e", "c", "a", "d"]) } },
      "fail",
    ],
    [
      "owner sorts by keys alone",
      { ...capture, owner: { ...owner, asc: read("owner", "asc", ["b", "c", "e", "a", "d", "f"]) } },
      "fail",
    ],
    [
      "key before instance in a tie",
      { ...capture, owner: { ...owner, asc: read("owner", "asc", ["d", "a", "b", "c", "e", "f"]) } },
      "fail",
    ],
    [
      "primary key tie is reversed",
      { ...capture, owner: { ...owner, asc: read("owner", "asc", ["d", "c", "b", "a", "e", "f"]) } },
      "fail",
    ],
    [
      "owner ignores descending",
      { ...capture, owner: { ...owner, desc: { ...owner.asc, query: owner.desc.query } } },
      "fail",
    ],
    [
      "null comes before dates",
      { ...capture, owner: { ...owner, desc: read("owner", "desc", ["e", "a", "c", "b", "d", "f"]) } },
      "fail",
    ],
    [
      "absent comes before dates",
      { ...capture, owner: { ...owner, asc: read("owner", "asc", ["f", "d", "b", "c", "a", "e"]) } },
      "fail",
    ],
    [
      "historical client uses current sort",
      { ...capture, client: { ...client, asc: read("client", "asc", ["d", "b", "c", "a", "e", "f"]) } },
      "not-verified",
    ],
    [
      "owner read is unavailable",
      { ...capture, owner: { ...owner, desc: { ...owner.desc, response: { ...owner.desc.response, status: 503 } } } },
      "not-verified",
    ],
    [
      "owner page omits one witness",
      { ...capture, owner: { ...owner, asc: read("owner", "asc", ["d", "b", "c", "a", "e"]) } },
      "not-verified",
    ],
    [
      "missing current revision",
      { ...capture, currentDeclaration: { ...currentDeclaration, version: "" } },
      "not-verified",
    ],
    [
      "unconfirmed cursor field",
      { ...capture, currentDeclaration: { ...currentDeclaration, cursorField: "prior_at" } },
      "not-verified",
    ],
    [
      "mismatched effective owner scope",
      { ...capture, owner: { ...owner, scope: { ...owner.scope, instanceIds: ["a-owner"] } } },
      "not-verified",
    ],
    ["mismatched historical grant", { ...capture, client: { ...client, grant: GRANT } }, "not-verified"],
    ["no independent seed", { ...capture, seededRecords: undefined }, "not-verified"],
    [
      "unbounded query",
      { ...capture, owner: { ...owner, desc: { ...owner.desc, query: { order: "desc" } } } },
      "not-verified",
    ],
    [
      "partial owner page",
      {
        ...capture,
        owner: {
          ...owner,
          asc: { ...owner.asc, response: { ...owner.asc.response, body: { ...LIST, has_more: true } } },
        },
      },
      "not-verified",
    ],
    ["no captures", undefined, "not-verified"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each capture is judged independently by the same case.
    const result = await runCase(candidate, makeContext(adapterWith(evidence ? { ownerListSort: evidence } : {}), []));
    assert.equal(legacyOutcomeName(result.outcome), outcome, `${label}: ${legacyDetail(result)}`);
  }
});

const FRESHNESS_PAGE_DEPARTURES = [
  ["omits the never-collected handle on a populated page", "populated", [COLLECTED]],
  ["omits the never-collected handle on an empty page", "empty", [COLLECTED]],
  ["omits the collected handle on an empty page", "empty", [NEVER_COLLECTED]],
  ["duplicates a handle", "empty", [NEVER_COLLECTED, NEVER_COLLECTED]],
  ["substitutes an unrelated handle", "empty", [COLLECTED, { ...NEVER_COLLECTED, instance_id: "outside" }]],
  ["omits the required null member", "empty", [COLLECTED, { instance_id: NEVER_COLLECTED.instance_id }]],
  [
    "reports a timestamp for the never-collected handle",
    "populated",
    [COLLECTED, { ...COLLECTED, instance_id: NEVER_COLLECTED.instance_id }],
  ],
  ["reports an invalid success time", "empty", [{ ...COLLECTED, last_success_at: "invalid" }, NEVER_COLLECTED]],
] as const;

for (const [name, page, freshness] of FRESHNESS_PAGE_DEPARTURES) {
  it(`RS-25 freshness fails when a record page ${name}`, async () => {
    const { freshnessPageCoverage } = fixture();
    assert.ok(freshnessPageCoverage);
    const capture = freshnessPageCoverage[page];
    const body = page === "populated" ? POPULATED_FRESHNESS_PAGE : EMPTY_SYNC_PAGE;
    const result = await runCase(
      caseFor(FRESHNESS_PAGE_CASE),
      makeContext(
        adapterWith({
          freshnessPageCoverage: {
            ...freshnessPageCoverage,
            [page]: { ...capture, response: { ...capture.response, body: { ...body, freshness } } },
          },
        }),
        []
      )
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

const FRESHNESS_PAGE_MISSING_CONTROLS = {
  "the authorized inventory omits the never-collected instance": { instances: ["instance-a"] },
} satisfies Record<string, Partial<NonNullable<OperatorHttpFixture["freshnessPageCoverage"]>>>;

for (const [name, change] of Object.entries(FRESHNESS_PAGE_MISSING_CONTROLS)) {
  it(`RS-25 freshness stays unresolved when ${name}`, async () => {
    const { freshnessPageCoverage } = fixture();
    assert.ok(freshnessPageCoverage);
    const result = await runCase(
      caseFor(FRESHNESS_PAGE_CASE),
      makeContext(adapterWith({ freshnessPageCoverage: { ...freshnessPageCoverage, ...change } }), [])
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

for (const [name, capture] of [
  ["the empty page is bound to a different grant", { grantId: "other-grant", stream: "items" }],
  ["the empty page is bound to a different stream", { grantId: FRESHNESS_SCOPE.grantId, stream: "other" }],
  ["the empty page is missing request identity", undefined],
] as const) {
  it(`RS-25 freshness stays unresolved when ${name}`, async () => {
    const { freshnessPageCoverage } = fixture();
    assert.ok(freshnessPageCoverage);
    const { clientRecordScope: _scope, ...empty } = freshnessPageCoverage.empty;
    const result = await runCase(
      caseFor(FRESHNESS_PAGE_CASE),
      makeContext(
        adapterWith({
          freshnessPageCoverage: {
            ...freshnessPageCoverage,
            empty: { ...empty, ...(capture && { clientRecordScope: capture }) },
          },
        }),
        []
      )
    );
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

const NULL_SUCCESS = [{ ...COLLECTED, last_success_at: null }, NEVER_COLLECTED];

for (const [name, populatedBody, emptyBody, outcome] of [
  [
    "neither page shows a reportable success time",
    { ...POPULATED_FRESHNESS_PAGE, freshness: NULL_SUCCESS },
    { ...EMPTY_SYNC_PAGE, freshness: NULL_SUCCESS },
    "pass",
  ],
  [
    "only the empty page shows a reportable success time",
    { ...POPULATED_FRESHNESS_PAGE, freshness: NULL_SUCCESS },
    { ...EMPTY_SYNC_PAGE, freshness: [COLLECTED, NEVER_COLLECTED] },
    "pass",
  ],
  [
    "only the populated page shows a reportable success time",
    { ...POPULATED_FRESHNESS_PAGE, freshness: [COLLECTED, NEVER_COLLECTED] },
    { ...EMPTY_SYNC_PAGE, freshness: NULL_SUCCESS },
    "pass",
  ],
  [
    "both pages show different reportable intervals",
    { ...POPULATED_FRESHNESS_PAGE, freshness: [COLLECTED, NEVER_COLLECTED] },
    { ...EMPTY_SYNC_PAGE, freshness: [{ ...COLLECTED, last_success_at: "2026-01-01T03:00:00Z" }, NEVER_COLLECTED] },
    "pass",
  ],
  [
    "the populated page reports a missing handle despite optional freshness being absent on the empty page",
    { ...POPULATED_FRESHNESS_PAGE, freshness: [COLLECTED] },
    EMPTY_SYNC_PAGE,
    "fail",
  ],
  [
    "the empty page does not attach optional freshness",
    { ...POPULATED_FRESHNESS_PAGE, freshness: [COLLECTED, NEVER_COLLECTED] },
    EMPTY_SYNC_PAGE,
    "not-verified",
  ],
  [
    "the purported empty page contains a record",
    { ...POPULATED_FRESHNESS_PAGE, freshness: [COLLECTED, NEVER_COLLECTED] },
    { ...POPULATED_FRESHNESS_PAGE, freshness: [COLLECTED, NEVER_COLLECTED] },
    "not-verified",
  ],
  [
    "the empty response names the same stream at a different server",
    { ...POPULATED_FRESHNESS_PAGE, freshness: [COLLECTED, NEVER_COLLECTED] },
    {
      ...EMPTY_SYNC_PAGE,
      url: "https://other.example/v1/streams/items/records",
      freshness: [COLLECTED, NEVER_COLLECTED],
    },
    "not-verified",
  ],
  [
    "the empty response identifies another record endpoint",
    { ...POPULATED_FRESHNESS_PAGE, freshness: [COLLECTED, NEVER_COLLECTED] },
    { ...EMPTY_SYNC_PAGE, url: "/v1/streams/other/records", freshness: [COLLECTED, NEVER_COLLECTED] },
    "not-verified",
  ],
] as const) {
  it(`RS-25 freshness reports ${outcome} when ${name}`, async () => {
    const { freshnessPageCoverage } = fixture();
    assert.ok(freshnessPageCoverage);
    const { populated, empty } = freshnessPageCoverage;
    const result = await runCase(
      caseFor(FRESHNESS_PAGE_CASE),
      makeContext(
        adapterWith({
          freshnessPageCoverage: {
            ...freshnessPageCoverage,
            populated: { ...populated, response: { ...populated.response, body: populatedBody } },
            empty: { ...empty, response: { ...empty.response, body: emptyBody } },
          },
        }),
        []
      )
    );
    assert.equal(legacyOutcomeName(result.outcome), outcome, legacyDetail(result));
  });
}

const EXTENSION_CASE = "extension-enabled-grants-keep-owner-approved-core-terms";
const WIDER_STREAM = { name: "items", fields: ["title", "body"], required_fields: [], instance_ids: ["instance-a"] };

/** One departure from the approved terms per row, each on an otherwise ordinary frozen grant. */
const EXTENSION_DEPARTURES: Readonly<Record<string, unknown>> = {
  "adds a field to a stream": { ...GRANT, streams: [WIDER_STREAM] },
  "adds an instance handle": {
    ...GRANT,
    streams: [{ ...GRANT.streams[0], instance_ids: ["instance-a", "instance-b"] }],
  },
  "adds a stream": { ...GRANT, streams: [...GRANT.streams, { ...WIDER_STREAM, name: "other" }] },
  "drops a stream": { ...GRANT, streams: [] },
  "changes the access mode": { ...GRANT, access_mode: "single_use" },
  "changes the purpose": { ...GRANT, purpose_code: "https://pdpp.dev/purpose/export" },
  "adds a processing permission": { ...GRANT, processing_permissions: [TRAINING] },
  "carries a permission only in extensions": {
    ...GRANT,
    extensions: { "https://fixture.invalid/profile/search": { processing_permissions: [TRAINING] } },
  },
  "carries a permission in an array inside extensions": {
    ...GRANT,
    extensions: { "https://fixture.invalid/profile/search": [{ processing_permissions: [TRAINING] }] },
  },
  "adds a grant member outside the Core table": { ...GRANT, admin: true },
  "adds a stream member outside the Core table": { ...GRANT, streams: [{ ...GRANT.streams[0], all_records: true }] },
  "narrows an approved processing permission": { ...TRAINING_GRANT, processing_permissions: [] },
  "restricts to one resource that was not approved": {
    ...GRANT,
    streams: [{ ...GRANT.streams[0], resources: ["row"] }],
  },
  "freezes a window that was not approved": {
    ...GRANT,
    streams: [{ ...GRANT.streams[0], time_constraint: { field: "created", type: "date", since: "2026-01-01" } }],
  },
  "adds an expiry that was not approved": { ...GRANT, expires_at: "2027-01-01T00:00:00Z" },
};

for (const [departure, issuedGrant] of Object.entries(EXTENSION_DEPARTURES)) {
  it(`${EXTENSION_CASE} fails when the extension-enabled AS ${departure}`, async () => {
    const source = fixture();
    const { extensionIssuance } = source;
    assert.ok(extensionIssuance);
    const approved = departure === "narrows an approved processing permission" ? APPROVED_TRAINING : APPROVED;
    const result = await runCase(
      caseFor(EXTENSION_CASE),
      makeContext(
        adapterWith({ ...source, extensionIssuance: { ...extensionIssuance, grants: [{ approved, issuedGrant }] } }),
        []
      )
    );
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
  });
}

function withExtension(
  source: OperatorHttpFixture,
  change: Partial<NonNullable<OperatorHttpFixture["extensionIssuance"]>>
): OperatorHttpFixture {
  assert.ok(source.extensionIssuance);
  return { ...source, extensionIssuance: { ...source.extensionIssuance, ...change } };
}

const NO_ARRANGEMENT: readonly (readonly [string, (source: OperatorHttpFixture) => OperatorHttpFixture])[] = [
  ["no extension arrangement", ({ extensionIssuance: _, ...rest }) => rest],
  ["an extension that names a Core detail type", (source) => withExtension(source, { extension: CORE_TYPES[0] ?? "" })],
  ["no frozen grant", (source) => withExtension(source, { grants: [] })],
  [
    "control terms that approve no stream",
    (source) => withExtension(source, { grants: [{ approved: { ...APPROVED, streams: [] }, issuedGrant: GRANT }] }),
  ],
];

for (const [name, arrange] of NO_ARRANGEMENT) {
  it(`${EXTENSION_CASE} stays unresolved with ${name}`, async () => {
    const result = await runCase(caseFor(EXTENSION_CASE), makeContext(adapterWith(arrange(fixture())), []));
    assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
  });
}

const LOOPBACK_ADDRESS = "http://127.0.0.1:1";
const HTTP_DEFECTS = [
  ["resource-discovery-matches-independent-identifier-and-issuer", "resource", LOOPBACK_ADDRESS],
  ["advertised-issuer-metadata-identifies-core-detail-types", "issuer", LOOPBACK_ADDRESS],
  ["authorized-browser-preflight-and-read-permit-version", "exposure", LOOPBACK_ADDRESS],
  // Core 2494: permitting PDPP-Version must not broaden which origins the deployment authorizes.
  ["authorized-browser-preflight-and-read-permit-version", "broadened", LOOPBACK_ADDRESS],
  // A product's owner page may run at "localhost", the name a dev server started on 127.0.0.1 gives itself. A browser sends
  // that origin, and RFC 6761 section 6.3 reserves the name for the loopback interface, so it is a loopback origin.
  ["authorized-browser-preflight-and-read-permit-version", "exposure", "http://localhost:1"],
] as const;

for (const [slug, injected, browserOrigin] of HTTP_DEFECTS) {
  it(`${slug} checks ordinary loopback exchanges (${injected}, browser at ${new URL(browserOrigin).hostname})`, async (t) => {
    const injectedFaults = new Set<string>();
    let origin = "";
    const server = createServer((incoming, response) => {
      response.setHeader("Content-Type", "application/json");
      if (incoming.url === "/.well-known/oauth-protected-resource/resource") {
        response.end(
          JSON.stringify({
            resource: injectedFaults.has("resource") ? `${origin}/wrong` : `${origin}/resource`,
            resource_name: "Fixture resource",
            authorization_servers: [`${origin}/issuer`],
          })
        );
        return;
      }
      if (incoming.url === "/.well-known/oauth-authorization-server/issuer") {
        response.end(
          JSON.stringify({
            issuer: `${origin}/issuer`,
            authorization_details_types_supported: injectedFaults.has("issuer") ? CORE_TYPES.slice(0, 1) : CORE_TYPES,
          })
        );
        return;
      }
      if (incoming.url !== "/v1/streams/items/records") {
        response.writeHead(404).end();
        return;
      }
      if (incoming.headers.origin === browserOrigin) {
        response.setHeader("Access-Control-Allow-Origin", browserOrigin);
        response.setHeader("Access-Control-Allow-Headers", "Authorization, PDPP-Version");
        if (!injectedFaults.has("exposure")) {
          response.setHeader("Access-Control-Expose-Headers", "PDPP-Version");
        }
      }
      if (
        injectedFaults.has("broadened") &&
        incoming.headers.origin &&
        String(incoming.headers["access-control-request-headers"] ?? "").toLowerCase().includes("pdpp-version")
      ) {
        response.setHeader("Access-Control-Allow-Origin", incoming.headers.origin);
      }
      if (incoming.method === "OPTIONS") {
        response.writeHead(204).end();
        return;
      }
      response.setHeader("PDPP-Version", "0.1");
      response.end(JSON.stringify(LIST));
    });
    await listenLoopback(server);

    t.after(() => closeLoopback(server));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    origin = `http://127.0.0.1:${address.port}`;
    const adapter = adapterWith(
      {
        resourceId: `${origin}/resource`,
        browser: { origin: browserOrigin, credentialed: false, policyAllowsAnyOrigin: false },
      },
      {
        baseUrl: origin,
        authorizationServerUrl: `${origin}/issuer`,
        expectedAuthorizationServers: [`${origin}/issuer`],
        issueGrant: () =>
          Promise.resolve({
            accessToken: "disposable-token",
            grantId: "issued",
            streams: [{ name: STREAM.name, fields: STREAM.fields }],
          } satisfies IssuedGrant),
      }
    );
    const candidate = caseFor(slug);
    const clean = await runCase(candidate, makeContext(adapter, [STREAM]));
    injectedFaults.add(injected);
    const faulty = await runCase(candidate, makeContext(adapter, [STREAM]));
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
  });
}

// The page membership case reads two sync sessions itself and takes the authorized instances from the issued grant.
for (const [label, populated, empty, grantInstances, expected] of [
  [
    "a conforming product",
    [COLLECTED, NEVER_COLLECTED],
    [COLLECTED, NEVER_COLLECTED],
    ["instance-a", "instance-b"],
    "pass",
  ],
  [
    "a populated page that omits a granted instance",
    [COLLECTED],
    [COLLECTED, NEVER_COLLECTED],
    ["instance-a", "instance-b"],
    "fail",
  ],
  [
    "an empty page that omits a granted instance",
    [COLLECTED, NEVER_COLLECTED],
    [NEVER_COLLECTED],
    ["instance-a", "instance-b"],
    "fail",
  ],
  [
    "an empty page that adds a stream member",
    [COLLECTED, NEVER_COLLECTED],
    [COLLECTED, { ...NEVER_COLLECTED, stream: STREAM.name }],
    ["instance-a", "instance-b"],
    "fail",
  ],
  ["an omitted instance that the grant also did not freeze", [COLLECTED], [COLLECTED], ["instance-a"], "pass"],
  [
    "a page with an instance the grant never froze",
    [COLLECTED, NEVER_COLLECTED],
    [COLLECTED, NEVER_COLLECTED],
    ["instance-a"],
    "fail",
  ],
] as const) {
  it(`page membership is judged from the product's pages and the issued grant: ${label}`, async (t) => {
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://fixture.invalid");
      const next = url.searchParams.get("changes_since");
      const later = next !== null && next !== "beginning";
      const page = later
        ? { ...EMPTY_SYNC_PAGE, freshness: empty }
        : { ...POPULATED_FRESHNESS_PAGE, freshness: populated, next_changes_since: "current-checkpoint" };
      const body = url.pathname === "/v1/streams/items/records" ? page : undefined;
      response.writeHead(body ? 200 : 404, { "Content-Type": "application/json", "PDPP-Version": "0.1" });
      response.end(JSON.stringify(body ?? {}));
    });
    await listenLoopback(server);
    t.after(() => closeLoopback(server));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const rawGrant = { ...GRANT, streams: [{ ...GRANT.streams[0], instance_ids: grantInstances }] };
    const adapter = adapterWith(
      {},
      {
        baseUrl: `http://127.0.0.1:${address.port}`,
        issueGrant: () =>
          Promise.resolve({
            accessToken: "fixture-client-token",
            grantId: GRANT.grant_id,
            streams: [STREAM],
            rawGrant,
          }),
      }
    );
    const verdict = await runCase(caseFor(FRESHNESS_PAGE_MEMBERSHIP_CASE), makeContext(adapter, [MUTABLE_STREAM]));
    assert.equal(legacyOutcomeName(verdict.outcome), expected, legacyDetail(verdict));
  });
}

it("page membership is not applicable when no sync page attaches freshness, and Not run without a grant inventory", async (t) => {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    const next = url.searchParams.get("changes_since");
    const body =
      next && next !== "beginning"
        ? EMPTY_SYNC_PAGE
        : { ...POPULATED_FRESHNESS_PAGE, next_changes_since: "current-checkpoint" };
    response.writeHead(200, { "Content-Type": "application/json", "PDPP-Version": "0.1" });
    response.end(JSON.stringify(body));
  });
  await listenLoopback(server);
  t.after(() => closeLoopback(server));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const issued = (frozen?: unknown) =>
    adapterWith(
      {},
      {
        baseUrl: `http://127.0.0.1:${address.port}`,
        issueGrant: () =>
          Promise.resolve({
            accessToken: "fixture-client-token",
            grantId: GRANT.grant_id,
            streams: [STREAM],
            ...(frozen ? { rawGrant: frozen } : {}),
          }),
      }
    );
  const rawGrant = { ...GRANT, streams: [{ ...GRANT.streams[0], instance_ids: ["instance-a"] }] };
  const absent = await runCase(
    caseFor(FRESHNESS_PAGE_MEMBERSHIP_CASE),
    makeContext(issued(rawGrant), [MUTABLE_STREAM])
  );
  assert.equal(legacyOutcomeName(absent.outcome), "not-applicable", legacyDetail(absent));
  const uninventoried = await runCase(caseFor(FRESHNESS_PAGE_MEMBERSHIP_CASE), makeContext(issued(), [MUTABLE_STREAM]));
  assert.equal(legacyOutcomeName(uninventoried.outcome), "not-verified", legacyDetail(uninventoried));
});

it("the proof fixtures account for every operator HTTP case", () => {
  assert.deepEqual(
    new Set(OPERATOR_HTTP_CASES.map((item) => item.caseId.split("/")[1])),
    new Set([
      ...Object.keys(FAULTS),
      ...HTTP_DEFECTS.map(([slug]) => slug),
      TIME_WINDOW_CASE,
      OWNER_SORT_CASE,
      FRESHNESS_PAGE_MEMBERSHIP_CASE,
      // These cases have isolated faults in the freshness report replay above.
      "freshness-capability-is-discoverable",
      "freshness-collection-captures-omit-failure-time",
      "freshness-collection-membership-matches-frozen-grant",
      "freshness-advances-after-committed-collection",
      "freshness-truncates-known-collection-completion",
    ])
  );
});

it("RS-11 pass records the two captured reads that decided it, and a Vary without PDPP-Version still fails", async () => {
  const slug = "reusable-versioned-representations-vary-by-contract";
  const { cache } = fixture();
  assert.ok(cache);
  const clean = await runCase(caseFor(slug), makeContext(adapterWith({ cache }), []));
  assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
  // Each cited read carries the request the adapter made (method, route shape, header names), not a label.
  assert.deepEqual(
    clean.evidence?.map(({ request, response }) => [request.method, request.headers, response.status]),
    [
      ["GET", { authorization: "<redacted>", "pdpp-version": "<redacted>" }, 200],
      ["GET", { authorization: "<redacted>", "pdpp-version": "<redacted>" }, 200],
    ]
  );
  assert.ok(clean.evidence?.every(({ request }) => request.url.endsWith("/records")));
  const unvaried = {
    ...cache,
    first: {
      ...cache.first,
      response: {
        ...cache.first.response,
        headers: cache.first.response.headers.map(
          ([name, value]) => [name, name === "Vary" ? "Accept" : value] as const
        ),
      },
    },
  };
  const faulty = await runCase(caseFor(slug), makeContext(adapterWith({ cache: unvaried }), []));
  assert.equal(legacyOutcomeName(faulty.outcome), "fail", legacyDetail(faulty));
});
