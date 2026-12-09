// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { HeldDataFault } from "../src/harness/families/held-data.ts";
import { HELD_DATA_FAULTS, HELD_DATA_STAND_IN_LIMIT, heldDataDefects } from "../src/harness/families/held-data.ts";
import { familyPlanItems, runFamilyAssertions } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { requirementRecordProblems } from "../src/requirements/record-check.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";
import { HELD_DATA_UNOBSERVED_ITEMS } from "../src/tests/held-data-family-records.ts";
import { HELD_DATA_ALTERNATIVES } from "./fixtures/held-data-deployment-proofs.ts";
import { legacyAssertion, runLegacyFamilyCase } from "./legacy-outcome-kit.ts";
import { legacyCounts } from "./legacy-record-kit.ts";

const SPEC = new URL("../spec/spec-core.md", import.meta.url);
const subject = { id: "Held-data stand-in", version: "0.1", limits: [HELD_DATA_STAND_IN_LIMIT] };
/** Cases that stay Not applicable or Not verified until a registered profile exists: no clean pass, no seeded defect. */
const CONDITIONAL_ONLY = new Set(["O9a-2"]);
const PARTIAL_CASE_GAPS: Readonly<Record<string, string>> = {
  "CL-3/forwards-cursors-as-opaque-values@CL-3a": "An independent checkpoint",
  "4.7-12/evidence-uri-is-not-retrieved-without-a-profile-definition@CL-16c": "an absent local reference",
  "CL-23/invalid-retention-duration-is-already-due@CL-6a": "A valid retention ceiling",
  "CL-23/invalid-retention-duration-is-already-due@7.24-4": "A recorded exchange from the tested example",
  "CL-22/receipt-events-do-not-restart-deletion-deadline": "acknowledgement, forwarding and AS record changes",
  "CL-11/absence-and-completeness-stay-query-local": "under contrasting freshness",
};
const calibrated = HELD_DATA_FAMILY_CASES.filter(({ requirements }) => !CONDITIONAL_ONLY.has(requirements[0].id));
/** A cited cell of a narrowed row has its own fault; the first cell of any other case keys the case's fault. */
const OWN_FAULT_CELL = /^(?:C4|C5a|C8|C9|O5|O8|O10)-\d|^CL-6b$|^7\.24-5$|^7\.18-17$/u;
const faultCells = (testCase: (typeof HELD_DATA_FAMILY_CASES)[number]) =>
  testCase.requirements.map(({ id }) => id).filter((id, index) => index === 0 || OWN_FAULT_CELL.test(id));
const cites = (testCase: (typeof HELD_DATA_FAMILY_CASES)[number], id: string) =>
  testCase.requirements.some((record) => record.id === id);

async function run(testCase: (typeof HELD_DATA_FAMILY_CASES)[number], fault?: HeldDataFault) {
  const standIn = createHeldDataStandIn();
  standIn.fault(fault);
  return await runLegacyFamilyCase(testCase, { families: { heldData: standIn } });
}

test("every held-data case cites inventory records and passes the record oracle", async () => {
  const spec = await readFile(SPEC, "utf8");
  for (const { requirements } of HELD_DATA_FAMILY_CASES) {
    for (const record of requirements) {
      assert.deepEqual(requirementRecordProblems(spec, record), [], record.id);
      assert.equal(record, requirementRecord(record.id));
    }
  }
  for (const record of Object.values(HELD_DATA_UNOBSERVED_ITEMS)) {
    assert.deepEqual(requirementRecordProblems(spec, record), [], record.id);
  }
});

test("every case has a fault and a seeded defect, and every fault has a case", () => {
  assert.deepEqual(new Set(calibrated.flatMap(faultCells)), new Set(HELD_DATA_FAULTS));
  for (const testCase of calibrated) {
    const cells = testCase.requirements.map(({ id }) => id);
    for (const cell of faultCells(testCase)) {
      assert.ok(heldDataDefects(testCase.caseId, cells, cell)?.length, `${testCase.caseId} ${cell}`);
    }
  }
});

