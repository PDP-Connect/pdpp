// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-20b builds an owner range-filter context beside the others. Core 2241 offers owner range filters on
// current-capability reads; a server whose own invalid_request refuses the filter on a changes_since read has not
// offered that context, so the case judges the others instead of stopping for a checkpoint that cannot exist.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";

const CASE = "RS-20b/unexpired-sync-horizons-and-controlled-history-loss";

test("RS-20b is judged on the other contexts when the owner range filter is refused on a sync read", async () => {
  const testCase = FAMILY_CASES.resources?.find((candidate) => candidate.caseId === CASE);
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  const primary = peer.fixture.cast.streams.primary;
  const origins = new Set<string>([new URL(peer.queryBase).origin]);
  const owners = new Set<string>([peer.ownerToken ?? ""]);
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const bearer = request.headers.get("authorization");
    if (!origins.has(url.origin) || ![...owners].some((owner) => bearer === `Bearer ${owner}`)) {
      return original(request);
    }
    // The stand-in declares no range filter; the target this case models declares one on created_at.
    if (url.pathname.endsWith(`/streams/${primary}`)) {
      const answered = await original(request);
      const body = (await answered.json()) as { query?: Record<string, unknown> };
      body.query = { ...body.query, range_filters: { created_at: ["gte"] } };
      return new Response(JSON.stringify(body), { status: answered.status, headers: { "content-type": "application/json" } });
    }
    if (url.searchParams.has("changes_since") && [...url.searchParams.keys()].some((key) => key.startsWith("filter["))) {
      return new Response(
        JSON.stringify({ error: { type: "invalid_request_error", code: "invalid_request", message: "Range filters are not supported on a changes_since request" } }),
        { status: 400, headers: { "content-type": "application/json" } }
      );
    }
    return original(request);
  };
  const family = new Proxy(peer, {
    get: (target, key) =>
      key === "openSyncHistory" || key === "openRecordReads"
        ? async (...args: unknown[]) => {
            const opened = await (Reflect.get(target, key) as (...a: unknown[]) => Promise<{ family?: typeof peer }>).apply(target, args);
            if (opened?.family) {
              origins.add(new URL(opened.family.queryBase).origin);
              owners.add(opened.family.ownerToken ?? "");
            }
            return opened;
          }
        : Reflect.get(target, key),
  });
  try {
    const results = await runFamilyAssertions(testCase, { families: { resources: family } });
    const [record] = testCase.requirements;
    assert.ok(record);
    const result = results.find((candidate) => candidate.caseId === assertionId(testCase, record));
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
  } finally {
    globalThis.fetch = original;
    await peer.close();
  }
});
