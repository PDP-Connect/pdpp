// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A record a case declares it does not observe is never reported passed, and a not-applicable
// outcome holds only for a record whose Core condition it names.
//
// Protected risk: a case that returned per-record outcomes bypassed its own `unjudged` declaration,
// so a record the case said it never observed was reported passed; and the single-outcome runner
// accepted a not-applicable outcome for a record whose trigger is a different Core condition.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import type { AssertionOutcome } from "../src/report/result.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const [A, B] = ["AS-2a", "AS-2b"] as const;
const adapter = { families: { authorization: {} } } as never;
const evidence = [{ source: "synthetic", observation: "held" }] as const;
const pass: AssertionOutcome = { outcome: "pass", evidence };

describe("per-record outcomes honour the case's own unjudged declaration", () => {
  it("keeps a declared-unjudged record Not verified even when the case returns a pass for it", async () => {
    const testCase: FamilyCase<"authorization"> = {
      caseId: "synthetic/unjudged-with-pass",
      family: "authorization",
      requirements: requirementRecords([A, B]),
      unjudged: { [B]: "B is never exercised" },
      run: async () => ({ byRecord: { [A]: pass, [B]: pass } }),
    };
    const results = await runFamilyAssertions(testCase, adapter);
    const byRecord = Object.fromEntries(results.map((result) => [result.caseId.split("@")[1], result]));
    assert.equal(byRecord[A]?.outcome, "pass");
    assert.equal(legacyOutcomeName(byRecord[B]?.outcome), "not-verified");
  });

  it("keeps an explicit per-record failure when a stale unjudged note is present", async () => {
    const failure: AssertionOutcome = { outcome: "fail", detail: "observed contradiction", evidence };
    const testCase: FamilyCase<"authorization"> = {
      caseId: "synthetic/unjudged-with-fail",
      family: "authorization",
      requirements: requirementRecords([A, B]),
      unjudged: { [B]: "stale annotation" },
      run: async () => ({ byRecord: { [A]: pass, [B]: failure } }),
    };
    const results = await runFamilyAssertions(testCase, adapter);
    assert.equal(results.find((result) => result.caseId.endsWith(`@${B}`))?.outcome, "fail");
  });
});

describe("a not-applicable outcome from the single-outcome runner", () => {
  const [unmet] = requirementRecords(["AS-30d"]);
  const [other] = requirementRecords(["AS-30e"]);
  assert.ok(unmet && other && unmet.trigger.kind !== "unconditional" && other.trigger.kind !== "unconditional");
  const notApplicable = (record: typeof unmet): AssertionOutcome => {
    assert.ok(record.trigger.kind !== "unconditional");
    return {
      outcome: "not-applicable",
      condition: { condition: record.trigger.condition, coreLine: record.trigger.coreLine },
      evidence: [{ source: "synthetic", observation: "condition absent" }],
    } as AssertionOutcome;
  };
  const caseFor = (record: typeof unmet, outcome: AssertionOutcome): FamilyCase<"authorization"> => ({
    caseId: "synthetic/single",
    family: "authorization",
    requirements: [record],
    run: async () => outcome,
  });

  it("is refused for a record whose trigger is a different Core condition", async () => {
    const result = await runFamilyCase(caseFor(other, notApplicable(unmet)), adapter);
    assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  });

  it("is kept for a record whose trigger is the condition it names", async () => {
    const result = await runFamilyCase(caseFor(unmet, notApplicable(unmet)), adapter);
    assert.equal(result.outcome, "not-applicable");
  });
});

it("keeps a decoded review mismatch in a family case as a conformance failure", async () => {
  const { ObservedConformanceFailure } = await import("../src/harness/observed-conformance-failure.ts");
  const [record] = requirementRecords(["RS-1"]);
  assert.ok(record);
  const testCase: FamilyCase<"resources"> = {
    caseId: "synthetic/decoded-review-mismatch",
    family: "resources",
    requirements: [record],
    run: () => {
      throw new ObservedConformanceFailure("The decoded review widened the requested fields.", [
        {
          request: { method: "GET", url: "owner review", headers: {} },
          response: { status: 200, headers: {}, body: '{"fields":["extra"]}' },
        },
      ]);
    },
  };
  const result = await runFamilyCase(testCase, { families: { resources: {} as never } });
  assert.equal(result.outcome, "fail");
  assert.equal(result.detail, "The decoded review widened the requested fields.");
  assert.equal(result.evidence?.[0]?.source, "owner review");
  assert.equal(result.evidence?.[0]?.observation, "The decoded review widened the requested fields.");
});

