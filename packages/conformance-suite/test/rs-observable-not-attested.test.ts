// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyRecord, selectedRow } from "./legacy-record-kit.ts";

const HTTP_FORBIDDEN = /HTTP 403/u;
const HTTP_OK = /HTTP 200/u;
const INTROSPECTION_RECORD = /8\.L1957a/u;
const CURSOR_EXPIRED = /410 cursor_expired/u;

const DATA_ONLY = "8.2-1";
const REVISION = "8.L2110g";
const AGGREGATE = "8.0-1";

test("data-only provider permission is decided by a disposable ordinary exchange", async () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  const entry = plan.entries.find(({ record }) => record.id === DATA_ONLY);
  assert.equal(entry?.kind, "cases");
  const testCase = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some(({ id }) => id === DATA_ONLY));
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  try {
    const [actual] = await runFamilyAssertions(testCase, { families: { resources: peer } });
    assert.equal(actual?.outcome, "pass", JSON.stringify(actual));
    assert.match(JSON.stringify(actual), HTTP_FORBIDDEN);
  } finally {
    await peer.close();
  }
});

for (const shift of [false, true]) {
  test(
    shift
      ? "a changed old metadata projection fails the exact record"
      : "the same old metadata is compared across a real revision",
    async (t) => {
      const testCase = FAMILY_CASES.resources?.find(({ caseId }) =>
        caseId.endsWith("/issued-grant-outlives-source-declaration-update")
      );
      assert.ok(testCase);
      const peer = await startResourceStandIn();
      const fetchOriginal = globalThis.fetch;
      let metadataCount = 0;
      if (shift) {
        const metadata = `${peer.queryBase}/streams/${encodeURIComponent(peer.fixture.cast.streams.primary)}`;
        t.mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) => {
          const reply = await fetchOriginal(url, init);
          if (String(url) === metadata) {
            metadataCount += 1;
          }
          if (String(url) === metadata && metadataCount === 3 && reply.ok) {
            const body = (await reply.json()) as { schema: object };
            return Response.json(
              { ...body, schema: { ...body.schema, description: "Synthetic revised schema" } },
              {
                status: reply.status,
                headers: reply.headers,
              }
            );
          }
          return reply;
        });
      }
      try {
        const assertions = await runFamilyAssertions(testCase, { families: { resources: peer } });
        const actual = assertions.find(({ caseId }) => caseId.endsWith(`@${REVISION}`));
        assert.equal(actual?.outcome, shift ? "fail" : "pass", JSON.stringify(assertions));
        assert.match(JSON.stringify(actual), HTTP_OK);
      } finally {
        await peer.close();
      }
    }
  );
}

test("the cross-deployment aggregate can be contradicted but a sample cannot pass it", () => {
  const record = requirementRecord("8.L1957a");
  const caseId = "8.L1957a/synthetic-atomic-observation";
  const plan = buildAssessmentPlan({
    roles: ["resource-server"],
    records: [requirementRecord(AGGREGATE), record],
    cases: [{ caseId, requirement: record }],
  });
  const entry = plan.entries.find(({ record: candidate }) => candidate.id === AGGREGATE);
  assert.equal(entry?.kind, "aggregate");
  const evidence = [
    { source: "Synthetic RS fixture", observation: "An ordinary authorization decision was observed" },
  ] as const;
  for (const outcome of ["pass", "fail"] as const) {
    const report = buildAssessmentReport({
      subject: { id: "synthetic-rs", version: "1", limits: [] },
      plan: plan.cases,
      inventory: plan,
      results: [
        outcome === "pass"
          ? { caseId, outcome, evidence }
          : { caseId, outcome, evidence, detail: "The required authorization decision failed" },
      ],
    });
    const aggregate = report.records.find(({ record: candidate }) => candidate.id === AGGREGATE);
    // A sample cannot pass the aggregate, so it stays Uncovered; an observed failure contradicts it, so it Fails.
    assert.equal(aggregate?.state, outcome === "pass" ? "uncovered" : "selected");
    assert.equal(legacyRecord(aggregate).outcome, outcome === "pass" ? "not-verified" : "fail");
    if (outcome === "fail") {
      assert.match(selectedRow(aggregate).reasons[0]?.text ?? "", INTROSPECTION_RECORD);
    }
  }
});

test("an expired old page does not prevent observing newly visible data from the prior checkpoint", async (t) => {
  const testCase = FAMILY_CASES.resources?.find(({ caseId }) =>
    caseId.endsWith("/mid-session-insert-waits-for-terminal-checkpoint")
  );
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  const resource = peer.queryBase;
  const fetchOriginal = globalThis.fetch;
  let oldPageExpired = false;
  let h0ResumeObserved = false;
  let checkpoint: string | null = null;
  t.mock.method(globalThis, "fetch", (url: string | URL, init?: RequestInit) => {
    const request = new URL(url);
    const since = request.searchParams.get("changes_since");
    if (!(request.href.startsWith(`${resource}/streams/`) && since) || since === "beginning") {
      return fetchOriginal(url, init);
    }
    if (request.searchParams.has("cursor") && !oldPageExpired) {
      oldPageExpired = true;
      checkpoint = since;
      return Promise.resolve(
        Response.json(
          {
            error: {
              type: "request_error",
              code: "cursor_expired",
              message: "Synthetic retention boundary",
              request_id: "expired-fixture",
            },
          },
          { status: 410, headers: { "PDPP-Version": "0.1", "Request-Id": "expired-fixture" } }
        )
      );
    }
    if (oldPageExpired && since === checkpoint && !request.searchParams.has("cursor")) {
      h0ResumeObserved = true;
    }
    return fetchOriginal(url, init);
  });
  try {
    const results = await runFamilyAssertions(testCase, { families: { resources: peer } });
    const own = (record: string) => results.find(({ caseId }) => caseId.endsWith(`@${record}`));
    assert.equal(oldPageExpired, true);
    assert.equal(h0ResumeObserved, true);
    assert.equal(legacyOutcomeName(own("8.L2255b")?.outcome), "not-verified", JSON.stringify(results));
    assert.match(JSON.stringify(own("8.L2255b")), CURSOR_EXPIRED);
    assert.equal(own("8.L2251a")?.outcome, "pass", JSON.stringify(results));
  } finally {
    await peer.close();
  }
});
