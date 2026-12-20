import { strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { confirmedConnectionExpansionId } from "../src/harness/seed/connection-expansion-witness.ts";

test("only a confirmed row in the declared related stream and second connection serves as the witness", () => {
  const args = { expansion: { otherInstance: "fixture-child" }, targetStream: "children", multiInstance: true };
  strictEqual(confirmedConnectionExpansionId({ ...args, present: new Set(["second/children/fixture-child"]) }), "fixture-child");
  for (const present of [[], ["first/children/fixture-child"], ["second/other/fixture-child"], ["second/children/another-child"]]) {
    strictEqual(confirmedConnectionExpansionId({ ...args, present: new Set(present) }), undefined);
  }
  strictEqual(confirmedConnectionExpansionId({ ...args, multiInstance: false, present: new Set(["second/children/fixture-child"]) }), undefined);
});
