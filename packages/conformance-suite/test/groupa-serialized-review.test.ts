import assert from "node:assert/strict";
import { test } from "node:test";
import { serialized } from "../src/harness/serialized.ts";

test("parallel reviews open and read one at a time, and a failure does not poison the chain", async () => {
  const chain: { current: Promise<unknown> } = { current: Promise.resolve() };
  const order: string[] = [];
  const work = (name: string, fail = false) => async () => {
    order.push(`start ${name}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
    order.push(`end ${name}`);
    if (fail) throw new Error(name);
    return name;
  };
  const results = await Promise.allSettled([
    serialized(chain, work("a")),
    serialized(chain, work("b", true)),
    serialized(chain, work("c")),
  ]);
  assert.deepEqual(order, ["start a", "end a", "start b", "end b", "start c", "end c"]);
  assert.deepEqual(results.map((r) => r.status), ["fulfilled", "rejected", "fulfilled"]);
});
