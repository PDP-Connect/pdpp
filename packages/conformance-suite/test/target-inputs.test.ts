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
import { INPUT, ownerOf, reason } from "../src/report/verdict.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { LEGACY_RECORD_CASES } from "../src/tests/case-judgements.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { SUITE_INPUT_GAPS, TARGET_INPUTS } from "../src/tests/target-inputs.ts";

const NAMES_MEMBER = /openCollectionTimeline|separatedIntrospectionFixture|defines no member for this yet/u;
const NO_MEMBER = /defines no member for this yet/u;
const CORE_2658 = /Core 2658/u;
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

  it("keeps an observed pass for the statement-residue records, with the statement need beside it", () => {
    // Without observedPass a signed statement could not close the part no exchange shows, and the record stayed open.
    const residue = new Map(
      [...cases.values()].map((testCase) => [testCase.caseId, testCase.statementResidue ?? []] as const)
    );
    for (const [caseId, recordId] of [
      ["RS-5b/client-request-predicates-rejected", "8.L2234a"],
      ["RS-9a/filter-rejected-before-declaration", "RS-9a-lookup-order"],
    ] as const) {
      assert.deepEqual(residue.get(caseId), [recordId]);
      assert.equal(cases.get(caseId)?.recordNeeds?.[recordId]?.code, `input:${INPUT.statementList}`);
    }
  });

  it("turns a passing observation of a statement-residue record into Not run with the pass kept, and a failure stands", async () => {
    const [id] = ["8.L2234a"] as const;
    const need = reason.input(INPUT.statementList, "the resource server's statement of the lookup order");
    const evidence = [{ source: "GET /x", observation: "400 invalid_request" }] as const;
    const build = (own: object): FamilyCase<"authorization"> => ({
      caseId: "synthetic/statement-residue",
      family: "authorization",
      requirements: requirementRecords([id, "8.L2234b"]),
      verdict: "per-record",
      run: async () => ({ byRecord: { [id]: own, "8.L2234b": own } }) as never,
      unjudged: { [id]: need.text },
      recordNeeds: { [id]: need },
      statementResidue: [id],
    });
    const adapter = { families: { authorization: {} } } as never;
    const passed = await runFamilyAssertions(build({ outcome: "pass", evidence }), adapter);
    const own = passed.find(({ caseId }) => caseId.endsWith(id)) as unknown as Record<string, unknown>;
    assert.equal(own.outcome, "not-run");
    assert.equal(own.observedPass, true);
    assert.deepEqual(own.evidence, evidence);
    // The record next to it has no statement need: it keeps its own verdict.
    const other = passed.find(({ caseId }) => caseId.endsWith("8.L2234b"));
    assert.equal(other?.outcome, "pass");
    const failed = await runFamilyAssertions(
      build({ outcome: "fail", detail: "refused after the lookup", evidence }),
      adapter
    );
    assert.equal(failed.find(({ caseId }) => caseId.endsWith(id))?.outcome, "fail");
    // A case that decided nothing leaves the plain need, with no pass to keep.
    const undecided = await runFamilyAssertions(
      build({ outcome: "inconclusive", detail: "no list", evidence }),
      adapter
    );
    const rest = undecided.find(({ caseId }) => caseId.endsWith(id)) as unknown as Record<string, unknown>;
    assert.equal(rest.outcome, "not-run");
    assert.equal(rest.observedPass, undefined);
  });

  it("names the adapter member that supplies each adapter-observed input, or says the suite defines none", () => {
    // Core 2658 covers held-data assertions only, so it is not cited for lookup order, collection timing or introspection.
    const observed = ["8.L2184a", "8.L2195f", "AS-18a"];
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

  it("asks the implementer's statement for rule 8.10-8, and the suite holds no gap for it", () => {
    // Core 2187: whether a server can establish which collections are relevant is internal to it. A suite gap would end
    // as a suite error, which says the suite broke; the statement ends Not run and names what decides the rule.
    const need = TARGET_INPUTS["8.10-1/freshness-lists-each-authorized-instance-once"]?.["8.10-8"];
    assert.equal(need?.code, `input:${INPUT.statementList}`);
    assert.equal(
      Object.values(SUITE_INPUT_GAPS).some((gaps) => "8.10-8" in gaps),
      false
    );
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

  it("leaves no processing-profile input on a record the target cannot supply it for", () => {
    const named = Object.values(TARGET_INPUTS).flatMap((entries) =>
      Object.entries(entries).map(([id, need]) => [id, need.text] as const)
    );
    for (const [id, text] of named) {
      assert.doesNotMatch(text, REGISTERED_PROFILE, `${id} asks the target for a profile none can register`);
    }
  });

  it("routes the crash records to the lifecycle cases that read the crash seams", () => {
    // Only AS-44/P4-revocation-completes-after-durable-request-crash reads crashAfterRetainingRevocation and
    // restartAfterRevocationCrash, and S10-revocation-16's consumed-grant arm is the in-request kill case beside it, so
    // no family case cites these records and none leaves them unjudged.
    const crash = "AS-44/P4-revocation-completes-after-durable-request-crash";
    const expected: Record<string, readonly string[]> = {
      "S10-revocation-16": [crash, "AS-44/P4-consumed-grant-delete-survives-in-request-kill"],
      "S10-revocation-17": [crash],
      "P4-7": [crash],
    };
    for (const [id, caseIds] of Object.entries(expected)) {
      assert.deepEqual(LEGACY_RECORD_CASES[id]?.caseIds, caseIds);
      assert.ok(
        ![...cases.values()].some((testCase) => testCase.requirements.some((entry) => entry.id === id)),
        `${id} is still cited by a family case`
      );
    }
  });
});
