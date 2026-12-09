// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: the separated-deployment Not applicable shortcut replaced an already captured failure, and
// trusted a co-located declaration the run's own addresses contradict.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { AssertionOutcome } from "../src/report/result.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";

const [record] = requirementRecords(["AS-18a"]);
assert.ok(record);
const evidence = [{ source: "synthetic", observation: "held" }] as const;
const failure: AssertionOutcome = { outcome: "fail", detail: "observed contradiction", evidence };
const sha256 = "a".repeat(64);
const colocated = (extra: object[] = []) => ({
  topology: {
    state: "co-located" as const,
    evidence: [{ kind: "role-manifest" as const, source: "boot file", observedState: "co-located" as const, sha256 }, ...extra],
  },
});

function adapter(overrides: object = {}) {
  return {
    families: { authorization: {} },
    capabilities: { separatedDeployment: false },
    baseUrl: "http://127.0.0.1:4000",
    applicability: colocated(),
    ...overrides,
  } as never;
}

function testCase(byRecord: Record<string, AssertionOutcome>, unjudged?: Record<string, string>): FamilyCase<"authorization"> {
  return {
    caseId: "synthetic/separated",
    family: "authorization",
    requirements: [record],
    ...(unjudged && { unjudged }),
    run: async () => ({ byRecord }),
  };
}

describe("separated-duty Not applicable shortcut", () => {
  it("applies to a record the case left unjudged on a validated co-located answer", async () => {
    const [result] = await runFamilyAssertions(testCase({}, { "AS-18a": "not exercised" }), adapter());
    assert.equal(result?.outcome, "not-applicable");
  });

  it("never replaces a captured failure", async () => {
    const [result] = await runFamilyAssertions(testCase({ "AS-18a": failure }), adapter());
    assert.equal(result?.outcome, "fail");
  });

  it("is not trusted when a separate AS answers on another origin", async () => {
    const [result] = await runFamilyAssertions(
      testCase({}, { "AS-18a": "not exercised" }),
      adapter({ authorizationServerUrl: "https://as.example.invalid" })
    );
    assert.notEqual(result?.outcome, "not-applicable");
  });

  it("is not trusted when any evidence entry is malformed or states the opposite topology", async () => {
    const [result] = await runFamilyAssertions(
      testCase({}, { "AS-18a": "not exercised" }),
      adapter({ applicability: colocated([{ kind: "role-manifest", source: "x", observedState: "separated", sha256 }]) })
    );
    assert.notEqual(result?.outcome, "not-applicable");
  });
});
