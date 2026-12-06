// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { FamilyCase } from "../src/harness/runner.ts";
import { familyPlanItems, makeContext, pass, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";

const example = (run: FamilyCase<"resources">["run"]): FamilyCase<"resources"> => ({
  caseId: "fixture:result-integrity",
  family: "resources",
  requirements: requirementRecords(["RS-1", "RS-13"]),
  verdict: "per-record",
  run,
});
const target = { families: { resources: {} } } as never;
const DUPLICATE_CITATION = /Duplicate cited requirement/u;
const proof = [{ source: "fixture", observation: "A decoded result" }] as const;

test("legacy Pass without a usable wire observation is not verified", async () => {
  const result = await runCase(
    {
      caseId: "RS-1/fixture-legacy-pass",
      requirementId: "RS-1",
      assertion: "Fixture must speak on the wire.",
      run: () => Promise.resolve(pass()),
    },
    makeContext({} as never, [])
  );
  assert.equal(result.outcome, "not-verified");
});

test("an uncited record is a suite fault and never credits another record with a Pass", async () => {
  const rows = await runFamilyAssertions(
    example(() =>
      Promise.resolve({
        byRecord: {
          "RS-1": { outcome: "pass", evidence: proof },
          "RS-13": { outcome: "fail", detail: "fixture mismatch", evidence: proof },
          "RS-2": { outcome: "fail", detail: "uncited observation", evidence: proof },
        },
      })
    ),
    target
  );
  assert.equal(rows[0]?.outcome, "not-verified");
  assert.ok(rows[0] && "missingInput" in rows[0] && rows[0].missingInput.includes("RS-2"));
  assert.equal(rows[1]?.outcome, "fail");
});

test("duplicate duty IDs are rejected before assessment planning", () => {
  const duplicate = example(() => Promise.resolve({ outcome: "not-verified", missingInput: "fixture" }));
  const [first] = duplicate.requirements;
  assert.throws(() => familyPlanItems({ ...duplicate, requirements: [first, first] }), DUPLICATE_CITATION);
});

test("a multi-record observation survives teardown only for the named assertion", async () => {
  const candidate: FamilyCase<"resources"> = {
    ...example(() => Promise.resolve({ outcome: "not-verified", missingInput: "fixture" })),
    run: async (_family, recorder) => {
      recorder?.recordFailure("RS-13", "Fixture", "A recorded mismatch");
      await Promise.resolve();
      throw new Error("Teardown");
    },
  };
  const rows = await runFamilyAssertions(candidate, target);
  assert.equal(rows[0]?.outcome, "not-verified");
  assert.equal(rows[1]?.outcome, "fail");
});

test("blank observations do not count, but a recorded reply with an empty body can", async () => {
  const fixture = {
    caseId: "RS-1/fixture-legacy-exchange",
    requirementId: "RS-1" as const,
    assertion: "A decoded observed exchange",
  };
  const response = { status: 204, headers: {}, body: "" };
  const request = { method: "GET", url: "https://fixture.invalid/records", headers: {} };
  const makeRun = (url: string) => ({
    ...fixture,
    run: () => Promise.resolve(pass([{ request: { ...request, url }, response }])),
  });
  const context = makeContext({} as never, []);
  assert.equal((await runCase(makeRun("  "), context)).outcome, "not-verified");
  assert.equal((await runCase(makeRun(request.url), context)).outcome, "pass");
});
