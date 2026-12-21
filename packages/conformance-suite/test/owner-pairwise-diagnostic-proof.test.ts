import assert from "node:assert/strict";
import { test } from "node:test";
import { judgePairwiseAfterCrash } from "../src/tests/owner-lifecycle-durability.ts";

test("pairwise restart verdicts compare values without publishing them", () => {
  const before = "synthetic-before-value";
  const after = "synthetic-after-value";
  const kept = judgePairwiseAfterCrash(before, before);
  const changed = judgePairwiseAfterCrash(before, after);
  assert.equal(kept.outcome, "pass");
  assert.equal(changed.outcome, "fail");
  assert.doesNotMatch(JSON.stringify([kept, changed]), /synthetic-(before|after)-value/);
});
