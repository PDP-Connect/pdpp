// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A resources target whose store lives across cases returns it to the seeded fixture before each case, and never
// while the case runs: a case that writes records and then asks for a grant reads its own writes.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";

const evidence = [{ source: "synthetic", observation: "held" }] as const;

function recordingAdapter() {
  const calls: string[] = [];
  const family = {
    beforeCase: () => {
      calls.push("beforeCase");
      return Promise.resolve();
    },
  };
  return { calls, adapter: { families: { resources: family } } as never };
}

const caseOf = (records: readonly [string, ...string[]], calls: string[]): FamilyCase<"resources"> => ({
  caseId: "synthetic/before-case",
  family: "resources",
  requirements: requirementRecords(records),
  run: () => {
    calls.push("run");
    const pass = { outcome: "pass", evidence } as const;
    return Promise.resolve(
      records.length === 1 ? pass : { byRecord: Object.fromEntries(records.map((record) => [record, pass])) }
    );
  },
});

test("the runner restores a single-record case's store before the case body runs", async () => {
  const { calls, adapter } = recordingAdapter();
  const result = await runFamilyCase(caseOf(["4.6-5b"], calls), adapter);
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  assert.deepEqual(calls, ["beforeCase", "run"]);
});

test("the runner restores a multi-record case's store once, before the case body runs", async () => {
  const { calls, adapter } = recordingAdapter();
  const results = await runFamilyAssertions(caseOf(["RS-20c", "RS-20a"], calls), adapter);
  assert.ok(
    results.every(({ outcome }) => outcome === "pass"),
    JSON.stringify(results)
  );
  assert.deepEqual(calls, ["beforeCase", "run"]);
});
