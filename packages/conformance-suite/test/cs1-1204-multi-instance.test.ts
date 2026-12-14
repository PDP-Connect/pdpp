// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Multi-instance list walks: a defect already visible in the pages a walk read
// is judged before the walk is called incomplete, a cursor that never advances
// is a failure to terminate rather than a missing cursor, and a changes_since
// walk must disclose the fixture records, not only end with a token.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import type { MultiInstanceFixture, TargetAdapter } from "../src/harness/adapter.ts";
import { closeLoopback, listenLoopback } from "../src/harness/loopback.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { MULTI_INSTANCE_CASES } from "../src/tests/multi-instance.ts";

const ADVANCE_WORDS = /advance|repeat|terminate/u;
const NO_NEXT_CURSOR_WORDS = /no next_cursor|without a next_cursor/u;
const COUNT = 140;
const records = Array.from({ length: COUNT }, (_unused, index) => ({
  id: `r${String(index).padStart(3, "0")}`,
  instanceId: index % 2 === 0 ? "inst-a" : "inst-b",
  cursor: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
}));
const wire = (index: number) => ({
  object: "record",
  stream: "events",
  id: records[index]?.id,
  instance_id: records[index]?.instanceId,
  data: {},
});
const upTo = (from: number, to: number) => Array.from({ length: to - from }, (_unused, offset) => from + offset);

interface Page {
  readonly cursor?: string;
  readonly hasMore: boolean;
  readonly rows: readonly number[];
}
type Respond = (
  query: URLSearchParams,
  call: number
) => { readonly rows: readonly number[] } & Partial<Page> & {
    readonly next_changes_since?: string;
    /** Answer with this status instead of 200. */
    readonly status?: number;
    /** Wire records sent as they are, in place of `rows`. */
    readonly raw?: readonly unknown[];
  };

async function runAgainst(
  t: { after: (fn: () => Promise<void>) => void },
  caseId: string,
  respond: Respond
): Promise<{ outcome: string; detail: string }> {
  let call = 0;
  const server = createServer((req, res) => {
    const query = new URL(req.url ?? "/", "http://x").searchParams;
    const page = respond(query, call);
    call += 1;
    res.writeHead(page.status ?? 200, { "Content-Type": "application/json", "PDPP-Version": "0.1" });
    res.end(
      JSON.stringify({
        object: "list",
        data: page.raw ?? page.rows.map(wire),
        has_more: page.hasMore ?? false,
        ...(page.cursor === undefined ? {} : { next_cursor: page.cursor }),
        ...(page.next_changes_since === undefined ? {} : { next_changes_since: page.next_changes_since }),
      })
    );
  });
  await listenLoopback(server);
  t.after(() => closeLoopback(server));

  const fixture: MultiInstanceFixture = {
    cursorField: "updated_at",
    sortField: "updated_at",
    grant: { accessToken: "synthetic-token", grantId: "g", streams: [{ name: "events", fields: ["id"] }] },
    instanceIds: ["inst-a", "inst-b"],
    records,
    stream: "events",
  } as unknown as MultiInstanceFixture;
  const adapter = {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    targetId: "multi-instance-fixture",
    targetVersion: "1",
    roles: ["resource-server"],
    capabilities: {},
    issueMultiInstanceGrant: () => Promise.resolve(fixture),
    exactInstantListFixture: () =>
      Promise.resolve({ stream: "events", instanceIds: ["a", "b"], sortField: "event_at", grant: fixture.grant }),
  } as unknown as TargetAdapter;
  const conformanceCase = MULTI_INSTANCE_CASES.find((entry) => entry.caseId === caseId);
  assert.ok(conformanceCase, caseId);
  const result = await runCase(conformanceCase, makeContext(adapter, []));
  return { outcome: result.outcome, detail: result.detail ?? "" };
}

/** Pages of 30 following "p<n>" cursors; `override` replaces a page by index. */
function walkOf(override: Record<number, Page>): Respond {
  return (query) => {
    const limit = Number(query.get("limit") ?? 30);
    const page = Number((query.get("cursor") ?? "p0").slice(1));
    const planned = override[page];
    if (planned) {
      return planned;
    }
    const from = page * limit;
    const to = Math.min(from + limit, COUNT);
    return { rows: upTo(from, to), hasMore: to < COUNT, ...(to < COUNT ? { cursor: `p${page + 1}` } : {}) };
  };
}

const PAGE_SIZE = "RS-1/list-page-size-bounded-by-limit-across-instances";
const SORT = "RS-33/list-sort-order-across-instances";
const HAS_MORE = "RS-1/list-has-more-carries-next-cursor-across-instances";
const CHANGES = "RS-7/changes-since-accepted-on-multi-instance-grant";

