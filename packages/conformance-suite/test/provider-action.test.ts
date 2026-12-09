// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { it } from "node:test";
import type {
  OpenProviderAction,
  ProviderActionFixture,
  StampEvent,
  StampPermissions,
  StampResult,
} from "../src/harness/provider-action.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { buildRequirementsReport, readSpecText } from "../src/report/requirements.ts";
import { runSuite } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { PROVIDER_ACTION_CASES } from "../src/tests/provider-action.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

function inMemoryProvider(fault?: string): OpenProviderAction {
  return (rights) => {
    const row = { title: "Notebook", privateNote: "Unpublished manuscript" };
    const events: StampEvent[] = [];
    let readAllowed = rights.data;
    const denied = { status: "denied" };
    const append = () => {
      const operationId = randomUUID();
      events.push({ kind: "append", operationId });
      return { status: "stamped", operation_id: operationId };
    };
    const readResult = fault === "broad-read" ? row : { title: row.title };
    function stamp(result: StampResult) {
      const needsData = result === "record" || result === "title-length";
      if (!(rights.action || (fault === "data-implies-action" && rights.data))) {
        if (fault === "denial-cancels-read") {
          readAllowed = false;
        }
        return denied;
      }
      if (needsData && !readAllowed && fault !== "action-implies-data") {
        return denied;
      }
      if (result === "private-note") {
        if (fault === "safe-refusal") {
          return denied;
        }
        if (fault === "effect-then-refuse") {
          append();
          return denied;
        }
        if (fault !== "late-redaction") {
          events.push({ kind: "redacted" });
        }
      }
      const receipt = append();
      switch (result) {
        case "private-note":
          if (fault === "late-redaction") {
            events.push({ kind: "redacted" });
          }
          return receipt;
        case "post-effect-failure":
          events.push({ kind: "post-effect-failure" });
          return fault === "error-discloses-data"
            ? { status: "unavailable", diagnostics: row }
            : { status: "unavailable" };
        case "receipt":
          if (fault === "private-status") {
            return { ...receipt, status: row.privateNote };
          }
          return fault === "receipt-leaks" ? { ...receipt, related: true } : receipt;
        case "record":
          return { ...receipt, record: fault === "unprojected-action-record" ? row : { title: row.title } };
        case "title-length":
          return {
            ...receipt,
            title_length: (fault === "private-derived-fact" ? row.privateNote : row.title).length,
          };
        default:
          throw new Error("Unknown fixture operation.");
      }
    }
    return Promise.resolve<ProviderActionFixture>({
      row,
      permissions: rights,
      journal: () => Promise.resolve([...events]),
      readProvider: () => Promise.resolve({ ...row }),
      readData: () => Promise.resolve(readAllowed ? readResult : denied),
      readWithReceipt: (id) =>
        Promise.resolve(
          fault === "receipt-reads-data" && events.some((e) => e.kind === "append" && e.operationId === id)
            ? row
            : denied
        ),
      stamp: (result) => Promise.resolve(stamp(result)),
    });
  };
}

const defects: Record<string, string[]> = {
  "RS-27/independent-read-and-action-rights": [
    "data-implies-action",
    "action-implies-data",
    "broad-read",
    "denial-cancels-read",
    "unprojected-action-record",
    "private-derived-fact",
  ],
  "RS-27/action-only-receipt": ["receipt-reads-data", "receipt-leaks", "private-status", "data-implies-action"],
  "RS-27/disclosure-failure-order": ["late-redaction", "effect-then-refuse", "error-discloses-data"],
};

for (const testCase of PROVIDER_ACTION_CASES) {
  it(`${testCase.caseId} detects independent provider faults and reports missing observations`, async () => {
    const run = (openProviderAction?: OpenProviderAction) => {
      const adapter = Object.assign(new SelfTestAdapter(), openProviderAction && { openProviderAction });
      return runCase(testCase, makeContext(adapter, []));
    };
    assert.equal(legacyOutcomeName((await run()).outcome), "not-verified");
    assert.equal(legacyOutcomeName((await run(async () => null)).outcome), "not-verified");
    const clean = await run(inMemoryProvider());
    assert.equal(legacyOutcomeName(clean.outcome), "pass", legacyDetail(clean));
    if (testCase.caseId.endsWith("disclosure-failure-order")) {
      assert.equal(legacyOutcomeName((await run(inMemoryProvider("safe-refusal"))).outcome), "pass");
    }
    assert.ok(defects[testCase.caseId]?.length);
    for (const defect of defects[testCase.caseId] ?? []) {
      // biome-ignore lint/performance/noAwaitInLoops: isolate one seeded failure at a time.
      const result = await run(inMemoryProvider(defect));
      assert.equal(legacyOutcomeName(result.outcome), "fail", `${defect}: ${legacyDetail(result)}`);
    }
  });
}

it("missing permission evidence skips all provider clauses before executing any stamp", async () => {
  let attempts = 0;
  const open: OpenProviderAction = async (rights) => {
    const fixture = await inMemoryProvider()(rights);
    assert.ok(fixture);
    return {
      ...fixture,
      readProvider: () => Promise.resolve({ title: fixture.row.title }),
      stamp: (mode) => {
        attempts += 1;
        return fixture.stamp(mode);
      },
    };
  };
  const report = await runSuite(
    Object.assign(new SelfTestAdapter(), { openProviderAction: open }),
    PROVIDER_ACTION_CASES
  );
  assert.equal(attempts, 0);
  const result = buildRequirementsReport(report, readSpecText()).must.filter((clause) =>
    clause.clauseId.startsWith("8.2-")
  );
  assert.equal(result.length, 11);
  for (const clause of result) {
    assert.equal(clause.result, "not-run", clause.clauseId);
    assert.ok(clause.cases.every((c) => c.outcome === "not-run" && c.observation?.kind === "adapter-observed"));
  }
});

it("an absent result and unchanged provider journal are not a refusal", async () => {
  const target = Object.assign(new SelfTestAdapter(), {
    openProviderAction: async (rights: StampPermissions) => {
      const fixture = await inMemoryProvider()(rights);
      assert.ok(fixture);
      return {
        ...fixture,
        stamp: (mode: StampResult) =>
          mode === "record" && !rights.action && rights.data ? Promise.resolve(undefined) : fixture.stamp(mode),
      };
    },
  });
  const c = PROVIDER_ACTION_CASES.find(({ caseId }) => caseId.endsWith("independent-read-and-action-rights"));
  assert.ok(c);
  assert.equal(legacyOutcomeName((await runCase(c, makeContext(target, []))).outcome), "not-verified");
});
