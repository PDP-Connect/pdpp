// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import {
  decodeWireDecision,
  recordDecodedFailure,
  withSingleAssertionRecorder,
} from "../src/harness/verdict-policy.ts";
import { assessClause } from "../src/report/requirements.ts";
import { reason } from "../src/report/verdict.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { Observation } from "../src/tests/resource-family-kit.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

test("closed wire decoding rejects status-only success and names a missing decision", () => {
  const control = {
    accepted: ({ body }: { body: unknown }) => (body === "known" ? body : undefined),
    refused: ({ body }: { body: unknown }) => (body === "known_error" ? body : undefined),
  };
  for (const status of [0, 302, 408, 429, 502, 503, 504]) {
    assert.deepEqual(decodeWireDecision({ status, body: "known_error" }, control, "wire decision"), {
      decision: "non-decision",
      lacks: "wire decision",
    });
  }
  assert.equal(decodeWireDecision({ status: 200, body: {} }, control, "wire decision").decision, "undecodable");
  assert.equal(decodeWireDecision({ status: 200, body: "known" }, control, "wire decision").decision, "accepted");
  assert.equal(decodeWireDecision({ status: 400, body: "known_error" }, control, "wire decision").decision, "refused");
});

test("a decoded failure survives a later thrown missing input without leaking across concurrent cases", async () => {
  const fixture = { families: { resources: {} } } as never;
  const oneCase = (broken: boolean): FamilyCase<"resources"> => ({
    caseId: "fixture/verdict-recording",
    requirements: requirementRecords(["RS-1"]),
    family: "resources",
    run: async () => {
      const observations = new Observation("Scoped synthetic fixture");
      observations.expectDecision({ decision: "decoded", matches: !broken }, "Correct", "Decoded mismatch");
      await Promise.resolve();
      throw stop.fixture("later-independent-control", "Later independent control is unavailable");
    },
  });
  const [failed, missing] = await Promise.all([
    runFamilyAssertions(oneCase(true), fixture),
    runFamilyAssertions(oneCase(false), fixture),
  ]);
  assert.equal(failed[0]?.outcome, "fail");
  assert.equal(legacyOutcomeName(missing[0]?.outcome), "not-verified");
});

test("a recorded decision survives cleanup exceptions without exposing raw error text", async () => {
  const known = "Decoded fixture mismatch";
  const value = await withSingleAssertionRecorder(
    async () => {
      recordDecodedFailure("Synthetic assertion", known);
      await Promise.resolve();
      throw new TypeError("Raw runtime detail");
    },
    () => false
  );
  assert.deepEqual(value, {
    outcome: "fail",
    detail: known,
    evidence: [{ source: "Synthetic assertion", observation: known }],
  });
});

test("an earlier observation from another case cannot swallow a harness error", async () => {
  const failure = new TypeError("Fixture setup failed");
  const [withDecision, withoutDecision] = await Promise.allSettled([
    withSingleAssertionRecorder(
      async () => {
        recordDecodedFailure("Synthetic assertion", "Decoded");
        await Promise.resolve();
        throw new Error("Cleanup");
      },
      () => false
    ),
    withSingleAssertionRecorder(
      () => Promise.reject(failure),
      () => true
    ),
  ]);
  assert.equal(withDecision.status, "fulfilled");
  assert.equal(withoutDecision.status, "rejected");
  if (withoutDecision.status === "rejected") {
    assert.equal(withoutDecision.reason, failure);
  }
});

test("a missing decision must name the missing input", () => {
  const contract = { accepted: () => undefined, refused: () => undefined };
  assert.throws(() => decodeWireDecision({ body: null, status: 503 }, contract, "   "), {
    message: "A wire decision must name its missing input.",
  });
});

test("a shared failed observation remains visible even when none of its records can own it", async () => {
  const requirements = requirementRecords(["RS-1", "RS-13"]);
  const candidate: FamilyCase<"resources"> = {
    caseId: "fixture/unbound-failure",
    family: "resources",
    requirements,
    unjudged: Object.fromEntries(requirements.map(({ id }) => [id, "this detail was not observed"])),
    verdict: "every-record",
    run: async () => ({
      outcome: "fail",
      detail: "Independent observation failed",
      evidence: [{ source: "fixture", observation: "Wrong result" }],
    }),
  };
  const outcomes = await runFamilyAssertions(candidate, { families: { resources: {} } } as never);
  assert.ok(
    outcomes.every((row) => row.outcome === "fail" && row.detail.includes("not attributed to an individual duty"))
  );
});

test("a role-ambiguous unresolved case prevents a passing bound case from closing the duty", () => {
  const base = CLAUSE_MATRIX.find((c) => c.level === "must" && c.role.includes("resource-server"));
  assert.ok(base);
  const unresolved = "MISSING-ROLE/incomplete";
  const scoped = "RS-1/fixture-bound-observation";
  const clause = { ...base, observable: "black-box-http" as const, partial: undefined, caseIds: [scoped, unresolved] };
  const result = assessClause(
    clause,
    new Map([
      [scoped, { outcome: "pass" as const }],
      [unresolved, { outcome: "not-run" as const, reason: reason.fixture("observation", "The case could not run.") }],
    ]),
    new Set(["resource-server"])
  );
  assert.equal(result.result, "not-run");
  assert.deepEqual(
    result.reasons.map(({ code }) => code),
    ["fixture:observation"],
    `${unresolved} must keep the clause open with its own reason`
  );
});
