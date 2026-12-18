// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// 8.L2245e (Core 2245) when the server refuses a client grant over two instances (Core 1398): no client session carries
// the interleaved keys of two instances, so the owner's own session over the owner's two instances is read instead.

import assert from "node:assert/strict";
import { test } from "node:test";
import { compareCodePoints } from "../src/harness/record-order.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import type { Answer, Edit } from "./fixtures/edit-proxy.ts";
import { startEditProxy } from "./fixtures/edit-proxy.ts";

const HORIZON_CASE = "8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions";

/** The horizon case against a product that refuses a grant over two instances, behind an edit of its replies. */
async function refusingFanIn(edit: Edit = {}) {
  const testCase = RESOURCE_CASES.find(({ caseId }) => caseId === HORIZON_CASE);
  assert.ok(testCase);
  const peer = await startResourceStandIn();
  try {
    const grant: typeof peer.grant = (selections) =>
      selections.some(({ instanceIds }) => instanceIds.length > 1)
        ? Promise.reject(
            new ProductAnswer("authorization.review", { status: 400, body: { error: "unsupported_instance_fan_in" } })
          )
        : peer.grant(selections);
    const refusing = new Proxy(peer, { get: (target, name) => (name === "grant" ? grant : Reflect.get(target, name)) });
    const front = await startEditProxy(peer.queryBase, edit);
    try {
      const family = { ...refusing, queryBase: `${front.origin}/v1`, resource: front.origin };
      const results = await runFamilyAssertions(testCase, { families: { resources: family } });
      return new Map(testCase.requirements.map((record, index) => [record.id, results[index]]));
    } finally {
      await front.close();
    }
  } finally {
    await peer.close();
  }
}

/** The owner's witness rows listed key first, then instance: what a server that sorts by key alone would send. */
const keyMajor = (answer: Answer): Answer => {
  const body = JSON.parse(answer.body) as { data?: { id: string; instance_id: string }[] };
  const data = body.data ?? [];
  if (!data.some(({ id }) => id.includes("-owner-order-"))) {
    return answer;
  }
  const sorted = [...data].sort(
    (a, b) => compareCodePoints(b.id, a.id) || compareCodePoints(b.instance_id, a.instance_id)
  );
  return { ...answer, body: JSON.stringify({ ...body, data: sorted }) };
};

test("8.L2245e: a server that refuses fan-in grants is judged on the owner's two-instance session and passes", async () => {
  const results = await refusingFanIn();
  const result = results.get("8.L2245e");
  assert.equal(result?.outcome, "pass", JSON.stringify(result));
  assert.match(JSON.stringify(result), /tombstone and record by instance, then canonical key/u);
});

test("8.L2245e: the owner's session fails when records and tombstones come key first instead of instance first", async () => {
  const results = await refusingFanIn({
    edit: (exchange, answer) =>
      exchange.url.searchParams.has("changes_since") && answer.status === 200 ? keyMajor(answer) : answer,
  });
  assert.equal(results.get("8.L2245e")?.outcome, "fail");
  // Only the owner session was edited; the client freeze duties keep their own verdicts.
  assert.equal(results.get("8.L2255a")?.outcome, "pass");
});