it("does not copy a thrown response-body value into a reported missing input", async () => {
  const credential = "opaque-fake-value";
  const testCase: FamilyCase<"authorization"> = {
    caseId: "synthetic/private-error",
    family: "authorization",
    requirements: requirementRecords([A]),
    run: () => Promise.reject(new Error(`response body echoed ${credential}`)),
  };
  const result = await runFamilyCase(testCase, adapter);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  // The exception itself is kept for the private results only (`thrown`); the public projection drops it
  // (thrown-exception-private-1212.test.ts). Everything reported outside it must not carry the body value.
  const { thrown, ...reported } = result as typeof result & { thrown?: unknown };
  assert.equal(JSON.stringify(reported).includes(credential), false);
});

const sourced: AssertionOutcome = { outcome: "fail", detail: "Witnessed contradiction", evidence };
const opaque: AssertionOutcome = {
  outcome: "fail",
  detail: "No attributed evidence",
  evidence: [{ source: " ", observation: " " }],
};

it("the aggregate runner keeps a sourced failure despite a stale single-record unjudged note", async () => {
  const candidate: FamilyCase<"authorization"> = {
    caseId: "fixture/single-observed",
    family: "authorization",
    requirements: requirementRecords([A]),
    unjudged: { [A]: "stale registration" },
    run: () => Promise.resolve(sourced),
  };
  assert.equal((await runFamilyCase(candidate, adapter)).outcome, "fail");
  assert.equal((await runFamilyAssertions(candidate, adapter))[0]?.outcome, "fail");
});

it("a shared Pass is not credited when an unobserved duty was declared", async () => {
  const candidate: FamilyCase<"authorization"> = {
    caseId: "fixture/unobserved-bound",
    family: "authorization",
    requirements: requirementRecords([A, B]),
    unjudged: { [B]: "unobserved fixture control" },
    verdict: "every-record",
    run: () => Promise.resolve(pass),
  };
  const got = await runFamilyCase(candidate, adapter);
  assert.equal(legacyOutcomeName(got.outcome), "not-verified");
});

it("blank family evidence cannot cause a decision", async () => {
  const candidate: FamilyCase<"authorization"> = {
    caseId: "fixture/no-observation",
    family: "authorization",
    requirements: requirementRecords([A, B]),
    unjudged: { [B]: "unobserved fixture control" },
    run: () => Promise.resolve({ byRecord: { [A]: { outcome: "pass", evidence: opaque.evidence }, [B]: opaque } }),
  };
  const outcomes = await runFamilyAssertions(candidate, adapter);
  assert.deepEqual(
    outcomes.map(({ outcome }) => legacyOutcomeName(outcome)),
    ["not-verified", "not-verified"]
  );
});

it("a recorded single-duty failure survives an unrelated teardown exception", async () => {
  const { recordDecodedFailure } = await import("../src/harness/verdict-policy.ts");
  const candidate: FamilyCase<"authorization"> = {
    caseId: "fixture/recorded-before-teardown",
    family: "authorization",
    requirements: requirementRecords([A]),
    run: () => {
      recordDecodedFailure("inert fixture", "Observed contradictory answer");
      throw new Error("unrelated controlled teardown");
    },
  };
  assert.equal((await runFamilyCase(candidate, adapter)).outcome, "fail");
  assert.equal((await runFamilyAssertions(candidate, adapter))[0]?.outcome, "fail");
});

it("keeps sourced group failures without claiming attribution to the cited duties", async () => {
  const candidate: FamilyCase<"authorization"> = {
    caseId: "fixture/unbound-group-failure",
    family: "authorization",
    requirements: requirementRecords([A, B]),
    verdict: "per-record",
    run: async () => sourced,
  };
  const outcomes = await runFamilyAssertions(candidate, adapter);
  assert.equal(outcomes.length, 2);
  for (const result of outcomes) {
    assert.equal(result.outcome, "fail");
    assert.ok(result.detail.includes("not attributed to an individual duty"));
    assert.deepEqual(result.evidence, evidence);
  }
});