test("every case with a fault passes clean within its stated coverage", async () => {
  const results = (
    await Promise.all(
      calibrated.map((testCase) => runFamilyAssertions(testCase, { families: { heldData: createHeldDataStandIn() } }))
    )
  ).flat();
  const legacyResults = results.map(legacyAssertion);
  for (const result of legacyResults) {
    const gap = PARTIAL_CASE_GAPS[result.caseId];
    if (gap) {
      assert.equal(result.outcome, "not-verified", JSON.stringify(result));
      assert.ok(result.missingInput.includes(gap));
    } else {
      assert.equal(result.outcome, "pass", JSON.stringify(result));
    }
  }
  const report = buildAssessmentReport({ subject, plan: calibrated.flatMap(familyPlanItems), results });
  assert.equal(legacyCounts(report).fail, 0);
});

for (const fault of HELD_DATA_FAULTS) {
  test(`the ${fault} fault fails exactly the cases that cite it`, async () => {
    const results = await Promise.all(calibrated.map((testCase) => run(testCase, fault)));
    const failed = results.filter(({ outcome }) => outcome === "fail").map(({ caseId }) => caseId);
    // Core §9 O8 needs adapter-observed eligibility, including a successful owner delivery.
    const ownerReturnNeedsControl = (caseId: string) => fault === "O8-1" && caseId.startsWith("CL-29/O8-owner-return-");
    const warningRecommendation = (caseId: string) =>
      fault === "8.L2232b" && caseId === "8.L2232-1/client-branches-on-warning-code-not-message-text";
    assert.deepEqual(
      failed.sort(),
      calibrated
        .filter(
          (testCase) =>
            cites(testCase, fault) &&
            !ownerReturnNeedsControl(testCase.caseId) &&
            !warningRecommendation(testCase.caseId)
        )
        .map(({ caseId }) => caseId)
        .sort(),
      JSON.stringify(results)
    );
    for (const result of results) {
      if (warningRecommendation(result.caseId)) {
        assert.equal(result.outcome, "not-verified", JSON.stringify(result));
        assert.ok(result.missingInput.includes("recommendation"));
        continue;
      }
      const gap = PARTIAL_CASE_GAPS[result.caseId];
      assert.ok(
        result.outcome === "pass" ||
          result.outcome === "fail" ||
          (result.outcome === "not-verified" && gap && result.missingInput.includes(gap)) ||
          (ownerReturnNeedsControl(result.caseId) &&
            result.outcome === "not-verified" &&
            result.missingInput === "No successful owner delivery proved the data and return path were eligible."),
        JSON.stringify(result)
      );
    }
  });
}

for (const [caseId, defect] of [
  ["CL-22/receipt-events-do-not-restart-deletion-deadline", "report-receipt-at-redelivery"],
  ["CL-26/instruction-record-matches-observed-events-and-parties", "invent-legal-retention-date"],
] as const) {
  test(`${caseId} fails under ${defect}`, async () => {
    const testCase = HELD_DATA_FAMILY_CASES.find((candidate) => candidate.caseId === caseId);
    assert.ok(testCase, caseId);
    const result = await runLegacyFamilyCase(testCase, { families: { heldData: createHeldDataStandIn([defect]) } });
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  });
}

test("an omitted family adapter yields a named unverified assertion", async () => {
  const [testCase] = HELD_DATA_FAMILY_CASES;
  assert.ok(testCase);
  assert.deepEqual(await runLegacyFamilyCase(testCase, {}), {
    caseId: testCase.caseId,
    outcome: "not-verified",
    cause: "target",
    missingInput: "The target supplies no heldData family adapter.",
  });
});

for (const [suffix, alternative] of HELD_DATA_ALTERNATIVES) {
  test(`${suffix} accepts the conforming alternative ${alternative}`, async () => {
    const testCase = HELD_DATA_FAMILY_CASES.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
    assert.ok(testCase, suffix);
    const standIn = createHeldDataStandIn();
    const family = { ...standIn, openClient: (options = {}) => standIn.openClient({ ...options, alternative }) };
    const result = await runLegacyFamilyCase(testCase, { families: { heldData: family } });
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  });
}

