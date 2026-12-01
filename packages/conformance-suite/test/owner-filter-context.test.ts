// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { it } from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { RECORD_CONTEXT_CASES } from "../src/tests/record-context.ts";

const FILTER = "filter[group]";
const FILTER_OBSERVATION = /exact filter/u;
const ACCEPTED_FILTER_CHANGE = /exact filter.*returned 200/u;
const records = ["kept", "kept", "other"].map((group, index) => ({
  data: { group, id: index },
  id: String(index),
  instance_id: "fixture",
  stream: "items",
}));
const stream: SeededStream = {
  disposableOwnerRecords: records.map(({ id, instance_id }) => ({ id, instanceId: instance_id })),
  fields: ["group", "id"],
  name: "items",
  primaryKey: ["id"],
  recordCount: records.length,
  semantics: "mutable_state",
};

type Behavior = "bound" | "unbound" | "unsupported" | "ignored" | "unusable" | "uniform";

async function observe(family: "page" | "sync", behavior: Behavior) {
  const caseId = family === "page" ? "owner-page-cursor" : "owner-sync-checkpoint";
  const candidate = RECORD_CONTEXT_CASES.find((entry) => entry.caseId.startsWith(`RS-21/${caseId}-`));
  assert.ok(candidate);
  const issued = new Map<string, { context: string; filter: string | null; offset: number; sync: boolean }>();
  const fixtureRows =
    behavior === "uniform" ? records.map((row) => ({ ...row, data: { ...row.data, group: "kept" } })) : records;
  let comparisons = 0;
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://fixture.invalid");
    const params = url.searchParams;
    const filter = params.get(FILTER);
    const cursor = params.get("cursor");
    const since = params.get("changes_since");
    const previous = issued.get(cursor ?? since ?? "");
    const sync = since !== null || previous?.sync === true;
    const context = JSON.stringify([url.pathname, params.get("fields"), params.get("order"), sync]);
    response.setHeader("PDPP-Version", "0.1");
    const reply = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    if (filter !== null && behavior === "unsupported") {
      reply(400, { error: { code: "invalid_request", type: "invalid_request_error" } });
      return;
    }
    const filterChanged = previous !== undefined && previous.filter !== filter;
    if (filterChanged) {
      comparisons += 1;
    }
    if (
      previous &&
      (previous.context !== context ||
        (filterChanged && behavior !== "unbound") ||
        (filter !== null && behavior === "unusable"))
    ) {
      reply(400, { error: { code: "invalid_cursor", type: "invalid_request_error" } });
      return;
    }
    const visible =
      cursor === null && previous
        ? []
        : fixtureRows.filter((row) => filter === null || behavior === "ignored" || row.data.group === filter);
    if (params.get("order") === "desc" && !sync) {
      visible.reverse();
    }
    const offset = previous?.offset ?? 0;
    const end = offset + Number(params.get("limit") ?? "25");
    const hasMore = end < visible.length;
    const next = `fixture-${issued.size + 1}`;
    if (hasMore || sync) {
      issued.set(next, { context, filter, offset: hasMore ? end : 0, sync });
    }
    reply(200, {
      data: visible.slice(offset, end),
      has_more: hasMore,
      ...(hasMore && { next_cursor: next }),
      ...(!hasMore && sync && { next_changes_since: next }),
    });
  });
  try {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const adapter: TargetAdapter = {
      baseUrl: `http://127.0.0.1:${address.port}`,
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
      ownerToken: () => Promise.resolve("inert-owner"),
      revokeGrant: () => Promise.resolve(),
      roles: ["resource-server"],
      setup: () => Promise.resolve({ streams: [stream] }),
      targetId: "owner-filter-context-fixture",
      targetVersion: "1",
      teardown: () => Promise.resolve(),
    };
    const result = await runCase(candidate, makeContext(adapter, [stream]));
    return { comparisons, result };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

for (const family of ["page", "sync"] as const) {
  for (const behavior of ["bound", "unbound", "unsupported", "ignored", "unusable", "uniform"] as const) {
    it(`owner ${family} exact filter context with ${behavior} fixture behavior`, async () => {
      const { comparisons, result } = await observe(family, behavior);
      const detail = result.detail ?? "";
      if (behavior === "unbound") {
        assert.equal(result.outcome, "fail", detail);
        assert.match(detail, ACCEPTED_FILTER_CHANGE);
        assert.equal(comparisons, 1);
        return;
      }
      assert.equal(result.outcome, "skip", detail);
      const [observed, missing] = detail.split("Not observed: ");
      if (behavior === "bound") {
        assert.match(observed ?? "", FILTER_OBSERVATION);
        assert.equal(comparisons, 1);
      } else {
        assert.match(missing ?? "", FILTER_OBSERVATION);
        assert.equal(comparisons, 0);
      }
    });
  }
}
