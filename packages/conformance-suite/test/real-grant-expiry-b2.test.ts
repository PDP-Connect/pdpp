// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Cases that wait for a grant to end in real time (no moved clock). The stand-in runs on the machine's clock here.
// Added wall time: one real wait of about 5 s (3 s lifetime plus the 2 s margin), the three runs below in parallel.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import { openStandInOwnerLifecycle } from "../src/harness/standins/owner-lifecycle-adapter.ts";
import type { OwnerLifecycleFault } from "../src/harness/standins/owner-lifecycle-faults.ts";
import { OWNER_PROCESSING_CASES } from "../src/tests/owner-processing-lifecycle.ts";
import { answeredGrantEnding, requestedGrantEnding } from "../src/tests/real-grant-expiry.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";
import "./real-time-case.ts";

async function p61(fault?: OwnerLifecycleFault) {
  const peer = await startClientFixture();
  try {
    const standIn = peer.tokenLifecycle;
    const probe = OWNER_PROCESSING_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "P6-1"));
    assert.ok(probe);
    standIn.ownerLifecycleFault(fault);
    const results = await runLegacyFamilyAssertions(probe, {
      families: {
        tokens: {
          ...standIn,
          openOwnerLifecycle: () => openStandInOwnerLifecycle(startClientFixture, fault, { realClock: true }),
        },
      },
    });
    return results.filter(({ caseId }) => caseId === "P6-1" || caseId.endsWith("@P6-1") || caseId.startsWith("P6-1/"));
  } finally {
    await peer.close();
  }
}

test("P6-1 judges reads after the real ending of a short grant, and a processing credential that outlasts it fails", async () => {
  const [clean, processing, outlasts] = await Promise.all([
    p61(),
    p61("processing-clean"),
    p61("processing-outlasts-expiry"),
  ]);
  for (const result of [...clean, ...processing]) {
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  }
  assert.ok(clean.length > 0 && outlasts.length > 0);
  for (const result of outlasts) {
    assert.equal(result.outcome, "fail", JSON.stringify(result));
  }
});

test("a grant that ends later than a test can wait leaves the case Not run, and a near ending is accepted", () => {
  assert.throws(() => answeredGrantEnding(new Date(Date.now() + 24 * 3_600_000).toISOString()));
  assert.throws(() => answeredGrantEnding(undefined));
  assert.throws(() => answeredGrantEnding(Date.now() - 1000));
  assert.ok(answeredGrantEnding(requestedGrantEnding()) > Date.now());
});
