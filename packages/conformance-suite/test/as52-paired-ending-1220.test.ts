import assert from "node:assert/strict";
import { test } from "node:test";
import { endPairedReview } from "../src/harness/families/paired-review-ending.ts";

const serverDeny = (calls: string[]) => async () => {
  calls.push("server");
  return { arrival: new URLSearchParams("error=access_denied") };
};

test("flow A: an open review ends via the page decline and the callback carries state", async () => {
  const calls: string[] = [];
  const ended = await endPairedReview(
    async () => ({ arrival: new URLSearchParams("error=access_denied&state=flow-a&iss=https://as.example") }),
    serverDeny(calls)
  );
  assert.equal(ended?.via, "page");
  assert.equal(ended?.arrival.get("state"), "flow-a");
  assert.deepEqual(calls, []);
});

test("flow B: a refused review ends via the page return control with state", async () => {
  const calls: string[] = [];
  const ended = await endPairedReview(
    async () => ({ arrival: new URLSearchParams("error=access_denied&state=flow-b&iss=https://as.example") }),
    serverDeny(calls)
  );
  assert.equal(ended?.via, "page");
  assert.equal(ended?.arrival.get("state"), "flow-b");
  assert.deepEqual(calls, []);
});

test("the server deny route is used only when the page has no control", async () => {
  const calls: string[] = [];
  const ended = await endPairedReview(async () => ({ pageHasNoControl: true }), serverDeny(calls));
  assert.equal(ended?.via, "server");
  assert.deepEqual(calls, ["server"]);

  const noFallback: string[] = [];
  const stuck = await endPairedReview(async () => ({}), serverDeny(noFallback));
  assert.equal(stuck, undefined);
  assert.deepEqual(noFallback, []);
});
