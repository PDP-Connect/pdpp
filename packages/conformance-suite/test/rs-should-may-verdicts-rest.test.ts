// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import type { PdppResponse } from "../src/harness/http.ts";
import { isCursorExpired } from "../src/harness/http.ts";
import { ACCESS_CASES } from "../src/tests/resource-family-access.ts";
import { FRESHNESS_CASES } from "../src/tests/resource-family-freshness.ts";
import { matchesResourceError, Observation, resourceDecision } from "../src/tests/resource-family-kit.ts";

const ORIGIN = "https://fixture.invalid";
const FAMILY = {
  resource: ORIGIN,
  queryBase: `${ORIGIN}/v1`,
  ownerToken: "inert-owner-fixture",
  fixture: {
    cast: { instances: { first: "first", second: "second" }, streams: { primary: "samples", related: "other" } },
    ownerAuthorizedInstances: { samples: ["first", "second"] },
  },
  grant: () => Promise.resolve({ token: "inert-client-fixture", issuedGrant: {} }),
} as unknown as ResourcesFamily;

function reply(status: number, json: unknown): PdppResponse {
  const text = JSON.stringify(json);
  return {
    status,
    json,
    text,
    body: new TextEncoder().encode(text),
    headers: new Headers({ "Request-Id": "fixture-reply" }),
    evidence: { request: { method: "GET", url: ORIGIN, headers: {} }, response: { status, body: "{}", headers: {} } },
  };
}

const response = (status: number, code: string, type?: string) =>
  reply(status, { error: { code, ...(type === undefined ? {} : { type }) } });

function list(freshness: unknown) {
  return reply(200, {
    object: "list",
    data: [{ id: "sample-1", instance_id: "first", data: {} }],
    freshness,
    has_more: false,
  });
}

function attachReplies(
  t: TestContext,
  answers: (path: string, options: Parameters<Observation["get"]>[2]) => PdppResponse
): void {
  t.mock.method(Observation.prototype, "adopt", function (this: Observation) {
    this.cite("In-process observation of a synthetic response");
  });
  t.mock.method(
    Observation.prototype,
    "get",
    function (this: Observation, _family: ResourcesFamily, path: string, options: Parameters<Observation["get"]>[2]) {
      this.cite("In-process synthetic response");
      return Promise.resolve(answers(path, options));
    }
  );
}

async function freshnessRecords(t: TestContext, clientFreshness: unknown, ownerFailureAt: unknown) {
  const owner = [
    { instance_id: "first", last_success_at: null, last_failure_at: ownerFailureAt },
    { instance_id: "second", last_success_at: null },
  ];
  attachReplies(t, (path, options) => {
    const freshness = options?.token === FAMILY.ownerToken ? owner : clientFreshness;
    if (path === "/streams") {
      return reply(200, { object: "list", data: [{ name: "samples", freshness }], has_more: false });
    }
    return list(freshness);
  });
  const testCase = FRESHNESS_CASES.find(({ caseId }) =>
    caseId.endsWith("/freshness-lists-each-authorized-instance-once")
  );
  assert.ok(testCase);
  const outcomes = await testCase.run(FAMILY);
  assert.ok("byRecord" in outcomes);
  return outcomes.byRecord;
}

test("Core 2175 MAY attach freshness (8.10-1); its separate conditional instance duty (2179) can still fail", async (t) => {
  const found = await freshnessRecords(t, { unexpected: "not an array" }, null);
  assert.equal(found["8.10-1"]?.outcome, "not-verified");
  assert.equal(found["8.L2179a"]?.outcome, "fail");
});

test("Core 2193 MAY carry owner failure time (8.10-10); the client MUST NOT return it", async (t) => {
  const found = await freshnessRecords(
    t,
    [
      { instance_id: "first", last_success_at: null, last_failure_at: "2026-01-01T00:00:00Z" },
      { instance_id: "second", last_success_at: null },
    ],
    "not-an-instant"
  );
  assert.equal(found["8.10-10"]?.outcome, "not-verified");
  assert.equal(found["8.L2185a"]?.outcome, "fail");
  assert.equal(found["8.L2193a"]?.outcome, "fail");
});

test("Core 2434b judges the inactive token code separately from the explicit 2418 table shape", async (t) => {
  attachReplies(t, (path, options) => {
    if (path === "/streams") {
      return response(401, "authentication_error", options?.token === undefined ? undefined : "unknown-category");
    }
    if (path === "/streams/other") {
      return response(403, "grant_stream_not_allowed", "permission_error");
    }
    if (!path.endsWith("/records")) {
      return response(404, "not_found", "not_found_error");
    }
    if (options?.query?.cursor) {
      return response(400, "invalid_cursor", "invalid_request_error");
    }
    if (options?.query?.limit === "abc") {
      return response(400, "invalid_request", "invalid_request_error");
    }
    return list([]);
  });
  const testCase = ACCESS_CASES.find(({ caseId }) => caseId === "RS-6/structured-errors");
  assert.ok(testCase);
  const outcomes = await testCase.run(FAMILY);
  assert.ok("byRecord" in outcomes);
  assert.equal(outcomes.byRecord["8.L2434b"]?.outcome, "pass");
  assert.equal(outcomes.byRecord["8.L2418a"]?.outcome, "fail");
});

test("A code-only refusal does not require a type, but a wrong code/status and Core 2417's explicit type still fail", () => {
  assert.equal(matchesResourceError(response(400, "invalid_request"), "invalid_request"), true);
  assert.equal(matchesResourceError(response(400, "invalid_request", "unknown-category"), "invalid_request"), true);
  assert.equal(matchesResourceError(response(403, "invalid_request"), "invalid_request"), false);
  assert.equal(matchesResourceError(response(400, "invalid_cursor"), "invalid_request"), false);
  assert.equal(matchesResourceError(response(400, "unsupported_version"), "unsupported_version"), false);
  assert.equal(
    matchesResourceError(response(400, "unsupported_version", "invalid_request_error"), "unsupported_version"),
    true
  );
});

test("429 and 5xx stay non-decisions; allowed 410 still supplies no resumed records", () => {
  assert.equal(
    resourceDecision(response(429, "rate_limit_exceeded"), () => true, "a deciding reply").decision,
    "non-decision"
  );
  assert.equal(resourceDecision(response(503, "api_error"), () => true, "a deciding reply").decision, "non-decision");
  assert.equal(isCursorExpired(response(410, "cursor_expired")), true);
});