function declaring(options: Parameters<ReturnType<typeof createHeldDataStandIn>["openClient"]>[0]) {
  const standIn = createHeldDataStandIn();
  return { ...standIn, openClient: (own = {}) => standIn.openClient({ ...own, ...options }) };
}

for (const requirementId of ["CL-8a", "CL-8b"] as const) {
  test(`${requirementId} is not verified when the client only declares the capability absent`, async () => {
    const own = HELD_DATA_FAMILY_CASES.filter((testCase) => testCase.requirements[0].id === requirementId);
    assert.ok(own.length);
    const family = declaring({ declaresProvenancePolicy: false });
    const results = (
      await Promise.all(own.map((testCase) => runFamilyAssertions(testCase, { families: { heldData: family } })))
    ).flat();
    const legacyResults = results.map(legacyAssertion);
    assert.ok(legacyResults.length);
    for (const result of legacyResults) {
      // Core line 2627 makes actual policy dependence the condition, not the adapter's declaration.
      assert.ok(result.outcome === "not-verified", JSON.stringify(result));
      assert.ok(result.missingInput.includes("independent evidence"));
      assert.ok(result.missingInput.includes("Core line 2627"));
    }
    const report = buildAssessmentReport({ subject, plan: own.flatMap(familyPlanItems), results });
    assert.equal(report.exitCode, 2);
  });
}

for (const [requirementId, options] of [
  ["C8-1", { absent: ["processor", "backup"] }],
  ["O2-1", { absent: ["summary", "processor", "score", "embedding", "shared-link", "tool-call"] }],
  ["P4-1", { absent: ["client-disconnect"] }],
  ["O9a-2", { absent: ["learned-parameters"] }],
] as const) {
  test(`${requirementId} is not applicable, with the Core condition and evidence, when the client declares the capability absent`, async () => {
    const own = HELD_DATA_FAMILY_CASES.filter((testCase) => testCase.requirements[0].id === requirementId);
    assert.ok(own.length);
    const family = declaring(options);
    const results = (
      await Promise.all(own.map((testCase) => runFamilyAssertions(testCase, { families: { heldData: family } })))
    ).flat();
    const legacyResults = results.map(legacyAssertion);
    for (const result of legacyResults) {
      assert.notEqual(result.outcome, "fail", JSON.stringify(result));
    }
    const notApplicable = legacyResults.filter(({ outcome }) => outcome === "not-applicable");
    assert.ok(notApplicable.length, JSON.stringify(legacyResults));
    const { trigger } = requirementRecord(requirementId);
    assert.notEqual(trigger.kind, "unconditional");
    for (const result of notApplicable) {
      assert.ok(result.outcome === "not-applicable");
      assert.ok(trigger.kind !== "unconditional");
      assert.equal(result.condition.coreLine, trigger.coreLine);
      assert.equal(result.condition.condition, trigger.condition);
      assert.ok(result.evidence.length);
    }
    // The report accepts the evidenced inapplicability for the planned requirement.
    const report = buildAssessmentReport({
      subject,
      plan: own.flatMap(familyPlanItems),
      results,
    });
    assert.notEqual(report.exitCode, 1);
  });
}

test("a client that does not declare the capability absent is never scored not applicable", async () => {
  for (const testCase of HELD_DATA_FAMILY_CASES.filter(({ requirements }) =>
    ["P4-1", "O9a-2", "C8-1", "O2-1"].includes(requirements[0].id)
  )) {
    // biome-ignore lint/performance/noAwaitInLoops: cases run one at a time, in order, as before
    const result = await runLegacyFamilyCase(testCase, { families: { heldData: createHeldDataStandIn() } });
    assert.notEqual(result.outcome, "not-applicable", testCase.caseId);
  }
});
