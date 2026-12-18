// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The second round of record groups was built in separate lanes. Where two lanes judge the same record with
// different cases, the report must fail the record when either case fails: one case's Pass must not hide
// another's Fail.

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { failedCaseOutcome, legacyRecord } from "./legacy-record-kit.ts";

const subject = { id: "fake adapter", version: "0", limits: [] };
const evidence = [{ source: "s", observation: "o" }] as const;
const plan = buildAssessmentPlan({ roles: ["authorization-server"] });

/** The records two groups judge with different cases, and the cases that judge each. */
const SHARED: Readonly<Record<string, readonly string[]>> = {
  "7-1379-5": ["AS-3a/", "AS-7a/"],
  "7-1379-7": ["AS-3a/", "AS-7a/"],
  "7-1390-4": ["AS-3a/", "AS-29a/"],
};

function outcomeOf(id: string, results: readonly AssertionResult[]) {
  return legacyRecord(assessPlan({ subject, plan, results }).records.find(({ record }) => record.id === id)).outcome;
}

for (const [id, prefixes] of Object.entries(SHARED)) {
  const entry = plan.entries.find(({ record }) => record.id === id);
  assert.ok(entry && entry.kind === "cases", `${id} is decided by cases`);
  const items = entry.cases.filter((item) => !item.legacy);
  test(`${id} is judged by ${prefixes.join(" and ")}, and either case failing fails the record`, () => {
    assert.equal(items.length, prefixes.length);
    for (const prefix of prefixes) {
      assert.ok(
        items.some((item) => item.caseId.startsWith(prefix)),
        `${id} is planned to ${prefix}`
      );
    }
    for (const failing of items) {
      const results = items.map(
        (item): AssertionResult =>
          item === failing
            ? { caseId: item.caseId, outcome: "fail", detail: "d", evidence }
            : { caseId: item.caseId, outcome: "pass", evidence }
      );
      assert.equal(outcomeOf(id, results), failedCaseOutcome(id), `${failing.caseId} failing is not hidden`);
    }
    assert.equal(
      outcomeOf(
        id,
        items.map((item): AssertionResult => ({ caseId: item.caseId, outcome: "pass", evidence }))
      ),
      "pass"
    );
  });
}

// The consent display faults change what the retained consent artifact holds; the grant of the same exchange is
// unchanged, so AS-3a passes while AS-7a fails, and the record still fails.
for (const fault of ["7-1379-5", "7-1379-7"] as const) {
  test(`the ${fault} fault fails AS-7a, leaves AS-3a passing, and the report fails ${fault}`, async () => {
    const results: AssertionResult[] = [];
    for (const prefix of ["AS-3a/", "AS-7a/"]) {
      // One stand-in per case: the stand-in keeps the identity and approval state of the case before, so AS-7a read
      // after AS-3a on the same stand-in no longer starts from the fixture it was written against.
      const authorization = createAuthorizationStandIn();
      authorization.fault(fault);
      const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.startsWith(prefix));
      assert.ok(testCase);
      // biome-ignore lint/performance/noAwaitInLoops: one case at a time against one stand-in
      results.push(...(await runFamilyAssertions(testCase, { families: { authorization } })));
    }
    const own = (prefix: string) =>
      results.find(({ caseId }) => caseId.startsWith(prefix) && caseId.endsWith(`@${fault}`));
    assert.equal(own("AS-3a/")?.outcome, "pass");
    assert.equal(own("AS-7a/")?.outcome, "fail");
    assert.equal(outcomeOf(fault, results), failedCaseOutcome(fault));
  });
}
