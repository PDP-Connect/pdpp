// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// RS-20d's left_query half needs an owner query a record can leave. Core 2241 offers owner range filters on
// current-capability reads and 2588 makes them optional: a target that declares one but answers its own invalid_request to
// it on a changes_since read offers no such query, so the half does not apply and the deletion tombstone decides the rule.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";

const CASE = "RS-20d/owner-tombstones-say-why";

test("RS-20d passes when the declared owner range filter is refused on a sync read", async () => {
  const testCase = FAMILY_CASES.resources?.find((candidate) => candidate.caseId === CASE);
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  const primary = peer.fixture.cast.streams.primary;
  const origin = new URL(peer.queryBase).origin;
  const owner = `Bearer ${peer.ownerToken}`;
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin !== origin || request.headers.get("authorization") !== owner) {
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
  try {
    const results = await runFamilyAssertions(testCase, { families: { resources: peer } });
    const result = results.find((candidate) => candidate.caseId === assertionId(testCase, testCase.requirements.find((r) => r.id === "RS-20d") ?? testCase.requirements[0]!));
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
  } finally {
    globalThis.fetch = original;
    await peer.close();
  }
});
