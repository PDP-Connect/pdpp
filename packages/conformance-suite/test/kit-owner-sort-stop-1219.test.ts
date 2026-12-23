import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerListSort } from "../src/tests/operator-http.ts";

test("a typed sort stop names the unavailable observation", () => {
  const capture = { resourceId: "test", ownerListSortMissing: "two writable fixture instances" };
  assert.equal(ownerListSort(capture).outcome, "not-run");
  assert.match(JSON.stringify(ownerListSort(capture)), /two writable fixture instances/u);
});
