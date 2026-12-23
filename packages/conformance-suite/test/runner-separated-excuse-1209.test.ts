// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Protected risk: a co-located topology declaration must not turn a separated-duty record Not applicable; topology
// applicability is reworked in a separate lane, so until then the record stays not-run.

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
    evidence: [
      { kind: "role-manifest" as const, source: "boot file", observedState: "co-located" as const, sha256 },
      ...extra,
    ],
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

function testCase(
  byRecord: Record<string, AssertionOutcome>,
  unjudged?: Record<string, string>
): FamilyCase<"authorization"> {
  return {
    caseId: "synthetic/separated",
    family: "authorization",
    requirements: [record],
    ...(unjudged && { unjudged }),
    run: async () => ({ byRecord }),
  };
}

describe("separated-duty records are never excused by a co-located declaration", () => {
  it("leaves an unjudged record undecided (not-run or error) even with well-formed co-located evidence", async () => {
    const [result] = await runFamilyAssertions(testCase({}, { "AS-18a": "not exercised" }), adapter());
    assert.notEqual(result?.outcome, "not-applicable");
    assert.ok(result?.outcome === "not-run" || result?.outcome === "error", String(result?.outcome));
  });

  it("never replaces a captured failure", async () => {
    const [result] = await runFamilyAssertions(testCase({ "AS-18a": failure }), adapter());
    assert.equal(result?.outcome, "fail");
  });

  it("is not excused when a separate AS answers on another origin", async () => {
    const [result] = await runFamilyAssertions(
      testCase({}, { "AS-18a": "not exercised" }),
      adapter({ authorizationServerUrl: "https://as.example.invalid" })
    );
    assert.notEqual(result?.outcome, "not-applicable");
  });
});
