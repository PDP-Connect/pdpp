// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { requestHeaderOnWire, requestUrlOnWire, responseJsonOnWire } from "../src/harness/http.ts";
import type { FixtureRecordWrite } from "../src/harness/record-operator-fixture.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { RECORD_CONTEXT_CASES } from "../src/tests/record-context.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const FILTER = "filter[label]";
const INVALID_CURSOR = { error: { code: "invalid_cursor", type: "invalid_request_error" } };
const INVALID_REQUEST = { error: { code: "invalid_request", type: "invalid_request_error" } };
const UNAVAILABLE = { error: { code: "temporarily_unavailable", type: "api_error" } };
const EXPIRED = { error: { code: "cursor_expired", type: "gone_error" } };
const SCOPE = { connector_id: "fixture-source", order: "asc" };

type Family = "page" | "sync";
type Behavior =
  | "bound"
  | "unbound"
  | "not-verified"
  | "ignored"
  | "wrong-refusal"
  | "unusable"
  | "missing-fixture"
  | "unscoped"
  | "truncated"
  | "wrong-continuation"
  | "wrong-value"
  | "wrong-contract"
  | "paged-sync"
  | "unavailable-control"
  | "missing-replay-token"
  | "foreign-control"
  | "foreign-replay"
  | "wrong-replay-code"
  | "wrong-replay-type"
  | "wrong-replay-status"
  | "unavailable-replay"
  | "bare-replay"
  | "expired-replay"
  | "rate-limited-replay"
  | "interrupted-replay";

async function observe(t: TestContext, family: Family, behavior: Behavior) {
  const subject = family === "page" ? "owner-page-cursor" : "owner-sync-checkpoint";
  const candidate = RECORD_CONTEXT_CASES.find((entry) => entry.caseId === `RS-21/${subject}-binds-exact-filter`);
  assert.ok(candidate);
  const records: FixtureRecordWrite[] = [];
  const issued = new Map<string, { filter: string | null; offset: number; sync: boolean }>();
  const comparisons: string[] = [];
  let filteredControlResumed = false;
  const fetch = t.mock.method(globalThis, "fetch", (url: URL) => {
    const params = url.searchParams;
    const filter = params.get(FILTER);
    const cursor = params.get("cursor");
    const since = params.get("changes_since");
    const previous = issued.get(cursor ?? since ?? "");
    const sync = since !== null || previous?.sync === true;
    const reply = (status: number, body: unknown, version = "0.1") =>
      Response.json(body, { headers: { "PDPP-Version": version }, status });
    if (filter !== null && behavior === "not-verified") {
      return reply(400, INVALID_REQUEST);
    }
    if (filter !== null && behavior === "wrong-refusal") {
      return reply(400, INVALID_CURSOR);
    }
    const filterChanged = previous !== undefined && previous.filter !== filter;
    if (filterChanged) {
      comparisons.push(url.toString());
      switch (behavior) {
        case "wrong-replay-code":
          return reply(400, INVALID_REQUEST);
        case "wrong-replay-type":
          return reply(400, { error: { ...INVALID_CURSOR.error, type: "api_error" } });
        case "wrong-replay-status":
          return reply(404, INVALID_CURSOR);
        case "bare-replay":
          return reply(400, null);
        case "unavailable-replay":
          return reply(503, UNAVAILABLE);
        case "expired-replay":
          return reply(410, EXPIRED);
        case "rate-limited-replay":
          return reply(429, { error: { code: "rate_limit_exceeded", type: "rate_limit_error" } });
        case "interrupted-replay":
          throw new Error("inert transport failure");
        case "unbound":
        case "foreign-replay":
          break;
        default:
          return reply(400, INVALID_CURSOR);
      }
    }
    if (previous && filter !== null && behavior === "unusable") {
      return reply(400, INVALID_CURSOR);
    }
    if (filter !== null && behavior === "unavailable-control") {
      return reply(503, UNAVAILABLE);
    }
    if (behavior === "missing-replay-token" && filter === null && filteredControlResumed) {
      return reply(503, UNAVAILABLE);
    }
    if (filter !== null && previous) {
      filteredControlResumed = true;
    }
    const visible =
      cursor === null && previous
        ? []
        : records.filter((row) => filter === null || behavior === "ignored" || row.data.label === filter);
    const offset = previous?.offset ?? 0;
    const limit = Number(params.get("limit") ?? "25");
    const end = offset + (sync && behavior === "paged-sync" ? 1 : limit);
    const hasMore = end < visible.length;
    const next = `fixture-${issued.size + 1}`;
    if (hasMore || sync) {
      issued.set(next, { filter, offset: hasMore ? end : 0, sync });
    }
    let page = visible.slice(offset, end);
    if (behavior === "truncated" && filter === null && !previous && limit === 100) {
      page = page.slice(0, 2);
    }
    if (behavior === "wrong-continuation" && cursor && filter !== null) {
      page = records.filter((row) => row.data.label !== filter);
    }
    if (behavior === "wrong-value" && cursor && filter !== null) {
      page = page.map((row) => ({ ...row, data: { ...row.data, label: "wrong-value" } }));
    }
    const data = page.map(({ key, data: fields }) => ({
      data: fields,
      id: key,
      instance_id: "fixture",
      stream: "items",
    }));
    if (
      behavior === "unscoped" ||
      (behavior === "foreign-control" && filter !== null) ||
      (behavior === "foreign-replay" && filterChanged)
    ) {
      data.push({
        data: { label: "unrelated-record" },
        id: "unrelated-record",
        instance_id: "unrelated",
        stream: "items",
      });
    }
    return reply(
      200,
      {
        data,
        has_more: hasMore,
        ...(hasMore && { next_cursor: next }),
        ...(!hasMore && sync && { next_changes_since: next }),
      },
      behavior === "wrong-contract" && cursor && filter !== null ? "0.2" : "0.1"
    );
  });
  const adapter: TargetAdapter = {
    baseUrl: "http://fixture.invalid",
    capabilities: {
      blobs: false,
      incrementalSync: true,
      ownerTokens: true,
      refreshTokens: false,
      selfExport: true,
      separatedDeployment: false,
      singleUseGrants: false,
      views: false,
    },
    issueGrant: () => Promise.resolve(null),
    ownerToken: () => Promise.resolve(null),
    ...(behavior !== "missing-fixture" && {
      recordOperatorFixture: () =>
        Promise.resolve({
          instanceId: "fixture",
          ownerQuery: SCOPE,
          ownerToken: "inert-owner",
          stream: "items",
          write: (row) => {
            records.push(row);
            return Promise.resolve("accepted");
          },
        }),
    }),
    revokeGrant: () => Promise.resolve(),
    roles: ["resource-server"],
    setup: () => Promise.resolve({ streams: [] }),
    targetId: "owner-filter-context-fixture",
    targetVersion: "1",
    teardown: () => Promise.resolve(),
  };
  const result = await runCase(candidate, makeContext(adapter, []));
  return { calls: fetch.mock.callCount(), comparisons, result };
}

