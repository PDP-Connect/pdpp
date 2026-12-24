// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-42c, 7-1746-2 and 7-1746-4 wait for short grants to end in real time (no moved clock). The stand-in runs on the
// machine's clock and honours the requested ending, as the product's expiry client does with its own short lifetime.
// Added wall time: one real wait of about 3 s (the shortened lifetime) plus the margin, runs in parallel.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { openStandInOwnerLifecycle } from "../src/harness/standins/owner-lifecycle-adapter.ts";
import type { OwnerLifecycleFault } from "../src/harness/standins/owner-lifecycle-faults.ts";
import { realExpiry } from "../src/tests/lifecycle-real-expiry.ts";
import { OWNER_INSTRUCTION_CASES } from "../src/tests/owner-lifecycle-instructions.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import "./real-time-case.ts";

realExpiry.lifetimeMs = 8000;
realExpiry.marginMs = 600;

async function advance(fault?: OwnerLifecycleFault, shortLifetimes = true, offered = true) {
  const peer = await startClientFixture();
  try {
    const scenario = OWNER_INSTRUCTION_CASES.find(({ caseId }) => caseId.startsWith("AS-42c/"));
    assert.ok(scenario);
    peer.tokenLifecycle.ownerLifecycleFault(fault);
    const results = await runLegacyFamilyAssertions(scenario, {
      ...(!offered && {
        applicability: { absentCapabilities: { "advance-erasure": { source: "The owner can delete now only." } } },
      }),
      families: {
        tokens: {
          ...peer.tokenLifecycle,
          openOwnerLifecycle: async () => {
            const fixture = await openStandInOwnerLifecycle(startClientFixture, fault, { realClock: true });
            // A deployment that cannot issue the expiry client's short grant answers nothing for it.
            return shortLifetimes ? fixture : { ...fixture, issue: async () => null };
          },
        },
      },
    });
    return Object.fromEntries(scenario.requirements.map(({ id }, index) => [id, results[index]]));
  } finally {
    await peer.close();
  }
}

test("advance erasure is judged at the real ending of short grants, and ending early fails", async () => {
  const [clean, early, none] = await Promise.all([advance(), advance("advance-ends-early"), advance(undefined, false)]);
  for (const [id, result] of Object.entries(clean)) {
    assert.equal(result?.outcome, "pass", `${id}: ${JSON.stringify(result)}`);
  }
  assert.equal(early["AS-42c"]?.outcome, "fail", JSON.stringify(early));
  assert.equal(early["7-1746-2"]?.outcome, "fail", JSON.stringify(early));
  for (const [id, result] of Object.entries(none)) {
    assert.equal(result?.outcome, "not-verified", `${id}: ${JSON.stringify(result)}`);
  }
});

test("where no deletion can be chosen in advance, only the client's own delete is judged", async () => {
  const results = await advance(undefined, true, false);
  assert.equal(results["AS-42c"]?.outcome, "not-applicable", JSON.stringify(results));
  assert.equal(results["7-1746-2"]?.outcome, "not-applicable", JSON.stringify(results));
  assert.equal(results["7-1746-4"]?.outcome, "pass", JSON.stringify(results));
});
