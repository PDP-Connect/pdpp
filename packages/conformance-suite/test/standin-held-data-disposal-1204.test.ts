// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The synthetic deployment decides disposal once per copy: a legal hold on any input blocks it,
// and a copy with several expired inputs is disposed once.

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

it("a legal hold on one input of a derivative blocks its disposal even when another input expired", async () => {
  const fixture = await open();
  const held = input("held", { legalRetention: { basis: "tax", end: "event: filing" } });
  const expired = input("expired", { retention: { days: 1, onExpiry: "delete" } });
  await fixture.acquire(held);
  await fixture.acquire(expired);
  await fixture.derive("both", ["held", "expired"]);
  await fixture.advanceTo(T0 + 5 * DAY);
  assert.equal(await holds(fixture, "both"), true);
});

it("a derivative of two expired inputs is disposed once", async () => {
  const fixture = await open();
  await fixture.acquire(input("x", { retention: { days: 1, onExpiry: "delete" } }));
  await fixture.acquire(input("y", { retention: { days: 1, onExpiry: "delete" } }));
  await fixture.derive("d", ["x", "y"]);
  await fixture.advanceTo(T0 + 5 * DAY);
  const rows = (await fixture.observe()).disposals.filter(({ id }) => id === "d");
  assert.equal(rows.length, 1, JSON.stringify(rows));
});
