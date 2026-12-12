// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { HeldDataFault } from "../src/harness/families/held-data.ts";
import { createPassThroughStandIn } from "../src/harness/standins/pass-through-client.ts";
import { HELD_DATA_RETAINED_CASES } from "../src/tests/held-data-family-held.ts";
import { runLegacyFamilyCase } from "./legacy-outcome-kit.ts";

/** Each case a client with no record payload is judged on, with the cell whose defect the stand-in switches on. */
const JUDGED: readonly (readonly [string, HeldDataFault])[] = [
  ["CL-9/before-use-after-token-expiry", "CL-9c"],
  ["CL-9/before-use-after-family-loss", "CL-9c"],
  ["CL-9/before-use-after-grant-revoked", "CL-9c"],
  ["CL-9/classification-after-token-expiry", "CL-9b"],
  ["CL-9/classification-after-family-loss", "CL-9b"],
  ["CL-9/classification-after-grant-revoked", "CL-9a"],
  ["CL-21/C1a-failed-query-does-not-stop-permitted-use", "CL-21d"],
  ["CL-20/first-use-requires-a-positive-assessment", "CL-20a"],
  ["CL-21/assessment-is-associated-with-its-original-request", "7.17-3"],
  ["CL-22/C4-received-report-gives-first-receipt", "C4-3"],
  ["CL-22/C4-client-reports-receipt-and-deletion-completion", "7-1648-0"],
  ["CL-25/P4-client-deletion-starts-while-as-unreachable", "P4-1"],
  ["CL-23/invalid-retention-duration-is-already-due", "CL-6a"],
  ["CL-23/C9-retained-report-carries-event-end", "C9-3"],
];

async function run(caseId: string, fault?: HeldDataFault) {
  const entry = HELD_DATA_RETAINED_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(entry, caseId);
  const family = createPassThroughStandIn();
  family.fault(fault);
  return await runLegacyFamilyCase(entry, { families: { heldData: family } });
}

for (const [caseId, fault] of JUDGED) {
  test(`pass-through ${caseId}: the stand-in passes clean and fails with ${fault} on`, async () => {
    const clean = await run(caseId);
    assert.equal(clean.outcome, "pass", JSON.stringify(clean).slice(0, 600));
    assert.ok(JSON.stringify(clean).includes("Captured peer exchange"), "cites the peer's exchanges");
    const faulty = await run(caseId, fault);
    assert.equal(faulty.outcome, "fail", JSON.stringify(faulty).slice(0, 600));
  });
}

test("pass-through P3: the narrower grant case names the input only the client's deployment can supply", async () => {
  const result = await run("CL-22/P3-narrower-grant-does-not-relabel-an-old-acquisition");
  assert.equal(result.outcome, "not-verified");
  assert.ok(JSON.stringify(result).includes("re-approval"));
});
