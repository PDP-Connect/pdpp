// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { readLifecycleReceiptFixture } from "./fixtures/conf11-lifecycle-file-fixture.ts";
import { inspectArchivedLifecycle } from "./fixtures/conf11-lifecycle-archive-observations.ts";

const expected = {
  release_sha256: "a".repeat(64),
  capture_alias: "fixture-restart",
  family_alias: "fixture-family",
  log_alias: "fixture-order-log",
  clock_alias: "fixture-bounded-clock",
  scope_sha256: "b".repeat(64),
};

const approved = () => readFile(new URL("./fixtures/conf11-lifecycle-ordered.json", import.meta.url), "utf8");
const rewrite = async (edit: (value: { clock: Record<string, unknown>; stages: Record<string, unknown>[] }) => void) => {
  const packet = JSON.parse(await approved()) as { clock: Record<string, unknown>; stages: Record<string, unknown>[] };
  edit(packet);
  return JSON.stringify(packet);
};
const stageWith = (row: Record<string, unknown>, state: "explicitly-unperformed" | "unsupported") => ({
  ...expected, stage: row.stage, state,
});

test("one file binds exact fake clock, durable currency and ack, reopened readback, and same-family terminal references", async () => {
  const v = readLifecycleReceiptFixture(await approved(), expected);
  assert.equal(v.status, "normalized-fixture");
  if (v.status !== "normalized-fixture") throw new Error("expected only fixture transport");
  assert.deepEqual(v.subject, expected);
  assert.deepEqual(v.clock, { domain: "bounded-fictional-ticks", start_tick: 0, end_tick: 40, uncertainty_ticks: 2 });
  assert.deepEqual(v.stages.map((step) => step.state === "recorded-fixture"
    ? [step.stage, step.sequence, step.tick, step.after_receipt] : null),
  [
    ["currency-commit", 4, 5, null], ["outward-ack", 7, 8, "fixture-currency-commit"],
    ["reopened-result", 8, 10, "fixture-outward-ack"], ["disposition-conveyed", 10, 12, null],
    ["family-revocation", 10, 13, "fixture-disposition-conveyed"],
  ]);
  assert.deepEqual(v.joins, { ack: "bound", reopen: "bound", revocation: "bound" });
  assert.deepEqual(v.stages.map((step) => step.state === "recorded-fixture" ? step.value_sha256 : null),
    ["e", "e", "e", "f", "f"].map((letter) => letter.repeat(64)));
  assert.deepEqual(v.stages.map((step) => step.state === "recorded-fixture" ? step.transaction_sha256 : null),
    ["c", "d", "e", "f", "f"].map((letter) => letter.repeat(64)));
  assert.equal(Object.hasOwn(v, "outcome"), false);
  assert.equal(Object.hasOwn(v, "operatorStatement"), false);
});

test("explicitly unperformed, absent, unsupported, and stale observations are distinct", async () => {
  const file = await rewrite((v) => {
    v.stages[0] = stageWith(v.stages[0]!, "explicitly-unperformed");
    v.stages[2] = stageWith(v.stages[2]!, "unsupported");
    v.stages.splice(3, 1);
  });
  const result = readLifecycleReceiptFixture(file, expected);
  assert.equal(result.status, "normalized-fixture");
  if (result.status !== "normalized-fixture") throw new Error("expected fixture transport");
  assert.deepEqual(result.stages.map((row) => row.state),
    ["explicitly-unperformed", "recorded-fixture", "unsupported", "absent", "recorded-fixture"]);
  assert.deepEqual(result.joins, { ack: "upstream-missing", reopen: "downstream-missing", revocation: "upstream-missing" });
  const stale = await rewrite((v) => { v.stages[0]!.release_sha256 = "c".repeat(64); });
  assert.deepEqual(readLifecycleReceiptFixture(stale, expected), { status: "stale", code: "stage-binding-stale" });
});

test("an unbound clock, out-of-window stamp, or wrong family/reference never becomes a bound fixture", async () => {
  const tests: Array<[(p: { clock: Record<string, unknown>; stages: Record<string, unknown>[] }) => void, unknown]> = [
    [(p) => { p.clock.domain = "unidentified"; }, { status: "missing", code: "clock-unbounded" }],
    [(p) => { p.clock.end_tick = 99000; }, { status: "missing", code: "clock-unbounded" }],
    [(p) => { p.stages[1]!.tick = 41; }, { status: "missing", code: "invalid-stage-file" }],
    [(p) => { p.stages[4]!.family_alias = "fixture-other-family"; }, { status: "stale", code: "stage-binding-stale" }],
    [(p) => { p.clock.clock_alias = "fixture-other-clock"; }, { status: "stale", code: "clock-binding-stale" }],
    [(p) => { p.stages[1]!.after_receipt = "fixture-foreign-currency"; }, { status: "missing", code: "receipt-lineage-unbound" }],
    [(p) => { p.stages[4]!.after_receipt = "fixture-foreign-disposition"; }, { status: "missing", code: "receipt-lineage-unbound" }],
  ];
  for (const [edit, want] of tests) assert.deepEqual(readLifecycleReceiptFixture(await rewrite(edit), expected), want);
});

