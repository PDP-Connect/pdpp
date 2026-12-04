// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { HeldDataFault } from "../src/harness/families/held-data.ts";
import {
  HELD_DATA_CASE_DEFECTS,
  HELD_DATA_FAULTS,
  HELD_DATA_STAND_IN_LIMIT,
} from "../src/harness/families/held-data.ts";
import { runFamilyCase } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";
import { HELD_DATA_RECORDS } from "../src/tests/held-data-family-records.ts";
import { HELD_DATA_ALTERNATIVES } from "./fixtures/held-data-deployment-proofs.ts";

const SPEC = new URL("../spec/spec-core.md", import.meta.url);
const subject = { id: "Held-data stand-in", version: "0.1", limits: [HELD_DATA_STAND_IN_LIMIT] };
const plan = HELD_DATA_FAMILY_CASES.map(({ caseId, requirement }) => ({ caseId, requirement }));

async function run(testCase: (typeof HELD_DATA_FAMILY_CASES)[number], fault?: HeldDataFault) {
  const standIn = createHeldDataStandIn();
  standIn.fault(fault);
  return await runFamilyCase(testCase, { families: { heldData: standIn } });
}

test("every held-data record quotes Core and passes the record oracle", async () => {
  const spec = await readFile(SPEC, "utf8");
  for (const record of Object.values(HELD_DATA_RECORDS)) {
    assert.deepEqual(requirementRecordProblems(spec, record), [], record.id);
  }
});

test("every case has a fault and a seeded defect, and every fault has a case", () => {
  assert.deepEqual(new Set(plan.map(({ requirement }) => requirement.id)), new Set(HELD_DATA_FAULTS));
  for (const { caseId } of plan) {
    assert.ok(HELD_DATA_CASE_DEFECTS[caseId as keyof typeof HELD_DATA_CASE_DEFECTS]?.length, caseId);
  }
});

test("every case that has a fault passes clean", async () => {
  const results = await Promise.all(HELD_DATA_FAMILY_CASES.map((testCase) => run(testCase)));
  for (const result of results) {
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  }
  const report = buildAssessmentReport({ subject, plan, results });
  assert.equal(report.exitCode, 0);
});

for (const fault of HELD_DATA_FAULTS) {
  test(`the ${fault} fault fails only its own cases`, async () => {
    const results = await Promise.all(HELD_DATA_FAMILY_CASES.map((testCase) => run(testCase, fault)));
    const failed = results.filter(({ outcome }) => outcome === "fail").map(({ caseId }) => caseId);
    assert.deepEqual(
      failed.sort(),
      plan
        .filter(({ requirement }) => requirement.id === fault)
        .map(({ caseId }) => caseId)
        .sort(),
      JSON.stringify(results)
    );
    for (const result of results) {
      assert.ok(result.outcome === "pass" || result.outcome === "fail", JSON.stringify(result));
    }
  });
}

test("an omitted family adapter yields a named unverified assertion", async () => {
  const [testCase] = HELD_DATA_FAMILY_CASES;
  assert.ok(testCase);
  assert.deepEqual(await runFamilyCase(testCase, {}), {
    caseId: testCase.caseId,
    outcome: "not-verified",
    missingInput: "Family adapter: heldData",
  });
});

for (const [suffix, alternative] of HELD_DATA_ALTERNATIVES) {
  test(`${suffix} accepts the conforming alternative ${alternative}`, async () => {
    const testCase = HELD_DATA_FAMILY_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
    assert.ok(testCase, suffix);
    const standIn = createHeldDataStandIn();
    const family = { ...standIn, openClient: (options = {}) => standIn.openClient({ ...options, alternative }) };
    const result = await runFamilyCase(testCase, { families: { heldData: family } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  });
}

function declaring(options: Parameters<ReturnType<typeof createHeldDataStandIn>["openClient"]>[0]) {
  const standIn = createHeldDataStandIn();
  return { ...standIn, openClient: (own = {}) => standIn.openClient({ ...own, ...options }) };
}

for (const [requirementId, options] of [
  ["CL-8a", { declaresProvenancePolicy: false }],
  ["CL-8b", { declaresProvenancePolicy: false }],
  ["HD-C8", { absent: ["processor", "backup"] }],
  ["HD-O2", { absent: ["summary", "processor", "score", "embedding", "shared-link", "tool-call"] }],
] as const) {
  test(`${requirementId} is not applicable, with the Core condition and evidence, when the client declares the capability absent`, async () => {
    const own = HELD_DATA_FAMILY_CASES.filter(({ requirement }) => requirement.id === requirementId);
    assert.ok(own.length);
    const family = declaring(options);
    const results = await Promise.all(
      own.map((testCase) => runFamilyCase(testCase, { families: { heldData: family } }))
    );
    for (const result of results) {
      assert.notEqual(result.outcome, "fail", JSON.stringify(result));
    }
    const notApplicable = results.filter(({ outcome }) => outcome === "not-applicable");
    assert.ok(notApplicable.length, JSON.stringify(results));
    const { trigger } = HELD_DATA_RECORDS[requirementId];
    for (const result of notApplicable) {
      assert.ok(result.outcome === "not-applicable");
      assert.equal(result.condition.coreLine, trigger.coreLine);
      assert.equal(result.condition.condition, trigger.condition);
      assert.ok(result.evidence.length);
    }
    // The report accepts the evidenced inapplicability for the planned requirement.
    const report = buildAssessmentReport({
      subject,
      plan: own.map(({ caseId, requirement }) => ({ caseId, requirement })),
      results,
    });
    assert.notEqual(report.exitCode, 1);
  });
}
