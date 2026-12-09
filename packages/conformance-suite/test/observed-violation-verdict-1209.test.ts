// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { ObservedConformanceFailure } from "../src/harness/observed-conformance-failure.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { AssertionOutcome, Evidence } from "../src/report/result.ts";
import type { RequirementRecord } from "../src/requirements/catalog.ts";

const record = (id: string): RequirementRecord => ({
  id,
  text: "Synthetic report-only duty.",
  role: "authorization-server",
  level: "must",
  coreLine: 1,
  evidenceMethod: "exchange",
  trigger: { kind: "unconditional" },
});
const adapter = { families: { authorization: { kind: "authorization", limits: [] } } } as unknown as TargetAdapter;
const exchange: Evidence = {
  request: { method: "GET", url: "https://fixture.invalid/observation", headers: {} },
  response: { status: 200, headers: {}, body: "synthetic observation" },
};
const batch = (run: FamilyCase<"authorization">["run"]): FamilyCase<"authorization"> => ({
  caseId: "fixture/report-attribution",
  family: "authorization",
  verdict: "per-record",
  requirements: [record("AS-28a"), record("AS-28c")],
  run,
});

test("a captured failure judges its own record without finding another record failed", async () => {
  for (const target of ["AS-28a", "AS-28c"]) {
    const rows = await runFamilyAssertions(
      batch(async () => {
        throw new ObservedConformanceFailure("A required fixture marker was missing.", [exchange], target);
      }),
      adapter
    );
    const failed = rows.filter((row) => row.outcome === "fail");
    assert.deepEqual(
      failed.map((row) => row.caseId),
      ["fixture/report-attribution@" + target]
    );
    assert.ok(failed[0]?.detail.startsWith("A required fixture marker"));
    assert.equal(rows.find((row) => row.caseId !== failed[0]?.caseId)?.outcome, "not-run");
  }
});

test("ordinary exceptions, foreign records, and no completed response are not product failures", async () => {
  for (const error of [
    new Error("Fixture plumbing error"),
    new ObservedConformanceFailure("Wrong record", [exchange], "other-record"),
    new ObservedConformanceFailure("Unobserved", [], "AS-28a"),
  ]) {
    const results = await runFamilyAssertions(
      batch(async () => {
        throw error;
      }),
      adapter
    );
    assert.deepEqual(
      results.map((result) => result.outcome),
      ["error", "error"]
    );
  }
});

test("a clean result remains a pass only with the case's existing evidence", async () => {
  const observed: AssertionOutcome = {
    outcome: "pass",
    evidence: [
      {
        source: "fixture",
        observation: "The synthetic marker was present.",
      },
    ],
  };
  const rows = await runFamilyAssertions(
    batch(async () => ({
      byRecord: {
        "AS-28a": observed,
        "AS-28c": observed,
      },
    })),
    adapter
  );
  assert.deepEqual(
    rows.map((row) => row.outcome),
    ["pass", "pass"]
  );
});
