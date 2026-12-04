// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The synthetic client's durable records must follow Core: any whole-day retention duration, and
// an instruction's record that reports only the data that instruction covers.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { HeldDataFixture, HeldDataInput } from "../src/harness/held-data-deployment.ts";
import { withClientRecords } from "../src/harness/standins/held-data-client-records.ts";
import { createHeldDataDeployment } from "../src/harness/standins/held-data-deployment.ts";

const T0 = Date.UTC(2026, 0, 1);
const DAY = 86_400_000;

const input = (id: string, extra: Partial<HeldDataInput> = {}): HeldDataInput => ({
  grant: `grant-${id}`,
  id,
  marker: `marker-${id}`,
  ...extra,
});

async function open(): Promise<HeldDataFixture> {
  const fixture = await withClientRecords(createHeldDataDeployment(), new Set()).open({
    now: T0,
    purposeDescription: "synthetic",
  });
  assert.ok(fixture);
  return fixture;
}

const holds = async (fixture: HeldDataFixture, id: string) =>
  (await fixture.observe()).stored.some((copy) => copy.id === id);

for (const [duration, days] of [
  ["P1D", 1],
  ["P7D", 7],
  ["P14D", 14],
] as const) {
  it(`a client honours the whole-day retention ${duration} it was granted`, async () => {
    const fixture = await open();
    assert.ok(fixture.acquireWithRetentionDuration);
    await fixture.acquireWithRetentionDuration(input("r"), duration);
    assert.equal(await holds(fixture, "r"), true, "held on delivery");
    await fixture.advanceTo(T0 + (days - 0.5) * DAY);
    assert.equal(await holds(fixture, "r"), true, "held inside the retention");
    await fixture.advanceTo(T0 + (days + 0.5) * DAY);
    assert.equal(await holds(fixture, "r"), false, "disposed after the retention");
  });
}

for (const duration of ["P1M", "P0D", "1D", "P1DT1H", 7]) {
  it(`a client keeps nothing for the invalid retention ${JSON.stringify(duration)}`, async () => {
    const fixture = await open();
    assert.ok(fixture.acquireWithRetentionDuration);
    await fixture.acquireWithRetentionDuration(input("r"), duration);
    assert.equal(await holds(fixture, "r"), false);
  });
}

it("an instruction's record reports only its own covered data's cessation and disposal", async () => {
  const fixture = await open();
  assert.ok(fixture.instructionRecords);
  const a = input("a");
  const b = input("b");
  await fixture.acquire(a);
  await fixture.acquire(b);
  const deliver = async (grant: string, instructionId: string, at: number) => {
    await fixture.advanceTo(at);
    await fixture.setLifecycle({ grant, instructionId, effectiveAt: at, stopUseBy: at + 2 * DAY });
    await fixture.forceQuery(grant);
  };
  await deliver(a.grant, "instr-a", T0);
  await deliver(b.grant, "instr-b", T0 + 10 * DAY);
  await fixture.advanceTo(T0 + 30 * DAY);
  await fixture.advanceTo(T0 + 45 * DAY);
  const state = await fixture.observe();
  const disposedA = state.disposals.find(({ id }) => id === "a");
  assert.ok(disposedA);
  assert.ok(disposedA.at < (state.disposals.find(({ id }) => id === "b")?.at ?? 0), "the unrelated B must dispose later than A for this to discriminate");
  const record = await fixture.instructionRecords.read("instr-a");
  assert.equal(record?.completedAt, disposedA.at);
});
