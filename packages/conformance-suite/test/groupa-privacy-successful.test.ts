import assert from "node:assert/strict";
import { test } from "node:test";
import { successfulOf } from "../src/harness/families/privacy-successful.ts";

const approved = { sourceId: "src", stream: "fixture_items", instanceId: "inst-1" };

test("the successful arm rests on a 200 token answer and two canaries", () => {
  assert.deepEqual(successfulOf({ status: 200, body: { access_token: "t" } }, approved, ["a", "b"]), {
    tokenResponse: { access_token: "t" },
    approved,
    unapproved: ["a", "b"],
  });
  assert.equal(successfulOf({ status: 400, body: {} }, approved, ["a", "b"]), undefined);
  assert.equal(successfulOf({ status: 200, body: {} }, { ...approved, instanceId: "" }, ["a", "b"]), undefined);
  assert.equal(successfulOf({ status: 200, body: {} }, approved, ["a"]), undefined);
});
