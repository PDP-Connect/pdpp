// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { collectionHistory } from "../src/harness/standins/collection-history.ts";
import { FRESHNESS_GRANULARITY_SECONDS, freshnessFront, type FreshnessInputs } from "../src/harness/standins/resources-freshness.ts";

const step = FRESHNESS_GRANULARITY_SECONDS * 1000;
const seed = Date.parse("2026-01-01T00:00:00Z");
const inputs: FreshnessInputs = {
  absentInstance: "absent",
  active: undefined,
  owner: false,
  exchange: { method: "GET", path: "/v1/streams/items", headers: {}, query: new URLSearchParams() },
  streams: [{ name: "items", fields: ["id"], instanceIds: ["one"], requiredFields: ["id"] }],
  selection: [{ name: "items", fields: ["id"], instanceIds: ["one"] }],
};

test("8.10-6 always reports the synthetic request interval instead of the closed collection", async () => {
  const history = collectionHistory();
  await history.timeline.runCollection({ stream: "items", instanceId: "one", outcome: "committed", coverage: { kind: "all" } });
  const front = freshnessFront(seed, history);
  const reply = { status: 200, headers: { "content-type": "application/json" }, body: Buffer.from("{}") };
  const value = (active: FreshnessInputs["active"]) => {
    const body = front.attach({ ...inputs, active }, reply).body;
    assert.ok(body);
    return JSON.parse(body.toString("utf8")).freshness[0].last_success_at as string | null;
  };
  for (const at of [seed + 2 * step - 1000, seed + 2 * step, seed + 2 * step + 1000]) {
    await history.timeline.advanceTo(at);
    const clean = value(undefined);
    const faulty = value("8.10-6");
    assert.ok(clean && faulty);
    assert.equal(Date.parse(clean), seed);
    assert.equal(Date.parse(faulty), Math.floor(at / step) * step);
    assert.ok(Date.parse(faulty) - Date.parse(clean) >= step);
  }
});
