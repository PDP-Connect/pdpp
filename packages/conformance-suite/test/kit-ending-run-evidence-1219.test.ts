import assert from "node:assert/strict";
import { test } from "node:test";
import { endingInventoryRunProblem } from "../src/harness/kit/ending-evidence.ts";

test("only a passing named inventory test for the exact product can serve the inventory", () => {
  const evidence = { test: "conformance/test/owner-endings.test.ts", name: "enumerates the complete inventory" };
  const product = "a".repeat(40);
  const pass = { ...evidence, product, status: "pass" as const, outputSha256: "b".repeat(64) };
  assert.equal(endingInventoryRunProblem(evidence, product, pass), undefined);
  assert.match(endingInventoryRunProblem(evidence, product, undefined) ?? "", /no executed/u);
  assert.match(endingInventoryRunProblem(evidence, product, { ...pass, status: "fail" }) ?? "", /did not pass/u);
  assert.match(endingInventoryRunProblem(evidence, "c".repeat(40), pass) ?? "", /pinned product/u);
  assert.match(endingInventoryRunProblem(evidence, product, { ...pass, name: "different test" }) ?? "", /does not match/u);
});
