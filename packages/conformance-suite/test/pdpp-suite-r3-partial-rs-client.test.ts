// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Acceptance for the r3 partial resource-server and client rows. A clause the matrix marks partial can fail but
// never pass, so each row closed here is checked two ways: the clause is no longer partial, and the case the clause
// cites judges the part the gap note named, shown by a stand-in with a seeded fault that fails and a control that
// passes.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { it } from "node:test";
import type { MultiInstanceFixture, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { MULTI_INSTANCE_CASES } from "../src/tests/multi-instance.ts";

const COUNT = 140;
const DEFAULT_OF_25 = /default of 25/u;
const ABOVE_MAX_OF_100 = /above the maximum of 100/u;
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

/**
 * A two-instance list stand-in that pages by the limit it is sent. `defaultLimit` is the page size when no limit is
 * sent; `maxLimit` caps any larger limit. A conforming target uses 25 and 100 (Section 8).
 */
function pagedStandIn(defaultLimit: number, maxLimit: number) {
  return (query: URLSearchParams) => {
    const requested = Number(query.get("limit") ?? defaultLimit);
    const limit = Math.min(requested, maxLimit);
    const page = Number((query.get("cursor") ?? "p0").slice(1));
    const from = page * limit;
    const to = Math.min(from + limit, COUNT);
    return { rows: upTo(from, to), hasMore: to < COUNT, ...(to < COUNT ? { cursor: `p${page + 1}` } : {}) };
  };
}

async function runPageSize(
  t: { after: (fn: () => Promise<void>) => void },
  respond: (query: URLSearchParams) => { rows: readonly number[]; hasMore: boolean; cursor?: string }
): Promise<{ outcome: string; detail: string }> {
  const server = createServer((req, res) => {
    const page = respond(new URL(req.url ?? "/", "http://x").searchParams);
    res.writeHead(200, { "Content-Type": "application/json", "PDPP-Version": "0.1" });
    res.end(
      JSON.stringify({
        object: "list",
        data: page.rows.map(wire),
        has_more: page.hasMore,
        ...(page.cursor === undefined ? {} : { next_cursor: page.cursor }),
      })
    );
  });
  server.listen(0, "127.0.0.1");
  t.after(() => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))));
  await once(server, "listening");
  const fixture = {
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
  } as unknown as TargetAdapter;
  const conformanceCase = MULTI_INSTANCE_CASES.find(
    (entry) => entry.caseId === "RS-1/list-page-size-bounded-by-limit-across-instances"
  );
  assert.ok(conformanceCase);
  const result = await runCase(conformanceCase, makeContext(adapter, []));
  return { outcome: result.outcome, detail: result.detail ?? "" };
}

it("RS-1 page-size row 8.12-22 is no longer partial: its case judges the default and the maximum", () => {
  const clause = CLAUSE_MATRIX.find((entry) => entry.clauseId === "8.12-22");
  assert.ok(clause);
  assert.equal(clause.partial, undefined);
  assert.deepEqual(clause.caseIds, ["RS-1/list-page-size-bounded-by-limit-across-instances"]);
});

it("the page-size case passes a target that pages 25 by default and caps at 100 (control, fault off)", async (t) => {
  const result = await runPageSize(t, pagedStandIn(25, 100));
  assert.equal(result.outcome, "pass", result.detail);
});

it("the page-size case fails a target whose default page is 100 (seeded fault: default ignores Section 8)", async (t) => {
  const result = await runPageSize(t, pagedStandIn(100, 100));
  assert.equal(result.outcome, "fail", result.detail);
  assert.match(result.detail, DEFAULT_OF_25);
});

it("the page-size case fails a target that does not cap a limit above 100 (seeded fault: no maximum)", async (t) => {
  const result = await runPageSize(t, pagedStandIn(25, 200));
  assert.equal(result.outcome, "fail", result.detail);
  assert.match(result.detail, ABOVE_MAX_OF_100);
});
