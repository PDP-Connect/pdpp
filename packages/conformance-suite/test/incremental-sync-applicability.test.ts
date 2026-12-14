// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-7/RS-8 (and the RS-6 cursor-token-space case) must derive applicability
// from the seeded stream inventory, not from the target's self-reported
// `incrementalSync` capability flag.
//
// Protected risk: Core Section 4 and Section 9 RS item 7 bind incremental
// sync to every stream a target serves — it is not an optional
// feature a target opts into. Gating `appliesWhen` on
// `adapter.capabilities.incrementalSync` let a target that serves
// mutable-state data hide the whole requirement as `unsupported` merely by
// leaving that boolean false, which is exactly the shape of a false
// declaration this suite exists to catch rather than trust.
//
// A cheaper test (asserting the catalogue's `appliesWhen` prose, or unit
// testing `hasMutableStateStream` in isolation) would miss the regression:
// the defect lived in the runner wiring a case's `appliesWhen` to the wrong
// signal, which only shows up by running a case against a real adapter and
// inspecting the outcome the runner actually produces.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { describe, it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { requestUrlOnWire } from "../src/harness/http.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { joinEnumeration } from "../src/tests/query-surface.ts";
import { assessClause } from "../src/report/requirements.ts";
import { clauseById } from "../src/requirements/matrix.ts";
import { DEFAULT_FIXTURES, SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import type { StreamFixture } from "../src/targets/self-test-server.ts";
import { QUERY_SURFACE_CASES } from "../src/tests/query-surface.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

function caseById(caseId: string) {
  const found = QUERY_SURFACE_CASES.find((c) => c.caseId === caseId);
  assert.ok(found, `No case with id ${caseId}`);
  return found;
}

async function runAgainst(caseId: string, fixtures: readonly StreamFixture[]) {
  const adapter = new SelfTestAdapter(fixtures);
  const { streams } = await adapter.setup();
  try {
    return await runCase(caseById(caseId), makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
  }
}

// DEFAULT_FIXTURES already carries mutable_state ("conversations") and
// append_only ("messages"), and the self-test target always declares
// `incrementalSync: false` — that mismatch is the exact scenario the fix
// must not let through as `unsupported`.
const MUTABLE_PLUS_APPEND_ONLY = DEFAULT_FIXTURES;

const APPEND_ONLY_ONLY: readonly StreamFixture[] = DEFAULT_FIXTURES.filter((f) => f.semantics === "append_only");

describe("RS-7/RS-8 applicability derives from seeded inventory and the kind of operation", () => {
  it("stays applicable when a mutable_state stream is seeded, even though incrementalSync is false", async () => {
    for (const caseId of [
      "RS-7/deletion-surfaces-as-a-tombstone",
      "RS-8/terminal-page-carries-next-changes-since",
      "RS-6/cursor-not-accepted-as-changes-since",
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: each case runs against its own isolated adapter instance.
      const result = await runAgainst(caseId, MUTABLE_PLUS_APPEND_ONLY);
      assert.notEqual(
        result.outcome,
        "not-verified",
        `${caseId} must not be "not-verified" when a mutable_state stream is seeded: the target's ` +
          "false incrementalSync declaration must not hide a requirement its own data obligates."
      );
    }
  });

  it("runs RS-7 and RS-8 to a definite verdict against a seeded mutable_state stream", async () => {
    // Both cases previously asserted the self-test target's own defect: RS-8
    // "fail" (it served no next_changes_since) and RS-7 "not-verified" (it could not
    // produce a resume token to delete against). The target now implements
    // `changes_since` and tombstones, so both pass.
    //
    // What is asserted here instead is the property that survives a fix: given
    // a seeded mutable_state stream, neither case may report `unsupported`.
    // That outcome would claim the requirement does not bind this target at
    // all, which is exactly the false exemption this file exists to prevent —
    // and it is reachable only by gating `appliesWhen` on the target's own
    // `incrementalSync` boolean instead of on the data it actually serves.
    for (const caseId of ["RS-7/deletion-surfaces-as-a-tombstone", "RS-8/terminal-page-carries-next-changes-since"]) {
      // biome-ignore lint/performance/noAwaitInLoops: each case runs against its own isolated adapter instance.
      const result = await runAgainst(caseId, MUTABLE_PLUS_APPEND_ONLY);
      assert.equal(
        legacyOutcomeName(result.outcome),
        "pass",
        `${caseId} must pass against the self-test target, which serves a mutable_state stream and implements ` +
          `changes_since. Got "${result.outcome}": ${legacyDetail(result)}`
      );
    }
  });

  it("reports the RS-6 cursor-space case as pass once the fixture can issue a page cursor", async () => {
    // This case previously skipped alongside RS-7, for a different reason that
    // has since stopped holding: it needs a PAGE cursor to present in the
    // changes_since slot, and the self-test server used to return has_more:
    // false with no next_cursor, so there was never one to present. Now that
    // the fixture paginates (for the order-mismatch case at clause 8.9-11) the
    // cursor exists, the case runs to completion, and the fixture correctly
    // refuses it — distinct token spaces, per Section 8.
    //
    // This is the assertion that would catch a regression in either half: a
    // fixture that stopped paginating would skip here, and one that went back
    // to serving a page cursor as a sync token would fail.
    const result = await runAgainst("RS-6/cursor-not-accepted-as-changes-since", MUTABLE_PLUS_APPEND_ONLY);
    assert.equal(
      legacyOutcomeName(result.outcome),
      "pass",
      'RS-6/cursor-not-accepted-as-changes-since must report "pass": a real page cursor is now obtainable ' +
        "from the fixture, and offering it as changes_since must be refused rather than served."
    );
  });

  it("requires a terminal sync token and a deletion tombstone on append-only streams", async () => {
    const terminal = await runAgainst("RS-8/terminal-page-carries-next-changes-since", APPEND_ONLY_ONLY);
    assert.equal(legacyOutcomeName(terminal.outcome), "pass", legacyDetail(terminal));
    const deletion = await runAgainst("RS-7/deletion-surfaces-as-a-tombstone", APPEND_ONLY_ONLY);
    assert.equal(legacyOutcomeName(deletion.outcome), "pass", legacyDetail(deletion));
  });
});

it("an empty fixture inventory is missing evidence, not append-only inapplicability", async () => {
  const outcomes = await Promise.all(
    [
      "RS-7/deletion-surfaces-as-a-tombstone",
      "RS-8/terminal-page-carries-next-changes-since",
      "RS-6/cursor-not-accepted-as-changes-since",
    ].map(async (caseId) => legacyOutcomeName((await runAgainst(caseId, [])).outcome))
  );
  assert.deepEqual(outcomes, ["not-verified", "not-verified", "not-verified"]);
});

// Core §4.4 requires the resume field to be absent until the terminal page.
// The existing first-page defect cannot detect a walk that misses page two.
// This loopback server serves the same pages in both runs, with one field
// added on page two in the defective run. A null value still exposes the field.
for (const [scenario, pageCount, outcome, observedPages] of [
  ["complete three-page walk", 3, "pass", 3],
  ["premature field on page two of three", 3, "fail", 2],
  ["page two falsely claims to be terminal", 3, "not-verified", 2],
  ["page two drops a record and omits a checkpoint", 3, "not-verified", 2],
  ["terminal page repeats an earlier record identity", 3, "not-verified", 3],
  ["record inventory is unavailable", 3, "not-verified", 3],
  ["premature field with no record inventory", 3, "fail", 2],
  ["walk exceeds the continuation budget", 52, "not-verified", 51],
  ["no non-terminal page", 1, "not-verified", 1],
  ["terminal page omits the checkpoint", 3, "not-verified", 3],
  ["continuation is refused", 3, "fail", 2],
  ["continuation is rejected as unauthorized", 3, "not-verified", 2],
] as const) {
  it(`RS-8 ordinary sync reports ${scenario}`, async (t) => {
    const stream: SeededStream = {
      name: "events",
      fields: ["id"],
      primaryKey: ["id"],
      recordCount: pageCount,
      semantics: "append_only",
    };
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://fixture.invalid");
      const cursor = url.searchParams.get("cursor");
      const page = cursor === null ? 1 : Number(cursor.slice("page-".length));
      url.searchParams.sort();
      // Core 2247: a continuation carries the first page's context, including its changes_since token.
      const expectedQuery =
        page === 1 ? "changes_since=beginning&limit=1" : `changes_since=beginning&cursor=page-${page}&limit=1`;
      response.setHeader("PDPP-Version", "0.1");
      response.setHeader("Content-Type", "application/json");
      if (
        request.method !== "GET" ||
        url.pathname !== "/v1/streams/events/records" ||
        request.headers.authorization !== "Bearer fixture-grant" ||
        url.searchParams.toString() !== expectedQuery ||
        !Number.isInteger(page) ||
        page < 1 ||
        page > pageCount
      ) {
        response.writeHead(400).end(JSON.stringify({ error: { code: "invalid_request" } }));
        return;
      }
      if (page === 2 && scenario === "continuation is refused") {
        response.writeHead(400).end(JSON.stringify({ error: { code: "invalid_cursor" } }));
        return;
      }
      if (page === 2 && scenario === "continuation is rejected as unauthorized") {
        response.writeHead(401).end(JSON.stringify({ error: { code: "invalid_token" } }));
        return;
      }
      const earlyTerminal =
        page === 2 &&
        (scenario === "page two falsely claims to be terminal" ||
          scenario === "page two drops a record and omits a checkpoint");
      const hasMore = page < pageCount && !earlyTerminal;
      const recordPage = page === 3 && scenario === "terminal page repeats an earlier record identity" ? 2 : page;
      const id = `event-${String(pageCount - recordPage + 1).padStart(2, "0")}`;
      response.end(
        JSON.stringify({
          object: "list",
          url: url.pathname,
          data: [{ object: "record", stream: stream.name, instance_id: "fixture-instance", id, data: { id } }],
          freshness: [{ instance_id: "fixture-instance", last_success_at: null }],
          has_more: hasMore,
          ...(hasMore && { next_cursor: `page-${page + 1}` }),
          ...(!hasMore &&
            scenario !== "terminal page omits the checkpoint" &&
            scenario !== "page two drops a record and omits a checkpoint" && { next_changes_since: "checkpoint" }),
          ...(page === 2 &&
            (scenario === "premature field on page two of three" ||
              scenario === "premature field with no record inventory") && { next_changes_since: null }),
        })
      );
    });
    await listenLoopback(server);
    t.after(() => closeLoopback(server));

    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const visibleRecords = Array.from({ length: pageCount }, (_, i) => ({
      id: `event-${String(i + 1).padStart(2, "0")}`,
      instanceId: "fixture-instance",
    }));
    const adapter: TargetAdapter = {
      baseUrl: `http://127.0.0.1:${address.port}`,
      targetId: "rs-8-sync-fixture",
      targetVersion: "1",
      roles: ["resource-server"],
      capabilities: {
        blobs: false,
        incrementalSync: true,
        ownerTokens: false,
        refreshTokens: false,
        selfExport: false,
        separatedDeployment: false,
        singleUseGrants: false,
        views: false,
      },
      setup: () => Promise.resolve({ streams: [stream] }),
      teardown: () => Promise.resolve(),
      ownerToken: () => Promise.resolve(null),
      revokeGrant: () => Promise.resolve(),
      issueGrant: () =>
        Promise.resolve({
          accessToken: "fixture-grant",
          grantId: "fixture-grant-id",
          ...(scenario !== "record inventory is unavailable" &&
            scenario !== "premature field with no record inventory" && {
              beginningSyncInventory: { stream: stream.name, records: visibleRecords },
            }),
          streams: [{ name: stream.name, fields: stream.fields }],
        }),
    };
    const result = await runCase(caseById("RS-8/no-sync-token-before-terminal-page"), makeContext(adapter, [stream]));
    assert.equal(legacyOutcomeName(result.outcome), outcome, legacyDetail(result));
    assert.equal(result.evidence?.length, observedPages);
    const clause = clauseById("4.4-15");
    assert.ok(clause);
    const placementReport = assessClause(clause, new Map([[result.caseId, result]]), new Set(["resource-server"]));
    assert.equal(legacyOutcomeName(placementReport.result), outcome);
    assert.equal(placementReport.testedOn?.[0]?.exchanges.length, outcome === "pass" ? observedPages : undefined);
    if (
      scenario === "complete three-page walk" ||
      scenario === "page two falsely claims to be terminal" ||
      scenario === "page two drops a record and omits a checkpoint" ||
      scenario === "terminal page repeats an earlier record identity"
    ) {
      const enumeration = await runCase(
        caseById("RS-7/beginning-sync-returns-known-visible-records"),
        makeContext(adapter, [stream])
      );
      const complete = scenario === "complete three-page walk";
      assert.equal(legacyOutcomeName(enumeration.outcome), complete ? "pass" : "fail", legacyDetail(enumeration));
      assert.equal(enumeration.evidence?.length, observedPages);
      const enumerationClause = clauseById("4.4-17");
      assert.ok(enumerationClause);
      const enumerationReport = assessClause(
        enumerationClause,
        new Map([[enumeration.caseId, enumeration]]),
        new Set(["resource-server"])
      );
      assert.equal(enumerationReport.result, complete ? "pass" : "fail");
      assert.equal(enumerationReport.testedOn?.[0]?.exchanges.length, complete ? observedPages : undefined);
      if (!complete) {
        assert.ok(legacyDetail(enumeration).includes("1 of 3 independently known visible records still missing"));
        assert.equal(
          legacyDetail(enumeration).includes("supplied a checkpoint"),
          scenario !== "page two drops a record and omits a checkpoint"
        );
      }
    }
    if (outcome === "fail") {
      assert.ok(
        legacyDetail(result).includes(scenario === "continuation is refused" ? "returned 400" : "page 2"),
        legacyDetail(result)
      );
      const last = result.evidence?.at(-1);
      assert.ok(last);
      assert.equal(new URL(requestUrlOnWire(last) ?? "").searchParams.get("cursor"), "page-2");
      assert.equal(new URL(last.request.url).searchParams.get("cursor"), "<redacted>");
    }
  });
}

// Each synthetic stream has an independent pre-request inventory and grant.
const TWO_STREAM_RECORD_ROUTE = /^\/v1\/streams\/(?<name>[ab])\/records$/u;
for (const [order, missing, omitInventory, expected] of [
  [["a", "b"], "b", null, "fail"],
  [["b", "a"], "b", null, "fail"],
  [["a", "b"], null, null, "pass"],
  [["a", "b"], null, "b", "pass"],
  [["b", "a"], null, "b", "pass"],
  [["b", "a"], "a", "b", "fail"],
  [["a", "b"], null, "ab", "not-verified"],
] as const) {
  it(`RS-7 judges every inventoried stream and never counts an uninventoried one (${order.join(",")}; missing=${missing}; unknown=${omitInventory})`, async (t) => {
    const streams: SeededStream[] = order.map((name) => ({
      name,
      fields: ["id"],
      primaryKey: ["id"],
      recordCount: 1,
      semantics: "append_only",
    }));
    const identities = new Map([
      ["a", { instanceId: "first-instance", id: "first-key" }],
      ["b", { instanceId: "second-instance", id: "second-key" }],
    ]);
    const grants: string[] = [];
    const reads: string[] = [];
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? "/", "http://fixture.invalid");
      const name = TWO_STREAM_RECORD_ROUTE.exec(url.pathname)?.groups?.name;
      const row = name ? identities.get(name) : undefined;
      response.setHeader("PDPP-Version", "0.1");
      response.setHeader("Content-Type", "application/json");
      url.searchParams.sort();
      if (
        !(name && row) ||
        request.method !== "GET" ||
        request.headers.authorization !== `Bearer grant-${name}` ||
        url.searchParams.toString() !== "changes_since=beginning&limit=1"
      ) {
        response.writeHead(400).end(JSON.stringify({ error: { code: "invalid_request" } }));
        return;
      }
      reads.push(name);
      response.end(
        JSON.stringify({
          object: "list",
          url: url.pathname,
          data:
            missing === name
              ? []
              : [{ object: "record", stream: name, instance_id: row.instanceId, id: row.id, data: { id: row.id } }],
          freshness: [{ instance_id: row.instanceId, last_success_at: null }],
          has_more: false,
          next_changes_since: `checkpoint-${name}`,
        })
      );
    });
    await listenLoopback(server);
    t.after(() => closeLoopback(server));

    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const adapter: TargetAdapter = {
      baseUrl: `http://127.0.0.1:${address.port}`,
      targetId: "rs-7-two-stream-fixture",
      targetVersion: "1",
      roles: ["resource-server"],
      capabilities: {
        blobs: false,
        incrementalSync: true,
        ownerTokens: false,
        refreshTokens: false,
        selfExport: false,
        separatedDeployment: false,
        singleUseGrants: false,
        views: false,
      },
      setup: () => Promise.resolve({ streams }),
      teardown: () => Promise.resolve(),
      ownerToken: () => Promise.resolve(null),
      revokeGrant: () => Promise.resolve(),
      issueGrant: (request) => {
        const [stream] = request.streams;
        assert.ok(stream);
        assert.equal(request.streams.length, 1);
        assert.deepEqual(stream.fields, ["id"]);
        const { name } = stream;
        const record = identities.get(name);
        assert.ok(record);
        grants.push(name);
        return Promise.resolve({
          accessToken: `grant-${name}`,
          grantId: `id-${name}`,
          ...(!omitInventory?.includes(name) && { beginningSyncInventory: { stream: name, records: [record] } }),
          streams: [{ name, fields: ["id"] }],
        });
      },
    };
    const result = await runCase(
      caseById("RS-7/beginning-sync-returns-known-visible-records"),
      makeContext(adapter, streams)
    );
    assert.equal(legacyOutcomeName(result.outcome), expected, legacyDetail(result));
    assert.deepEqual(grants, [...order]);
    assert.deepEqual(
      reads,
      order.filter((name) => !omitInventory?.includes(name))
    );
    assert.deepEqual(
      (result.evidence ?? []).map((item) => new URL(requestUrlOnWire(item) ?? "").pathname),
      reads.map((name) => `/v1/streams/${name}/records`)
    );
    if (expected === "fail") {
      assert.ok(legacyDetail(result).includes(`Stream "${missing}":`), legacyDetail(result));
    }
    if (expected === "not-verified") {
      // No stream has an inventory: nothing was read, and each stream is named as not covered.
      for (const name of omitInventory ?? "") {
        assert.ok(legacyDetail(result).includes(`"${name}"`), legacyDetail(result));
      }
    }
    const clause = clauseById("4.4-17");
    assert.ok(clause);
    const enumerationReport = assessClause(clause, new Map([[result.caseId, result]]), new Set(["resource-server"]));
    assert.equal(legacyOutcomeName(enumerationReport.result), expected);
    assert.equal(enumerationReport.testedOn?.[0]?.exchanges.length, expected === "pass" ? reads.length : undefined);
    if (expected === "pass") {
      grants.length = 0;
      reads.length = 0;
      const placement = await runCase(
        caseById("RS-8/no-sync-token-before-terminal-page"),
        makeContext(adapter, streams)
      );
      assert.equal(
        legacyOutcomeName(placement.outcome),
        "not-verified",
        "one terminal page cannot observe early checkpoint placement"
      );
      assert.deepEqual(grants, [order[0]]);
      assert.deepEqual(reads, [order[0]]);
    }
  });
}

