// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { it } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { LIFECYCLE_ORDERING_CASES } from "../src/tests/lifecycle-ordering.ts";
import { targetWith } from "./fixtures/lifecycle-decided.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const ALL = [...LIFECYCLE_DURABILITY_CASES, ...LIFECYCLE_ORDERING_CASES];
const find = (suffix: string) => {
  const found = ALL.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found, suffix);
  return found;
};

const SUFFIXES = [
  "P1-owner-withdrawal-requires-each-disposition",
  "P1-withdrawal-records-each-owner-disposition",
  "D5-deletion-date-only-after-authenticated-receipt",
  "acknowledged-instruction-survives-disposable-service-reopen",
  "P1-keep-then-owner-erasure",
  "P9-decommission-distinguishes-four-disposition-stages",
] as const;

it("the six lifecycle cases judge the times the product recorded, on its real clock, and pass", async () => {
  for (const suffix of SUFFIXES) {
    // biome-ignore lint/performance/noAwaitInLoops: each case waits in real time on its own deployment.
    const result = await runCase(
      find(suffix),
      makeContext(
        targetWith(() => ({})),
        []
      )
    );
    assert.equal(legacyOutcomeName(result.outcome), "pass", `${suffix}: ${JSON.stringify(result.reason ?? "")}`);
  }
});

for (const suffix of [
  "P1-owner-withdrawal-requires-each-disposition",
  "P1-withdrawal-records-each-owner-disposition",
]) {
  it(`${suffix} is not run, naming the lifetime, when the single-use window lasts an hour`, async () => {
    const target = targetWith((fixture) => {
      const { issue } = fixture;
      return {
        async issue(options) {
          const issued = await issue(options);
          return issued && options.accessMode === "single_use"
            ? { ...issued, tokenExpiresAt: Date.now() + 3_600_000 }
            : issued;
        },
      };
    });
    const result = await runCase(find(suffix), makeContext(target, []));
    assert.equal(result.outcome, "not-run");
    assert.equal(result.reason?.code, "input:lifetimes.accessTokenSeconds");
  });
}
