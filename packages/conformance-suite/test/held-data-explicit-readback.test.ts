// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createHeldDataStandIn } from "../src/harness/standins/held-data-stand-in.ts";
import { judgeHeldDataReadback } from "../src/tests/held-data.ts";
import { HELD_DATA_FAMILY_CASES } from "../src/tests/held-data-family.ts";

const fixtureCase = HELD_DATA_FAMILY_CASES.find(
  ({ caseId }) => caseId === "CL-22/C4-first-receipt-survives-redelivery"
);
assert.ok(fixtureCase);
const read = async (fault?: "C4-1" | "C4-2") => {
  const family = createHeldDataStandIn();
  if (fault) {
    family.fault(fault);
  }
  return await runFamilyAssertions(fixtureCase, { families: { heldData: family } });
};

test("clean replay supplies distinct named observations for the two Core cells", async () => {
  const results = await read();
  assert.deepEqual(
    results.map((result) => result.outcome),
    ["pass", "pass"]
  );
  for (const result of results) {
    assert.ok(result.outcome === "pass" && result.evidence[0]?.source === "Controlled held-data fixture readback");
  }
});

test("retained covered data is a deadline violation, not proof of a moved deadline", async () => {
  const results = await read("C4-1");
  assert.deepEqual(
    results.map((result) => result.outcome),
    ["fail", "not-verified"]
  );
});

test("resetting first receipt fails the redelivery predicate", async () => {
  const results = await read("C4-2");
  assert.equal(results.find(({ caseId }) => caseId.endsWith("@C4-2"))?.outcome, "fail");
});

test("an incidental read cannot fill an unavailable predicate or expose the raw readback", () => {
  const sentinel = "synthetic secret never attached";
  const outcomes = judgeHeldDataReadback(
    { raw: sentinel, control: true },
    { judged: ({ control }) => control, undemonstrated: () => undefined },
    {
      judged: { pass: "Control observed.", fail: "Control contradicted.", missing: "Control unavailable." },
      undemonstrated: { pass: "Unknown.", fail: "Unknown.", missing: "Independent operation observation." },
    }
  );
  assert.equal(outcomes.judged?.outcome, "pass");
  assert.equal(outcomes.undemonstrated?.outcome, "not-verified");
  assert.ok(!JSON.stringify(outcomes).includes(sentinel));
});
