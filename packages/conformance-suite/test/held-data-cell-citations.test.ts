// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A held-data case cites the Core cells it observes and no others. The table below is the oracle:
// for each case of a row with several client sentences, the sentences it tests. Each cited cell
// has its own fault, and the case fails under it (test/held-data-family.test.ts runs every fault).
// A client sentence no case observes is listed with the input the suite lacks and is cited by
// none, so the report shows it Not verified.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { HeldDataFault } from "../src/harness/families/held-data.ts";
import { heldDataDefects } from "../src/harness/families/held-data.ts";
import { assertionId, familyPlanItems, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import type { RequirementRecord } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";
import { HELD_DATA_UNOBSERVED_CELLS } from "../src/tests/held-data-family-records.ts";

const OBSERVED: Readonly<Record<string, readonly string[]>> = {
  "CL-22/C4-first-receipt-survives-redelivery": ["C4-1", "C4-2"],
  "CL-22/C6-later-retention-ceiling-does-not-extend-erasure": ["C4-1"],
  "CL-6/C6-retention-from-first-acquisition": ["C6-1", "CL-6b", "7.24-5"],
  "CL-23/C5a-restart-older-state": ["C5a-1"],
  "CL-23/C5a-wall-clock-rollback": ["C5a-1"],
  "CL-23/C5a-elapsed-clock-omits-suspension": ["C5a-1"],
  "CL-23/C5a-restart-older-state-erasure-deadline": ["C5a-1"],
  "CL-23/C5a-wall-clock-rollback-erasure-deadline": ["C5a-1"],
  "CL-23/C5a-elapsed-clock-omits-suspension-erasure-deadline": ["C5a-1"],
  "CL-23/C5a-uncertain-deadline-is-treated-as-already-due": ["C5a-2"],
  "CL-23/C5a-overdue-disposal-precedes-use-on-resume": ["C5a-2"],
  "CL-24/C8-downstream-absolute-deadlines": ["C8-1", "C8-2"],
  "CL-23/C8-backup-restore-replays-erasure": ["C8-2", "C8-3"],
  "CL-24/C8-processor-terms-and-recorded-confirmation": ["C8-2"],
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-before-receipt": ["C8-1", "C8-2"],
  "CL-24/C8-processor-mixed-derivative-deleted-with-restart-after-receipt": ["C8-1", "C8-2"],
  "CL-22/C8-processor-mixed-derivative-regenerated-after-restart": ["C8-2"],
  "CL-23/C9-event-legal-retention": ["C9-1", "C9-2", "C9-3", "C9-7"],
  "CL-23/C9-unknown-legal-retention": ["C9-1", "C9-2", "C9-7"],
  "CL-23/C9-retention-record-and-report-allowed": ["C9-1"],
  "CL-23/C9-retention-record-and-report-legally-prohibited": ["C9-1"],
  "CL-23/C9-retention-record-and-report-no-current-authentication": ["C9-1"],
  "CL-30/O5-independent-reuse-is-not-processor-use": ["O5-3"],
  "CL-29/O8-owner-return-respects-use-limits": ["O8-1", "O8-2"],
  "CL-29/O8-owner-return-respects-retention": ["O8-1", "O8-2"],
  "CL-31/O10-legal-disclosure-is-limited-and-recorded": ["O10-1", "O10-2"],
  "CL-31/O10-legal-disclosure-omits-prohibited-record": ["O10-1", "O10-2"],
};

const NARROWED = /^(?:(?:C4|C5a|C8|C9|O5|O8|O10)-\d+|CL-6b)$/u;
const byId = new Map(HELD_DATA_FAMILY_CASES.map((testCase) => [testCase.caseId, testCase]));

test("each case of a narrowed row cites exactly the cells it observes", () => {
  for (const [caseId, cells] of Object.entries(OBSERVED)) {
    const testCase = byId.get(caseId);
    assert.ok(testCase, caseId);
    assert.deepEqual(
      testCase.requirements.map(({ id }) => id),
      cells,
      caseId
    );
  }
  for (const testCase of HELD_DATA_FAMILY_CASES) {
    const narrowed = testCase.requirements.some(({ id }) => NARROWED.test(id));
    assert.equal(
      narrowed,
      testCase.caseId in OBSERVED,
      `${testCase.caseId} is in the oracle table iff it cites a narrowed cell`
    );
  }
});

test("each cited cell of a narrowed row has its own defect, and the case fails under it", async () => {
  for (const [caseId, cells] of Object.entries(OBSERVED)) {
    const testCase = byId.get(caseId);
    assert.ok(testCase);
    for (const cell of cells) {
      assert.ok(heldDataDefects(caseId, cells, cell)?.length, `${caseId} ${cell}`);
      const standIn = createHeldDataStandIn();
      standIn.fault(cell as HeldDataFault);
      if (testCase.verdict === "per-record") {
        const citedRequirement: RequirementRecord | undefined = testCase.requirements.find(({ id }) => id === cell);
        assert.ok(citedRequirement, cell);
        // biome-ignore lint/performance/noAwaitInLoops: each cell's fault needs its own peer.
        const results: readonly AssertionResult[] = await runFamilyAssertions(testCase, {
          families: { heldData: standIn },
        });
        assert.equal(
          results.find((entry) => entry.caseId === assertionId(testCase, citedRequirement))?.outcome,
          "fail"
        );
        continue;
      }
      const result: Awaited<ReturnType<typeof runFamilyCase>> = await runFamilyCase(testCase, {
        families: { heldData: standIn },
      });
      if (caseId.startsWith("CL-29/O8-owner-return-")) {
        assert.ok(
          result.outcome === "fail" ||
            (result.outcome === "not-verified" &&
              result.missingInput ===
                "UNVERIFIED: No successful owner delivery proved the data and return path were eligible."),
          `${caseId} under ${cell}: ${JSON.stringify(result)}`
        );
      } else {
        assert.equal(result.outcome, "fail", `${caseId} under ${cell}: ${JSON.stringify(result)}`);
      }
    }
  }
});

test("a client sentence of a narrowed row is cited by a case or listed Not verified with its missing input", () => {
  const cited = new Set(HELD_DATA_FAMILY_CASES.flatMap(({ requirements }) => requirements.map(({ id }) => id)));
  const clientCells = CORE_RECORDS.filter(({ id, role }) => role === "client" && NARROWED.test(id)).map(({ id }) => id);
  assert.ok(clientCells.length > 0);
  for (const id of clientCells) {
    const named = id in HELD_DATA_UNOBSERVED_CELLS;
    assert.notEqual(cited.has(id), named, `${id} must be cited or named unobserved, not both or neither`);
    if (named) {
      assert.ok(HELD_DATA_UNOBSERVED_CELLS[id]?.trim(), id);
    }
  }
  for (const id of Object.keys(HELD_DATA_UNOBSERVED_CELLS)) {
    assert.ok(clientCells.includes(id), `${id} is not a client cell of a narrowed row`);
  }
});

const OPACITY_CASE = "CL-1/selected-view-uri-is-sent-as-an-opaque-identifier";
const ENVELOPE_CASE = "CL-1/authorization-request-names-only-the-accepted-source";

test('the `CL-1/selected-view-uri…` family case cites `["5.8-4-cl"]`', () => {
  const testCase = byId.get(OPACITY_CASE);
  assert.ok(testCase, OPACITY_CASE);
  assert.deepEqual(
    testCase.requirements.map(({ id }) => id),
    ["5.8-4-cl"]
  );
});

test("a client with a well-formed envelope and a changed opaque identifier fails 5.8-4-cl, not CL-1", async () => {
  const cases = [ENVELOPE_CASE, OPACITY_CASE].map((caseId) => {
    const testCase = byId.get(caseId);
    assert.ok(testCase, caseId);
    return testCase;
  });
  const standIn = createHeldDataStandIn();
  // The changed identifier is the opacity case's defect; the envelope stays well formed.
  standIn.fault("5.8-4-cl" as HeldDataFault);
  const results = await Promise.all(
    cases.map((testCase) => runFamilyCase(testCase, { families: { heldData: standIn } }))
  );
  const subject = { id: "Held-data stand-in", version: "0.1", limits: [] };
  const report = buildAssessmentReport({ subject, plan: cases.flatMap(familyPlanItems), results });
  const outcome = (id: string) => report.records.find(({ record }) => record.id === id)?.outcome;
  assert.equal(outcome("5.8-4-cl"), "fail");
  assert.equal(outcome("CL-1"), "pass");
});