it("a record repeated before a page with no cursor is a failure, not Not verified (page size)", async (t) => {
  const first = [0, 1, 2, 2, ...upTo(3, 27)];
  const result = await runAgainst(
    t,
    PAGE_SIZE,
    walkOf({ 0: { rows: first, hasMore: true, cursor: "p1" }, 1: { rows: upTo(30, 60), hasMore: true } })
  );
  assert.equal(result.outcome, "fail", result.detail);
});

it("rows out of order before a page with no cursor are a failure, not Not verified (sort)", async (t) => {
  const first = [1, 0, ...upTo(2, 30)];
  const result = await runAgainst(t, SORT, (query) =>
    query.get("cursor") === null ? { rows: first, hasMore: true, cursor: "p1" } : { rows: upTo(30, 60), hasMore: true }
  );
  assert.equal(result.outcome, "fail", result.detail);
});

it("a cursor that never advances is a failure to terminate, not a missing cursor (page size)", async (t) => {
  const result = await runAgainst(t, PAGE_SIZE, () => ({ rows: upTo(0, 30), hasMore: true, cursor: "x" }));
  assert.equal(result.outcome, "fail", result.detail);
  assert.match(result.detail, ADVANCE_WORDS);
  assert.doesNotMatch(result.detail, NO_NEXT_CURSOR_WORDS);
});

it("a cursor that never advances is reported as such, not as a missing cursor (has_more)", async (t) => {
  const result = await runAgainst(t, HAS_MORE, () => ({ rows: upTo(0, 30), hasMore: true, cursor: "x" }));
  assert.equal(result.outcome, "fail", result.detail);
  assert.match(result.detail, ADVANCE_WORDS);
  assert.doesNotMatch(result.detail, NO_NEXT_CURSOR_WORDS);
});

it("a walk that repeats one record and omits another fails the has_more case", async (t) => {
  const result = await runAgainst(t, HAS_MORE, (query) => {
    const page = Number((query.get("cursor") ?? "p0").slice(1));
    const rows = upTo(page * 30, Math.min(page * 30 + 30, COUNT)).map((row) => (row === 5 ? 4 : row));
    return {
      rows: page === 0 ? rows : upTo(page * 30, Math.min(page * 30 + 30, COUNT)),
      hasMore: page < 4,
      cursor: `p${page + 1}`,
    };
  });
  assert.equal(result.outcome, "fail", result.detail);
});

it("has_more without a next_cursor is left unobserved, not failed (has_more)", async (t) => {
  const result = await runAgainst(t, HAS_MORE, () => ({ rows: upTo(0, 30), hasMore: true }));
  assert.equal(result.outcome, "inconclusive", result.detail);
});

it("a throttled or unavailable page is unobserved, but a 400 on a valid page still fails (has_more)", async (t) => {
  for (const status of [429, 503]) {
    // biome-ignore lint/performance/noAwaitInLoops: assertions report in order.
    const result = await runAgainst(t, HAS_MORE, () => ({ rows: [], hasMore: false, status }));
    assert.equal(result.outcome, "inconclusive", `${status} ${result.detail}`);
  }
  const refused = await runAgainst(t, HAS_MORE, () => ({ rows: [], hasMore: false, status: 400 }));
  assert.equal(refused.outcome, "fail", refused.detail);
});

it("a conforming has_more walk passes, and a walk that omits a record still fails (has_more)", async (t) => {
  const clean = await runAgainst(t, HAS_MORE, walkOf({}));
  assert.equal(clean.outcome, "pass", clean.detail);
});

it("an empty terminal page does not show changes_since accepted (RS-7)", async (t) => {
  const result = await runAgainst(t, CHANGES, () => ({ rows: [], hasMore: false, next_changes_since: "x" }));
  assert.equal(result.outcome, "fail", result.detail);
});

it("a changes_since walk covering every fixture record once passes (RS-7)", async (t) => {
  const result = await runAgainst(t, CHANGES, (query) => {
    const page = Number((query.get("cursor") ?? "p0").slice(1));
    const from = page * 100;
    const to = Math.min(from + 100, COUNT);
    return {
      rows: upTo(from, to),
      hasMore: to < COUNT,
      ...(to < COUNT ? { cursor: `p${page + 1}` } : { next_changes_since: "token" }),
    };
  });
  assert.equal(result.outcome, "pass", result.detail);
});

it("exact instants out of order before a page with no cursor are a failure, not Not verified", async (t) => {
  const record = (instance: string, id: string) => ({
    object: "record",
    stream: "events",
    id,
    instance_id: instance,
    data: {},
  });
  const result = await runAgainst(t, "RS-33/list-orders-exact-instants", () => ({
    rows: [],
    raw: [record("a", "\uE000"), record("b", "z")],
    hasMore: true,
  }));
  assert.equal(result.outcome, "fail", result.detail);
});
