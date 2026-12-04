// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A case that cites several Core records states its outcome for each record on its own.
//
// Protected risk: the runner copied one verdict to every record a case cited. A case that
// checked duty A and found duty B violated reported A as failed with B's evidence, and a case
// that passed after observing only A awarded B a pass it never observed.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { AssertionOutcome } from "../src/report/result.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

const B_VIOLATED = /B violated/u;
const A_HELD = /A held/u;
const B_UNOBSERVED = /B is never exercised/u;
const [A, B] = ["AS-2a", "AS-2b"] as const;
const adapter = { families: { authorization: {} } } as never;
const evidence = (observation: string) => [{ source: "synthetic", observation }] as const;
const pass = (observation: string): AssertionOutcome => ({ outcome: "pass", evidence: evidence(observation) });
const fail = (observation: string): AssertionOutcome => ({
  outcome: "fail",
  detail: observation,
  evidence: evidence(observation),
});

const twoRecordCase = (
  run: FamilyCase<"authorization">["run"],
  declared: Pick<FamilyCase<"authorization">, "verdict" | "unjudged"> = {}
): FamilyCase<"authorization"> => ({
  caseId: "synthetic/two-records",
  family: "authorization",
  requirements: requirementRecords([A, B]),
  ...declared,
  run,
});

const byId = (results: Awaited<ReturnType<typeof runFamilyAssertions>>) =>
  Object.fromEntries(results.map((result) => [result.caseId.split("@")[1], result]));

describe("a case that cites several records", () => {
  it("reports A pass and B fail when it passes A and violates B", async () => {
    const results = byId(
      await runFamilyAssertions(
        twoRecordCase(async () => ({ byRecord: { [A]: pass("A held"), [B]: fail("B violated") } })),
        adapter
      )
    );
    assert.equal(results[A]?.outcome, "pass");
    assert.equal(results[B]?.outcome, "fail");
    assert.match(JSON.stringify(results[A]), A_HELD);
    assert.doesNotMatch(JSON.stringify(results[A]), B_VIOLATED);
  });

  it("leaves a record it did not observe Not verified, never passed", async () => {
    const results = byId(
      await runFamilyAssertions(
        twoRecordCase(async () => ({ byRecord: { [A]: pass("A held") } })),
        adapter
      )
    );
    assert.equal(results[A]?.outcome, "pass");
    assert.equal(results[B]?.outcome, "not-verified");
  });

  it("refuses one verdict that does not say which records it judges", async () => {
    const results = await runFamilyAssertions(
      twoRecordCase(async () => pass("something held")),
      adapter
    );
    assert.deepEqual(
      results.map(({ outcome }) => outcome),
      ["not-verified", "not-verified"]
    );
    assert.ok(results.every((result) => result.outcome === "not-verified" && result.cause === "suite"));
  });

  it("states one verdict for every record when the case declares it judges them all", async () => {
    const results = await runFamilyAssertions(
      twoRecordCase(async () => fail("one probe failed"), { verdict: "every-record" }),
      adapter
    );
    assert.deepEqual(
      results.map(({ outcome }) => outcome),
      ["fail", "fail"]
    );
  });

  it("leaves a record the case declares it does not observe Not verified, whatever the verdict", async () => {
    const results = byId(
      await runFamilyAssertions(
        twoRecordCase(async () => pass("A held"), {
          verdict: "every-record",
          unjudged: { [B]: "B is never exercised" },
        }),
        adapter
      )
    );
    assert.equal(results[A]?.outcome, "pass");
    assert.equal(results[B]?.outcome, "not-verified");
    assert.match(JSON.stringify(results[B]), B_UNOBSERVED);
  });

  it("is declared by every registered multi-record case or answered per record", () => {
    const undeclared = registeredFamilyCaseList().filter(
      ({ requirements, verdict }) => requirements.length > 1 && verdict !== "every-record"
    );
    // A case without the declaration must return byRecord; the registry holds none that shares a verdict silently.
    assert.deepEqual(
      undeclared.map(({ caseId }) => caseId),
      []
    );
  });

  it("gives AS-30d no whole-record pass from one half: each case that cites it leaves it unjudged", () => {
    // AS-30d states two refusals: an unmet minimum is access_denied, a malformed minimum is
    // invalid_authorization_details. The AS-30a case observes the first, the AS-53 case the second.
    // A verdict that judged AS-30d from either case would pass the half it never sent.
    const citing = registeredFamilyCaseList().filter(({ requirements }) =>
      requirements.some(({ id }) => id === "AS-30d")
    );
    assert.ok(citing.length > 0);
    const judging = citing.filter(
      ({ verdict, unjudged }) => verdict === "every-record" && unjudged?.["AS-30d"] === undefined
    );
    assert.deepEqual(
      judging.map(({ caseId }) => caseId),
      []
    );
  });
});
