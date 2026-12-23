// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A resources target whose store lives across cases returns it to the seeded fixture before each case, and never
// while the case runs: a case that writes records and then asks for a grant reads its own writes.

import assert from "node:assert/strict";
import { test } from "node:test";

import type { FamilyCase } from "../src/harness/runner.ts";
import { makeContext, runCase, runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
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

test("what a case still owes the shared store is done when it ends, before a case of another family", async () => {
  const calls: string[] = [];
  let ended = false;
  const adapter = {
    families: {
      resources: { afterCase: () => (ended ? async () => { ended = false; calls.push("put back"); } : undefined) },
      authorization: {},
    },
  } as never;
  const pass = { outcome: "pass", evidence } as const;
  const ends: FamilyCase<"resources"> = { ...caseOf(["4.6-5b"], calls), run: async () => { ended = true; calls.push("ended"); return pass; } };
  const next = { ...caseOf(["4.6-5b"], calls), family: "authorization", run: async () => { calls.push(ended ? "broken store" : "seeded store"); return pass; } } as unknown as FamilyCase<"authorization">;
  assert.equal((await runFamilyCase(ends, adapter)).outcome, "pass");
  assert.equal((await runFamilyCase(next, adapter)).outcome, "pass");
  assert.equal((await runFamilyCase(caseOf(["4.6-5b"], calls), adapter)).outcome, "pass");
  assert.deepEqual(calls, ["ended", "put back", "seeded store", "run"]);
});

test("a store that could not be put back does not change the ended case's result", async () => {
  let ended = false;
  const afterCase = () => (ended ? () => Promise.reject(new Error("no restart")) : undefined);
  const ends = { ...caseOf(["4.6-5b"], []), run: async () => { ended = true; return { outcome: "pass", evidence } as const; } };
  assert.equal((await runFamilyCase(ends, { families: { resources: { afterCase } } } as never)).outcome, "pass");
});

test("a put-back that failed is tried again before the next case of any kind, which is not judged while it still fails", async () => {
  const calls: string[] = [];
  let owed = true;
  let works = false;
  const putBack = async () => {
    if (!works) throw new Error("no restart");
    owed = false;
    calls.push("put back");
  };
  const adapter = { families: { resources: { afterCase: () => (owed ? putBack : undefined) }, authorization: {} } } as never;
  const next = { ...caseOf(["4.6-5b"], calls), family: "authorization" } as unknown as FamilyCase<"authorization">;
  const legacy = {
    assertion: "synthetic",
    caseId: "AS-34/legacy",
    requirementId: "AS-34",
    run: () => {
      calls.push("legacy run");
      return Promise.resolve({ outcome: "pass", evidence });
    },
  } as never;
  const refused = await runFamilyCase(next, adapter);
  assert.equal(refused.outcome, "not-run", JSON.stringify(refused));
  assert.match(JSON.stringify(refused), /could not be put back/);
  assert.equal((await runCase(legacy, makeContext(adapter, []))).outcome, "not-run");
  assert.deepEqual(calls, []);
  works = true;
  assert.equal((await runCase(legacy, makeContext(adapter, []))).outcome, "pass");
  assert.equal((await runFamilyCase(next, adapter)).outcome, "pass");
  assert.deepEqual(calls, ["put back", "legacy run", "run"]);
});
