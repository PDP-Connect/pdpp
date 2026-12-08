// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A record left unobserved because the target must supply an input is the target's Not verified,
// naming that input; a record only in `unjudged` stays the suite's.
//
// Protected risk: a map entry for a record its case does not cite or leave unjudged would never
// apply, so the report would blame the suite for a gap only the target can close.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { TARGET_INPUTS } from "../src/tests/target-inputs.ts";

const cases = new Map(registeredFamilyCaseList().map((testCase) => [testCase.caseId, testCase]));

describe("target inputs", () => {
  it("every entry names a registered case that cites the record and leaves it unjudged", () => {
    for (const [caseId, inputs] of Object.entries(TARGET_INPUTS)) {
      const testCase = cases.get(caseId);
      assert.ok(testCase, `${caseId} is not a registered case`);
      for (const [recordId, input] of Object.entries(inputs)) {
        assert.ok(
          testCase.requirements.some(({ id }) => id === recordId),
          `${caseId} does not cite ${recordId}`
        );
        assert.equal(testCase.unjudged?.[recordId], input, `${caseId} must keep ${recordId} unjudged`);
        assert.equal(testCase.targetInputs?.[recordId], input);
      }
    }
  });

  it("attributes a declared record to the target and leaves other unjudged records to the suite", async () => {
    const [target, suite] = ["AS-2a", "AS-2b"] as const;
    const testCase: FamilyCase<"authorization"> = {
      caseId: "synthetic/target-inputs",
      family: "authorization",
      requirements: requirementRecords([target, suite]),
      verdict: "every-record",
      run: async () => ({ outcome: "pass", observed: "x" }) as never,
      unjudged: { [target]: "needs a fixture", [suite]: "not yet observed" },
      targetInputs: { [target]: "needs a fixture" },
    };
    const results = await runFamilyAssertions(testCase, { families: { authorization: {} } } as never);
    const cause = (id: string) => {
      const result = results.find(({ caseId }) => caseId.endsWith(id));
      return result?.outcome === "not-verified" ? result.cause : undefined;
    };
    assert.equal(cause(target), "target");
    assert.equal(cause(suite), "suite");
  });
});
