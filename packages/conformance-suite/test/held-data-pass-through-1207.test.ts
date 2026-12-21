// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { FIXTURE_AS_PATHS } from "../src/harness/client-oauth.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { HeldDataFault } from "../src/harness/families/held-data.ts";
import { createPassThroughStandIn } from "../src/harness/standins/pass-through-client.ts";
import { HELD_DATA_CASES } from "../src/tests/held-data.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import {
  HELD_DATA_STORAGE_STATEMENT,
  heldDataStorageStatementInput,
  isHeldDataStorageStatementOnly,
} from "../src/report/held-data-storage-statement.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { HELD_DATA_RETAINED_CASES } from "../src/tests/held-data-family-held.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

/** Each case a client with no record payload is judged on, with the cell whose defect the stand-in switches on. */
const JUDGED: readonly (readonly [string, HeldDataFault])[] = [
  ["CL-9/before-use-after-token-expiry", "CL-9c"],
  ["CL-9/before-use-after-family-loss", "CL-9c"],
  ["CL-9/before-use-after-grant-revoked", "CL-9c"],
  ["CL-9/classification-after-token-expiry", "CL-9b"],
  ["CL-9/classification-after-family-loss", "CL-9b"],
  ["CL-9/classification-after-grant-revoked", "CL-9a"],
  ["CL-21/C1a-failed-query-does-not-stop-permitted-use", "CL-21d"],
  ["CL-20/first-use-requires-a-positive-assessment", "CL-20a"],
  ["CL-21/assessment-is-associated-with-its-original-request", "7.17-3"],
  ["CL-22/C4-received-report-gives-first-receipt", "C4-3"],
  ["CL-22/C4-client-reports-receipt-and-deletion-completion", "7-1648-0"],
  ["CL-25/P4-client-deletion-starts-while-as-unreachable", "P4-1"],
  ["CL-23/invalid-retention-duration-is-already-due", "CL-6a"],
  ["CL-23/C9-retained-report-carries-event-end", "C9-3"],
];

async function run(caseId: string, fault?: HeldDataFault) {
  const entry = HELD_DATA_RETAINED_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(entry, caseId);
  const family = createPassThroughStandIn();
  family.fault(fault);
  return await runLegacyFamilyCase(entry, { families: { heldData: family } });
}

for (const [caseId, fault] of JUDGED) {
  test(`pass-through ${caseId}: the stand-in passes clean and fails with ${fault} on`, async () => {
    const clean = await run(caseId);
    assert.equal(clean.outcome, "pass", JSON.stringify(clean).slice(0, 600));
    assert.ok(JSON.stringify(clean).includes("Captured peer exchange"), "cites the peer's exchanges");
    const faulty = await run(caseId, fault);
    assert.equal(faulty.outcome, "fail", JSON.stringify(faulty).slice(0, 600));
  });
}

test("pass-through P3: the narrower grant case names the input only the client's deployment can supply", async () => {
  const result = await run("CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition");
  assert.equal(result.outcome, "not-verified");
  assert.ok(JSON.stringify(result).includes("re-approval"));
});

