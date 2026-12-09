// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A legacy oracle that answers Not applicable states one Core condition. The binding keeps that answer
// only when the condition is the trigger of a record the binding cites; anything else is Not verified,
// on every path that runs the case (runLegacyFamilyCase as well as runLegacyFamilyAssertions).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { notApplicable } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { DISCLOSURE_SURFACE, DOWNSTREAM_HOLDERS } from "../src/tests/held-data-absence.ts";
import { legacyFamilyCase, outcomeOf } from "../src/tests/held-data-family-legacy.ts";
import { heldDataRecords } from "../src/tests/held-data-family-records.ts";
import { legacyStop, runLegacyFamilyAssertions, runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

const EVIDENCE = [{ source: "Client declaration: fixture docs", observation: "The client declares it has no backup." }];

const oracle = (condition: { coreLine: number; condition: string }): ConformanceCase => ({
  caseId: "CL-24/synthetic-legacy-oracle",
  requirementId: "CL-24",
  assertion: "synthetic",
  run: () => Promise.resolve(notApplicable("declared absent", { condition, evidence: EVIDENCE })),
});

const bound = (condition: { coreLine: number; condition: string }) =>
  legacyFamilyCase({ legacy: oracle(condition), requirements: heldDataRecords("C8-1") });

const families = { heldData: createHeldDataStandIn() };

test("a legacy Not applicable whose condition triggers a cited record is kept", async () => {
  const result = await runLegacyFamilyCase(bound(DOWNSTREAM_HOLDERS), { families });
  assert.equal(result.outcome, "not-applicable", JSON.stringify(result));
});

test("a legacy Not applicable with an unrelated condition is Not verified on the single-verdict path", async () => {
  const result = await runLegacyFamilyCase(bound(DISCLOSURE_SURFACE), { families });
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("a legacy Not applicable with an unrelated condition is Not verified for every record on the per-record path", async () => {
  const results = await runLegacyFamilyAssertions(bound(DISCLOSURE_SURFACE), { families });
  assert.ok(results.length > 0);
  for (const result of results) {
    assert.equal(result.outcome, "not-verified", JSON.stringify(result));
  }
});

test("a legacy pass without observed evidence remains Not verified", () => {
  const result = legacyStop(outcomeOf(heldDataRecords("C8-1"), "synthetic", { outcome: "pass", detail: "" }));
  assert.equal(result.outcome, "not-verified", JSON.stringify(result));
});

test("a legacy failed assertion stays failed without exporting raw failure detail", () => {
  const observed = outcomeOf(heldDataRecords("C8-1"), "suite-owned assertion", {
    outcome: "fail",
    detail: "synthetic adapter detail must stay private",
  });
  assert.equal(observed.outcome, "fail");
  assert.ok(JSON.stringify(observed).includes("suite-owned assertion"));
  assert.ok(!JSON.stringify(observed).includes("synthetic adapter detail"));
});
