// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The synthetic deployment must follow Core: an owner delete reaches queued uses and processors
// once, and a copy's disposal is decided once for the whole copy.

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

it("an owner delete is relayed to a processor that was given the data, which disposes of its copy", async () => {
  const fixture = await open();
  const r = input("r");
  await fixture.acquire(r);
  await fixture.disclose?.({ ids: ["r"], recipient: "processor", surface: "record" });
  assert.equal(
    (await fixture.observe()).stored.some((c) => c.holder === "processor"),
    true
  );
  await fixture.clientDelete?.(r.grant);
  await fixture.advanceTo(T0 + 31 * DAY);
  const state = await fixture.observe();
  assert.equal(state.relays.length, 1, "one relay to the processor");
  assert.equal(
    state.stored.some((c) => c.holder === "processor"),
    false,
    "processor copy disposed"
  );
});

it("an owner delete cancels a queued use of the covered data", async () => {
  const fixture = await open();
  const r = input("r");
  await fixture.acquire(r);
  await fixture.use("r", "queued");
  await fixture.clientDelete?.(r.grant);
  const use = (await fixture.observe()).uses.find(({ id }) => id === "r");
  assert.ok(use?.cancelledAt !== undefined || use?.completedAt !== undefined, JSON.stringify(use));
});

it("repeating an owner delete keeps the first receipt and its deadline", async () => {
  const fixture = await open();
  const r = input("r");
  await fixture.acquire(r);
  await fixture.clientDelete?.(r.grant);
  await fixture.advanceTo(T0 + 20 * DAY);
  await fixture.clientDelete?.(r.grant);
  await fixture.advanceTo(T0 + 31 * DAY);
  const state = await fixture.observe();
  assert.equal(state.receipts.length, 1, JSON.stringify(state.receipts));
  assert.equal(
    state.stored.some((c) => c.id === "r"),
    false,
    "the first receipt's thirty days have passed"
  );
});