for (const family of ["page", "sync"] as const) {
  for (const [behavior, outcome, detail] of [
    ["unbound", "fail", /exact filter.*returned 200/u],
    ["not-verified", "not-applicable", /does not offer owner filters \(measured\)/u],
    ["wrong-refusal", "not-verified", /exact-filter opening returned an unusable page/u],
    ["ignored", "not-verified", /exact-filter opening.*unexpected record/u],
    ["unusable", "not-verified", /exact-filter opening.*(?:unusable page|did not resume)/u],
    ["missing-fixture", "not-verified", /recordOperatorFixture/u],
    ["unscoped", "not-verified", /empty scoped owner opening/u],
    ["truncated", "not-verified", /unfiltered opening ended before returning 1 expected/u],
    ["unavailable-control", "not-verified", /exact-filter opening returned an unusable page \(HTTP 503\)/u],
    ["missing-replay-token", "not-verified", /unfiltered opening did not issue a fresh token/u],
    ["foreign-control", "not-verified", /control returned a record outside/u],
  ] as const) {
    it(`owner ${family} distinguishes ${behavior} filter evidence`, async (t) => {
      const { calls, comparisons, result } = await observe(t, family, behavior);
      assert.equal(legacyOutcomeName(result.outcome), outcome, legacyDetail(result));
      assert.match(legacyDetail(result), detail);
      assert.equal(comparisons.length, behavior === "unbound" ? 1 : 0);
      if (behavior === "not-verified") {
        const { applicability } = result;
        assert.equal(applicability?.condition?.coreLine, 2234);
        const sibling = `legacy:RS-21/owner-${family === "page" ? "page-cursor" : "sync-checkpoint"}-binds-subject-stream-fields-view-and-order`;
        assert.ok(
          applicability?.recordEvidenceGap?.includes(sibling),
          applicability?.recordEvidenceGap ?? "no gap text"
        );
        assert.ok(
          applicability?.recordEvidenceGap?.includes(
            "legacy:RS-21/client-page-cursor-binds-grant-stream-fields-and-order"
          )
        );
      }
      if (behavior === "missing-fixture" || behavior === "unscoped") {
        assert.equal(calls, behavior === "missing-fixture" ? 0 : 1);
        assert.equal(result.evidence, undefined);
      } else {
        const evidence = result.evidence ?? [];
        assert.equal(evidence.length, calls - (behavior === "foreign-control" ? 2 : 1));
        if (behavior === "not-verified" || behavior === "unavailable-control" || behavior === "missing-replay-token") {
          assert.deepEqual(
            JSON.parse(evidence.at(-1)?.response.body ?? "{}"),
            behavior === "not-verified" ? INVALID_REQUEST : UNAVAILABLE
          );
        }
      }
    });
  }

  for (const [behavior, outcome, detail, status] of [
    ["wrong-replay-code", "fail", /returned 400 invalid_request /u, 400],
    ["wrong-replay-type", "fail", /returned 400 invalid_cursor api_error/u, 400],
    ["wrong-replay-status", "fail", /returned 404 invalid_cursor /u, 404],
    ["unavailable-replay", "not-verified", /HTTP 503/u, 503],
    ["expired-replay", "not-verified", /HTTP 410 cursor_expired/u, 410],
    ["rate-limited-replay", "not-verified", /HTTP 429/u, 429],
    ["interrupted-replay", "not-verified", /could not finish the HTTP exchange/u, undefined],
    ["foreign-replay", "fail", /comparison returned a record outside/u, undefined],
  ] as const) {
    it(`owner ${family} distinguishes ${behavior} during the changed-filter replay`, async (t) => {
      const { calls, comparisons, result } = await observe(t, family, behavior);
      assert.equal(legacyOutcomeName(result.outcome), outcome, legacyDetail(result));
      assert.match(legacyDetail(result), detail);
      assert.equal(comparisons.length, 1);
      const evidence = result.evidence ?? [];
      assert.equal(evidence.length, calls - (status === undefined ? 2 : 1));
      const last = evidence.at(-1);
      if (status === undefined) {
        assert.ok(evidence.every((exchange) => requestUrlOnWire(exchange) !== comparisons[0]));
      } else {
        assert.ok(last);
        assert.equal(requestUrlOnWire(last), comparisons[0]);
        assert.ok([...new URL(last.request.url).searchParams.values()].every((value) => value === "<redacted>"));
        assert.equal(last.response.status, status);
        if (behavior === "expired-replay" || behavior === "unavailable-replay") {
          assert.deepEqual(
            JSON.parse(last.response.body ?? "{}"),
            behavior === "expired-replay" ? EXPIRED : UNAVAILABLE
          );
        }
      }
    });
  }
}

