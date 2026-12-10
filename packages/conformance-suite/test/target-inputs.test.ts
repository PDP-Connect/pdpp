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
import { ownerOf, reason } from "../src/report/verdict.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { LEGACY_RECORD_CASES } from "../src/tests/case-judgements.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { SUITE_INPUT_GAPS, TARGET_INPUTS } from "../src/tests/target-inputs.ts";

const NAMES_MEMBER = /openCollectionTimeline|separatedIntrospectionFixture|defines no member for this yet/u;
const NO_MEMBER = /defines no member for this yet/u;
const CORE_2658 = /Core 2658/u;
const UPGRADE_SEAM =
  /issueLegacyFamily and upgradeFamilies.+AS-21\/upgrade-requires-fresh-consent-for-unlinked-family/u;
const REGISTERED_PROFILE = /registered processing profile/u;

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
        assert.equal(testCase.unjudged?.[recordId], input.text, `${caseId} must keep ${recordId} unjudged`);
        assert.equal(testCase.recordNeeds?.[recordId], input);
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
      recordNeeds: { [target]: reason.fixture("synthetic-fixture", "needs a fixture") },
    };
    const results = await runFamilyAssertions(testCase, { families: { authorization: {} } } as never);
    const cause = (id: string) => {
      const result = results.find(({ caseId }) => caseId.endsWith(id));
      return result && "reason" in result ? ownerOf(result.reason.code) : undefined;
    };
    assert.equal(cause(target), "developer");
    assert.equal(cause(suite), "suite");
  });

  it("names the adapter member that supplies each adapter-observed input, or says the suite defines none", () => {
    // Core 2658 covers held-data assertions only, so it is not cited for lookup order, collection timing or introspection.
    const observed = [
      "RS-9a-lookup-order",
      "8.L2234a",
      "8.L2259a",
      "8.L2334c",
      "8.L2184a",
      "8.10-8",
      "8.L2195f",
      "7-1477-1",
      "AS-2b",
      "AS-5a",
      "8.L2002a",
      "8.L2002b",
      "8.L2006a",
      "AS-18a",
    ];
    const inputs = new Map([
      ...Object.values(TARGET_INPUTS).flatMap((entries) =>
        Object.entries(entries).map(([id, need]) => [id, need.text] as const)
      ),
      ...Object.values(SUITE_INPUT_GAPS).flatMap((entries) => Object.entries(entries)),
    ]);
    for (const id of observed) {
      assert.match(inputs.get(id) ?? "", NAMES_MEMBER, id);
      assert.doesNotMatch(inputs.get(id) ?? "", CORE_2658, id);
    }
  });

  it("leaves an input no adapter member accepts to the suite, not the target", () => {
    // No real target can supply an input the adapter has no way to accept, so the gap is the suite's.
    for (const [caseId, inputs] of Object.entries(TARGET_INPUTS)) {
      for (const [recordId, input] of Object.entries(inputs)) {
        assert.doesNotMatch(input.text, NO_MEMBER, `${caseId} blames the target for ${recordId}`);
      }
    }
    for (const [caseId, gaps] of Object.entries(SUITE_INPUT_GAPS)) {
      const testCase = cases.get(caseId);
      assert.ok(testCase, `${caseId} is not a registered case`);
      for (const [recordId, gap] of Object.entries(gaps)) {
        assert.ok(
          testCase.requirements.some(({ id }) => id === recordId),
          `${caseId} does not cite ${recordId}`
        );
        assert.match(gap, NO_MEMBER, recordId);
        assert.equal(testCase.unjudged?.[recordId], gap, `${caseId} must keep ${recordId} unjudged`);
        assert.equal(testCase.recordNeeds?.[recordId], undefined, `${caseId} blames the target for ${recordId}`);
      }
    }
  });

  it("names the lifecycle upgrade seam and the case that reads it for the pre-upgrade records", () => {
    const inputs = new Map(
      Object.values(TARGET_INPUTS).flatMap((entries) =>
        Object.entries(entries).map(([id, need]) => [id, need.text] as const)
      )
    );
    for (const id of ["S10-token-security-20", "S10-token-security-21a", "S10-token-security-21b"]) {
      assert.match(inputs.get(id) ?? "", UPGRADE_SEAM, id);
    }
  });

  it("leaves no processing-profile input on a record the target cannot supply it for", () => {
    const named = Object.values(TARGET_INPUTS).flatMap((entries) =>
      Object.entries(entries).map(([id, need]) => [id, need.text] as const)
    );
    for (const [id, text] of named) {
      assert.doesNotMatch(text, REGISTERED_PROFILE, `${id} asks the target for a profile none can register`);
    }
  });

  it("routes the crash records to the one case that reads the lifecycle crash seams", () => {
    // Only AS-44/P4-revocation-completes-after-durable-request-crash reads crashAfterRetainingRevocation and
    // restartAfterRevocationCrash, so no family case cites these records and none leaves them unjudged.
    for (const id of ["S10-revocation-16", "S10-revocation-17", "P4-7"]) {
      assert.deepEqual(LEGACY_RECORD_CASES[id]?.caseIds, ["AS-44/P4-revocation-completes-after-durable-request-crash"]);
      assert.ok(
        ![...cases.values()].some((testCase) => testCase.requirements.some((entry) => entry.id === id)),
        `${id} is still cited by a family case`
      );
    }
  });
});
