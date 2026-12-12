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
import { reason as typedReason } from "../src/report/verdict.ts";
import { selectedRow } from "./legacy-record-kit.ts";

const HTTP_FORBIDDEN = /HTTP 403/u;
const HTTP_OK = /HTTP 200/u;
const CURSOR_EXPIRED = /410 cursor_expired/u;

const DATA_ONLY = "8.2-1";
const REVISION = "8.L2110g";
const AGGREGATE = "8.0-1";
const FAILED_MEMBER = /8\.3-15/u;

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

// 8.0-1 (Core 1951) is the conjunction of the required Section 8 resource-server records, decided in the same report:
// Pass when each passes or is Not applicable, Fail when one fails, otherwise Not run naming each undecided record.
const MEMBERS = ["8.L1957a", "8.3-15", "8.L2195a"] as const;
const ABSENT_FRESHNESS = {
  outcome: "not-applicable",
  condition: { coreLine: 2195, condition: "In a client-token response" },
  evidence: [{ source: "Synthetic RS fixture", observation: "Decoded client responses omitted freshness." }],
} as const;

function aggregateReport(
  outcomes: Readonly<Record<(typeof MEMBERS)[number], "pass" | "fail" | "not-run" | "not-applicable">>
) {
  const records = MEMBERS.map((id) => requirementRecord(id));
  const plan = buildAssessmentPlan({
    roles: ["resource-server"],
    records: [requirementRecord(AGGREGATE), ...records],
    cases: records.map((requirement) => ({ caseId: `${requirement.id}/synthetic`, requirement })),
  });
  const evidence = [{ source: "Synthetic RS fixture", observation: "HTTP 200 for the measured read" }] as const;
  const results = MEMBERS.map((id) => {
    const caseId = `${id}/synthetic`;
    const outcome = outcomes[id];
    if (outcome === "not-applicable") {
      return { caseId, ...ABSENT_FRESHNESS };
    }
    if (outcome === "not-run") {
      return { caseId, outcome, reason: typedReason.fixture("synthetic-input", "A synthetic input this run lacked") };
    }
    return outcome === "fail" ? { caseId, outcome, evidence, detail: `${id} failed` } : { caseId, outcome, evidence };
  });
  const report = buildAssessmentReport({
    subject: { id: "synthetic-rs", version: "1", limits: [] },
    plan: plan.cases,
    inventory: plan,
    results: results as never,
  });
  return { plan, report, aggregate: report.records.find(({ record }) => record.id === AGGREGATE) };
}

test("the shipped resource-server plan always decides 8.0-1 by the Section 8 aggregate", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  assert.equal(plan.entries.find(({ record }) => record.id === AGGREGATE)?.kind, "aggregate");
  assert.ok(!plan.cases.some(({ requirement }) => requirement.id === AGGREGATE), "no case asserts 8.0-1 itself");
});

test("8.0-1 passes when every required Section 8 record passes", () => {
  const { aggregate } = aggregateReport({ "8.L1957a": "pass", "8.3-15": "pass", "8.L2195a": "pass" });
  assert.equal(aggregate?.state, "selected");
  assert.equal(selectedRow(aggregate).verdict, "pass");
});

test("8.0-1 passes when a member is Not applicable and the rest pass", () => {
  const { report, aggregate } = aggregateReport({ "8.L1957a": "pass", "8.3-15": "pass", "8.L2195a": "not-applicable" });
  assert.equal(report.records.find(({ record }) => record.id === "8.L2195a")?.state, "not-applicable");
  assert.equal(selectedRow(aggregate).verdict, "pass");
});

test("8.0-1 fails and names the record when a required Section 8 record fails", () => {
  const { aggregate } = aggregateReport({ "8.L1957a": "pass", "8.3-15": "fail", "8.L2195a": "not-run" });
  assert.equal(selectedRow(aggregate).verdict, "fail");
  assert.match(selectedRow(aggregate).reasons[0]?.text ?? "", FAILED_MEMBER);
});

test("8.0-1 is Not run, never Uncovered, and names each undecided member", () => {
  const { aggregate } = aggregateReport({ "8.L1957a": "not-run", "8.3-15": "pass", "8.L2195a": "not-run" });
  assert.equal(aggregate?.state, "selected");
  assert.equal(selectedRow(aggregate).verdict, "not-run");
  const codes = selectedRow(aggregate).reasons.map(({ code }) => code);
  assert.deepEqual([...codes].sort((a, b) => a.localeCompare(b)), [
    "input:aggregate-member:8.L1957a",
    "input:aggregate-member:8.L2195a",
  ]);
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