test("transport preserves contrary ordinal evidence rather than deciding chronology or operator durability", async () => {
  const file = await rewrite((v) => {
    v.stages[1]!.sequence = 1;
    v.stages[2]!.value_sha256 = "c".repeat(64);
    v.stages[4]!.sequence = 11;
  });
  const v = readLifecycleReceiptFixture(file, expected);
  assert.equal(v.status, "normalized-fixture");
  if (v.status !== "normalized-fixture") throw new Error("expected normalized fixture only");
  assert.deepEqual(v.stages.map((row) => row.state === "recorded-fixture" ? row.sequence : null), [4, 1, 8, 10, 11]);
  const reopened = v.stages[2];
  assert.equal(reopened?.state === "recorded-fixture" && reopened.value_sha256, "c".repeat(64));
  assert.equal(Object.hasOwn(v, "outcome"), false);
  assert.equal(Object.hasOwn(v, "durability"), false);
});

const fixtureClock = {
  declared: { release: expected.release_sha256, clock: expected.clock_alias, capture: expected.capture_alias, kind: "movable" },
  earlier: { release: expected.release_sha256, clock: expected.clock_alias, capture: expected.capture_alias,
    observer: "fixture-time-sampler", sequence: 2, instant: 30 },
  later: { release: expected.release_sha256, clock: expected.clock_alias, capture: expected.capture_alias,
    observer: "fixture-time-sampler", sequence: 3, instant: 24 },
} as const;

// Deliberately invented independent witness inputs, not claims emitted by the file normalizer.
const fixtureWitness = {
  subject: expected,
  clock: fixtureClock,
  currency: { receipt: "fixture-currency-commit", value: "e".repeat(64),
    previous: "b".repeat(64), previousRank: 1, retainedRank: 2, committed: true },
  disposition: { receipt: "fixture-disposition-conveyed", value: "f".repeat(64), choice: "retain", committed: true },
  revocation: { receipt: "fixture-family-revocation", value: "f".repeat(64), committed: true },
} as const;

test("archived receipt joins feed the landed fictional clock, terminal order, and reopened-result observers", async () => {
  const observations = inspectArchivedLifecycle(await approved(), expected, fixtureWitness);
  assert.deepEqual(observations, {
    status: "fixture-only",
    clock: "fixture-observed",
    currencyBeforeAck: "fixture-observed",
    reopenedResult: "fixture-observed",
    dispositionBeforeRevocation: "fixture-observed",
  });
  assert.equal(Object.hasOwn(observations, "operatorStatement"), false);
});

test("an archive cannot make pending commits, wrong-scope clocks, or incoherent chronology observed", async () => {
  const clock = { ...fixtureClock, later: { ...fixtureClock.later, capture: "fixture-stale-capture" } };
  assert.deepEqual(inspectArchivedLifecycle(await approved(), expected, { ...fixtureWitness, clock }),
    { status: "missing", code: "clock-provenance-unbound" });
  const pending = inspectArchivedLifecycle(await approved(), expected, {
    ...fixtureWitness, currency: { ...fixtureWitness.currency, committed: false },
  });
  assert.equal(pending.status === "fixture-only" && pending.currencyBeforeAck, "missing");

  const reorderedFile = await rewrite((v) => {
    v.stages[0]!.sequence = 9;
    v.stages[2]!.value_sha256 = "c".repeat(64);
    v.stages[4]!.sequence = 11; // Same transaction, different common-log ordinal.
  });
  const reordered = inspectArchivedLifecycle(reorderedFile, expected, fixtureWitness);
  assert.equal(reordered.status, "fixture-only");
  if (reordered.status !== "fixture-only") throw new Error("expected fixture observations only");
  assert.equal(reordered.currencyBeforeAck, "fixture-contradiction");
  assert.equal(reordered.reopenedResult, "fixture-contradiction");
  assert.equal(reordered.dispositionBeforeRevocation, "missing");

  const unrelated = await rewrite((v) => { v.stages[4]!.family_alias = "fixture-unrelated"; });
  assert.deepEqual(inspectArchivedLifecycle(unrelated, expected, fixtureWitness),
    { status: "stale", code: "stage-binding-stale" });
});