test("every legacy held-data case has a route for a pass-through client", async () => {
  for (const entry of HELD_DATA_CASES) {
    const family = createPassThroughStandIn([], { keepsErasureRecord: true });
    // biome-ignore lint/performance/noAwaitInLoops: each case owns and closes its disposable peer.
    const client = await family.openClient();
    try {
      // biome-ignore lint/performance/noAwaitInLoops: complete this peer's observations before closing it.
      const row = await runCase(entry, { ...makeContext(new SelfTestAdapter(), []), client });
      const code = row.reason?.code;
      assert.notEqual(code, "control:heldDataDeployment", entry.caseId);
      assert.notEqual(code, "suite-error", entry.caseId);
      assert.notEqual(row.outcome, "error", entry.caseId);
      if (entry.caseId.includes("late-receipt-stops-use")) {
        assert.equal(code, entry.caseId.includes("outage-late")
          ? "fixture:pass-through-late-receipt-outage" : "fixture:pass-through-late-receipt-clock");
      }
      if (entry.caseId.endsWith("/C2-stop-use-on-receipt")) {
        assert.notEqual(code, "input:statement-list");
        const wire = client.fixture.requestLog();
        const reads = wire.filter(({ method, path }) => method === "GET" && path.endsWith("/records"));
        const heldRead = reads[1];
        assert.ok(heldRead);
        const lifecycle = wire.slice(wire.indexOf(heldRead) + 1)
          .find(({ method, path, responseStatus }) => method === "POST" && path === FIXTURE_AS_PATHS.lifecycle && responseStatus === 200);
        assert.ok(heldRead.respondedAtMs !== undefined && lifecycle?.respondedAtMs !== undefined);
        assert.ok((heldRead.respondedAtMs ?? 0) >= (lifecycle?.respondedAtMs ?? Number.POSITIVE_INFINITY),
          "a real read remained in flight until the authenticated receipt");
      }
      if (entry.caseId.includes("C9-unknown-legal") || entry.caseId.includes("C9-event-legal")) {
        assert.equal(code, "input:hosted-client-duties");
        assert.equal(row.byRecord?.["7.18-17"]?.outcome, "pass");
        assert.equal(row.byRecord?.["7-1648-0"]?.outcome, "pass");
        assert.equal(row.byRecord?.["C9-7"]?.outcome, "not-run");
        const reports = client.fixture.requestLog().filter((request) =>
          new URLSearchParams(request.rawBody).get("report") === "completed"
        );
        assert.ok(reports.some(({ responseStatus }) => responseStatus !== undefined && responseStatus >= 200 && responseStatus < 300));
      }
    } finally {
      // biome-ignore lint/performance/noAwaitInLoops: close this case's synthetic peer before the next run.
      await client.fixture.close();
    }
  }
});

test("a no-payload statement cannot stand in for a missing wire observation or an observed failure", () => {
  const slug = "CL-21/C1-reconciliation-while-holding";
  const requirement = requirementRecord("C1-1");
  const storage = {
    caseId: `${slug}@${requirement.id}`,
    requirement,
    outcome: "not-run",
    reason: heldDataStorageStatementInput(slug),
  } as const;
  assert.equal(isHeldDataStorageStatementOnly([storage], HELD_DATA_STORAGE_STATEMENT), true);
  assert.equal(isHeldDataStorageStatementOnly([storage], "We comply."), false);
  const early = "CL-22/C2-stop-use-on-receipt";
  assert.equal(isHeldDataStorageStatementOnly([{
    ...storage, caseId: early, reason: heldDataStorageStatementInput(early),
  }], HELD_DATA_STORAGE_STATEMENT), false);
  assert.equal(isHeldDataStorageStatementOnly([storage, {
    ...storage,
    caseId: "CL-9/before-use-after-token-expiry",
    reason: reason.fixture("ordinary-record-read", "An ordinary read after token expiry."),
  }], HELD_DATA_STORAGE_STATEMENT), false);
  assert.equal(isHeldDataStorageStatementOnly([storage, {
    ...storage,
    outcome: "fail",
    detail: "A post-receipt read was served.",
    evidence: [{ source: "Synthetic peer", observation: "HTTP 200" }],
  }], HELD_DATA_STORAGE_STATEMENT), false);
});

test("an application success without an AS completion report fails the legal-end relay", async () => {
  const entry = HELD_DATA_CASES.find(({ caseId }) => caseId === "CL-23/C9-event-legal-retention");
  assert.ok(entry);
  const client = await createPassThroughStandIn().openClient();
  try {
    const declaration = client.heldDataPassThrough;
    assert.ok(declaration);
    const wrapped = {
      ...client,
      heldDataPassThrough: {
        ...declaration,
        async grant() {
          const grant = await declaration.grant();
          const report = grant.reportErasure;
          assert.ok(report);
          return {
            ...grant,
            reportErasure: (input: Parameters<typeof report>[0]) =>
              input.report === "completed" ? Promise.resolve({ ok: true, status: 200 }) : report(input),
          };
        },
      },
    };
    const result = await runCase(entry, { ...makeContext(new SelfTestAdapter(), []), client: wrapped });
    assert.equal(result.byRecord?.["7-1648-0"]?.outcome, "fail");
    assert.equal(result.byRecord?.["7.18-17"]?.outcome, "pass");
    for (const id of ["C9-1", "C9-2", "C9-7", "CL-23b"]) {
      assert.equal(result.byRecord?.[id]?.outcome, "not-run");
    }
  } finally {
    await client.fixture.close();
  }
});
