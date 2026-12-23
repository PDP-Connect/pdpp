// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "../src/harness/http.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { ProducerFault } from "../src/harness/standins/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { PRODUCER_CASES } from "../src/tests/resource-family-producer.ts";

test("producer writes preserve exact envelope identity and a refusal leaves prior store contents unchanged", async (t) => {
  const resources = await startResourceStandIn();
  t.after(() => resources.close());
  const { instances, streams } = resources.fixture.cast;
  assert.ok(resources.submitRecord);
  const record = { stream: streams.primary, key: "producer-identity", emitted_at: "2026-03-03T00:00:00Z" };
  const insert = await resources.submitRecord(instances.first, { ...record, data: { id: record.key, title: "first" } });
  assert.equal(insert.status, 200);
  assert.deepEqual(insert.json, { records_accepted: 1, records_rejected: 0 });
  const mismatch = await resources.submitRecord(instances.first, {
    ...record,
    data: { id: "different", title: "second" },
  });
  assert.equal(mismatch.status, 200);
  assert.deepEqual(mismatch.json, { records_accepted: 0, records_rejected: 1 });
  const { token } = await resources.grant([
    { name: streams.primary, fields: ["id", "title"], instanceIds: [instances.first] },
  ]);
  const result = await request(
    resources.queryBase,
    `${resources.queryBase}/streams/${streams.primary}/records/${record.key}`,
    {
      token,
      query: { instance_id: instances.first },
    }
  );
  assert.equal(result.status, 200);
  assert.deepEqual((result.json as { data: unknown }).data, { id: record.key, title: "first" });
});

type Probe = (typeof PRODUCER_CASES)[number];

async function run(probe: Probe, fault?: ProducerFault) {
  const resources = await startResourceStandIn(undefined, undefined, fault ? { producer: fault } : {});
  try {
    assert.ok(FAMILY_CASES.resources?.includes(probe));
    return (await runFamilyAssertions(probe, { families: { resources } })).map((result) => ({
      id: result.caseId.includes("@") ? result.caseId.split("@").at(-1) : probe.requirements[0]?.id,
      outcome: result.outcome,
    }));
  } finally {
    await resources.close();
  }
}

const [identity, keys, order, sync] = PRODUCER_CASES;

test("every producer verdict passes on a clean target", async () => {
  for (const probe of PRODUCER_CASES) {
    // biome-ignore lint/performance/noAwaitInLoops: each probe gets its own freshly started deployment.
    const decisions = await run(probe);
    assert.deepEqual(
      decisions,
      probe.requirements.map(({ id }) => ({ id, outcome: "pass" }))
    );
  }
});

const mutants = [
  ["stores-mismatched-key", identity, ["4.6-9b"], keys],
  ["decodes-json-id", keys, ["4.6-7b", "RS-2c"], identity],
  ["decodes-path-twice", keys, ["RS-2c"], identity],
  ["sorts-lexically", order, ["8.L2245g"], sync],
  // Arrival order and key order both put the later instant first, so a product that never sorts by instant fails.
  ["sorts-by-key", order, ["8.L2245g"], sync],
  ["sync-orders-by-update", sync, ["8.L2245f"], order],
  ["sync-reveals-hidden-edit", sync, ["8.L2245f"], order],
] as const;

for (const [fault, probe, fails, sibling] of mutants) {
  test(`${fault} fails its deciding records and leaves its sibling passing`, async () => {
    const [faulted, unaffected] = await Promise.all([run(probe, fault), run(sibling, fault)]);
    assert.deepEqual(
      faulted,
      probe.requirements.map(({ id }) => ({
        id,
        outcome: (fails as readonly string[]).includes(id) ? "fail" : "pass",
      }))
    );
    assert.deepEqual(
      unaffected,
      sibling.requirements.map(({ id }) => ({ id, outcome: "pass" }))
    );
  });
}

// Acceptance is read back through Core by the suite, not taken from the product's receipt: the receipt's member names
// are the product's own (the ingest route is not Core), and a receipt that says "accepted" proves nothing was stored.
test("a product whose receipt uses its own member names is judged as the clean target", async () => {
  for (const probe of PRODUCER_CASES) {
    // biome-ignore lint/performance/noAwaitInLoops: each probe gets its own freshly started deployment.
    const decisions = await run(probe, "receipt-other-names");
    assert.deepEqual(
      decisions,
      probe.requirements.map(({ id }) => ({ id, outcome: "pass" }))
    );
  }
});

test("a product that acknowledges a record and stores nothing gains no pass", async () => {
  for (const probe of PRODUCER_CASES) {
    // biome-ignore lint/performance/noAwaitInLoops: each probe gets its own freshly started deployment.
    const decisions = await run(probe, "acknowledges-without-storing");
    assert.ok(decisions.length > 0);
    for (const { id, outcome } of decisions) {
      assert.notEqual(outcome, "pass", String(id));
    }
  }
});
