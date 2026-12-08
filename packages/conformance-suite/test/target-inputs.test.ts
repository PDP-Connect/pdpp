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

const DECLARED_ADAPTER = /^A declared deployment adapter \(Core 2658\)/u;
const UPGRADE_FIXTURE = /declared upgrade fixture/u;
const LAUNCHER = /launcher/u;
const CORE_2743 = /Core 2743/u;
const REGISTERED_PROFILE = /registered processing profile/u;
const ONE_PROBE = /one probe in which the stand-in client offers deletion/u;
const FAULT_SEAM = /fault-injection|stop between durable retention/u;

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

  it("names the declared adapter seam, not a suite fixture, for the lookup-order, collection and introspection records", () => {
    const seamed = [
      "8.L2234a",
      "RS-9a-lookup-order",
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
    const inputs = new Map(Object.values(TARGET_INPUTS).flatMap((entries) => Object.entries(entries)));
    for (const id of seamed) {
      assert.match(inputs.get(id) ?? "", DECLARED_ADAPTER, id);
    }
  });

  it("asks for a declared upgrade fixture, supplied by the target's launcher, for the pre-upgrade records", () => {
    const inputs = new Map(Object.values(TARGET_INPUTS).flatMap((entries) => Object.entries(entries)));
    for (const id of ["S10-token-security-20", "S10-token-security-21a", "S10-token-security-21b"]) {
      const text = inputs.get(id) ?? "";
      assert.match(text, UPGRADE_FIXTURE, id);
      assert.match(text, LAUNCHER, id);
      assert.match(text, CORE_2743, id);
    }
  });

  it("leaves no processing-profile input on a record the target cannot supply it for", () => {
    const named = Object.values(TARGET_INPUTS).flatMap((entries) => Object.entries(entries));
    for (const [id, text] of named) {
      assert.doesNotMatch(text, REGISTERED_PROFILE, `${id} asks the target for a profile none can register`);
    }
  });

  it("makes a record the suite alone can close the suite's, with no target input", () => {
    // 6.R1299-1: the suite owns the client, so it must make the client offer deletion. The S10 and P4 crash records
    // need a fault-injection seam the suite defines nowhere, so no deployed target could close them today.
    const owed = ["6.R1299-1", "S10-revocation-16", "S10-revocation-17", "P4-7"];
    const named = new Set(Object.values(TARGET_INPUTS).flatMap((entries) => Object.keys(entries)));
    for (const id of owed) {
      assert.ok(!named.has(id), `${id} must not be blamed on the target`);
      const holder = [...cases.values()].find(
        (testCase) => testCase.unjudged?.[id] !== undefined && testCase.requirements.some((entry) => entry.id === id)
      );
      assert.ok(holder, `${id} is left unjudged by no registered case`);
      assert.equal(holder.targetInputs?.[id], undefined, id);
    }
    const reason = (id: string) =>
      [...cases.values()].map((testCase) => testCase.unjudged?.[id]).find((text) => text !== undefined) ?? "";
    assert.match(reason("6.R1299-1"), ONE_PROBE);
    for (const id of ["S10-revocation-16", "S10-revocation-17", "P4-7"]) {
      assert.match(reason(id), FAULT_SEAM, id);
    }
  });
});