describe("RS-7 joins per-stream beginning sessions (Core 319)", () => {
  const passed = { verdict: { outcome: "pass" as const } };
  const missing = { verdict: { outcome: "fail" as const, detail: "1 of 1 known records missing" } };
  const uncovered = { uncovered: true as const };

  it("passes on the inventoried streams and names the stream it did not cover", () => {
    const joined = joinEnumeration([
      { stream: "a", result: passed },
      { stream: "b", result: uncovered },
    ]);
    assert.equal(joined.verdict.outcome, "pass");
    assert.deepEqual(joined.uncovered, ["b"]);
  });

  it("fails on a missing record in an inventoried stream, whatever the other streams are", () => {
    const joined = joinEnumeration([
      { stream: "a", result: uncovered },
      { stream: "b", result: missing },
    ]);
    assert.equal(joined.verdict.outcome, "fail");
    assert.deepEqual(joined.uncovered, ["a"]);
  });

  it("is inconclusive, naming each stream, when no stream has an inventory", () => {
    const joined = joinEnumeration([
      { stream: "a", result: uncovered },
      { stream: "b", result: uncovered },
    ]);
    assert.equal(joined.verdict.outcome, "inconclusive");
    assert.deepEqual(joined.uncovered, ["a", "b"]);
  });
});