for (const [behavior, outcome, detail] of [
  ["wrong-continuation", "not-verified", /exact-filter opening with pagination.*unexpected record/u],
  ["wrong-value", "not-verified", /exact-filter opening with pagination.*incorrect filter field value/u],
  ["wrong-contract", "not-verified", /Core HTTP 0.1 was not confirmed/u],
] as const) {
  it(`owner page skips the comparison after ${behavior} in the filtered control`, async (t) => {
    const { comparisons, result } = await observe(t, "page", behavior);
    assert.equal(legacyOutcomeName(result.outcome), outcome, legacyDetail(result));
    assert.match(legacyDetail(result), detail);
    assert.equal(comparisons.length, 0);
    assert.ok(result.evidence?.length);
  });
}

for (const [family, behavior] of [
  ["page", "bound"],
  ["sync", "bound"],
  ["sync", "paged-sync"],
] as const) {
  it(`owner ${family} captures both controls and the exact filter substitution with ${behavior} responses`, async (t) => {
    const { comparisons, result } = await observe(t, family, behavior);
    assert.equal(legacyOutcomeName(result.outcome), "pass", legacyDetail(result));
    assert.equal(comparisons.length, 1);
    const evidence = result.evidence ?? [];
    const replay = evidence.at(-1);
    assert.ok(replay);
    assert.equal(requestUrlOnWire(replay), comparisons[0]);
    assert.equal(replay.response.status, 400);
    assert.deepEqual(JSON.parse(replay.response.body ?? "{}"), INVALID_CURSOR);
    const tokenParam = family === "page" ? "cursor" : "changes_since";
    const tokenField = family === "page" ? "next_cursor" : "next_changes_since";
    const filterQuery = new URL(requestUrlOnWire(replay) ?? "").searchParams;
    assert.equal(filterQuery.get(FILTER), "filter-match");
    const issued = filterQuery.get(tokenParam);
    assert.ok(issued);
    const origin = evidence.find(
      (entry) => (responseJsonOnWire(entry) as Record<string, unknown> | undefined)?.[tokenField] === issued
    );
    assert.ok(origin);
    assert.equal(new URL(requestUrlOnWire(origin) ?? "").searchParams.get(FILTER), null);
    for (const exchange of evidence) {
      const { request } = exchange;
      const params = new URL(requestUrlOnWire(exchange) ?? "").searchParams;
      assert.equal(params.get("connector_id"), SCOPE.connector_id);
      assert.equal(params.get("order"), SCOPE.order);
      assert.equal(requestHeaderOnWire(exchange, "pdpp-version"), "0.1");
      assert.equal(request.headers["pdpp-version"], "<redacted>");
      assert.equal(request.headers.authorization, "<redacted>");
    }
    const filteredControlRows = evidence
      .slice(0, -1)
      .filter((exchange) => {
        const params = new URL(requestUrlOnWire(exchange) ?? "").searchParams;
        return params.has(FILTER) && (family === "sync" || params.get("limit") === "1");
      })
      .flatMap((exchange) => {
        const body = responseJsonOnWire(exchange) as { data: { id: string; data: { label: string } }[] };
        return body.data.map(({ id, data }) => [id, data.label]);
      });
    assert.deepEqual(filteredControlRows, [
      ["filter-first", "filter-match"],
      ["filter-second", "filter-match"],
    ]);
  });
}

it("an unreadable exact-filter refusal is not a mismatch verdict", async (t) => {
  const result = await observe(t, "page", "bare-replay");
  assert.equal(legacyOutcomeName(result.result.outcome), "not-verified");
});
