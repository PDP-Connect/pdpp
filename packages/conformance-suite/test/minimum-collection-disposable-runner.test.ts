// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { DisposableTarget, TargetAdapter } from "../src/harness/adapter.ts";
import type { MinimumCollectionCapture } from "../src/harness/collection-removal-receipts.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { CAPTURED_MINIMUM_COLLECTION_CASE as probe } from "../src/tests/collection-removal-evidence.ts";

type FamilyWithReset = AuthorizationFamily & { readonly beforeCase: () => Promise<void> };

const key = (value: string) => value.repeat(64);
const completeOutcome = "pass";
const absentOutcome = "not-run";
const binding = {
  build: "synthetic-collection-state-build",
  sourceDigest: key("a"),
  streamDigest: key("b"),
  ownerScopeDigest: key("c"),
  captureDigest: key("d"),
  anchorAlias: "separate-fixture-anchor",
  requestDigest: key("e"),
  minimumDigest: key("f"),
};

function fictionalRecording(): MinimumCollectionCapture {
  const at = (phase: "before" | "after", order: number, observer: string) => ({
    build: binding.build,
    sourceDigest: binding.sourceDigest,
    streamDigest: binding.streamDigest,
    ownerScopeDigest: binding.ownerScopeDigest,
    captureDigest: binding.captureDigest,
    alias: `synthetic-leg-${order}`,
    receiptDigest: key(String(order)),
    observerAlias: `separate-fixture-${observer}`,
    complete: true,
    phase,
    order,
  });
  return {
    provenance: "approved-minimum-collection-recording",
    binding,
    observations: [
      { ...at("before", 1, "list"), provenance: "owner-list-readback", liveCount: 0 },
      { ...at("before", 2, "state"), provenance: "independent-collection-declaration", state: "not-complete" },
      { ...at("before", 3, "review"), provenance: "observed-authorization-approval", outcome: "issued",
        requestDigest: binding.requestDigest, minimumDigest: binding.minimumDigest, grantedMinimumDigest: binding.minimumDigest },
      { ...at("after", 4, "list"), provenance: "owner-list-readback", liveCount: 0 },
      { ...at("after", 5, "state"), provenance: "independent-collection-declaration", state: "complete" },
      { ...at("after", 6, "review"), provenance: "observed-authorization-approval", outcome: "issued",
        requestDigest: binding.requestDigest, minimumDigest: binding.minimumDigest, grantedMinimumDigest: binding.minimumDigest },
    ],
  };
}

const noRequest = (): never => {
  throw new Error("The synthetic collection capture must not make a request");
};

function family(): AuthorizationFamily {
  return { ...createAuthorizationStandIn(), request: noRequest };
}

test("6.15-18 uses the matching disposable capture only after arrangement and beforeCase", async () => {
  for (const hasCapture of [true, false]) {
    const steps: string[] = [];
    // A good measured capture cannot stand in for an empty matched disposable family.
    const measured: FamilyWithReset = { ...family(), minimumCollectionCapture: fictionalRecording(), beforeCase: noRequest };
    const disposable: FamilyWithReset = {
      ...family(),
      beforeCase: async () => { steps.push("before disposable"); },
    };
    let arranged = disposable;
    const adapter: Pick<TargetAdapter, "baseUrl" | "families"> = {
      baseUrl: "https://fictional.invalid",
      get families() {
        steps.push("read disposable family");
        return { ["authorization"]: arranged };
      },
    };
    const disposableTarget: DisposableTarget = {
      matches: (caseId) => caseId === probe.caseId,
      open: async (caseId) => {
        assert.equal(caseId, probe.caseId);
        steps.push("open");
        return {
          // As in the disposable runner fixtures, only the family projection is used; no transport exists here.
          adapter: adapter as never,
          streams: [],
          arrange: async () => {
            steps.push("arrange");
            if (hasCapture) arranged = { ...disposable, minimumCollectionCapture: fictionalRecording() };
            return [];
          },
          close: async () => { steps.push("close"); },
        };
      },
    };
    const [result] = await runFamilyAssertions(probe, { families: { ["authorization"]: measured }, disposableTarget });
    assert.equal(result?.outcome, hasCapture ? completeOutcome : absentOutcome);
    assert.deepEqual(steps, ["open", "arrange", "read disposable family", "before disposable", "close"]);
  }
});

test("6.15-18 keeps measured evidence, including its absence, when there is no matching disposable target", async () => {
  const noMatch: DisposableTarget = { matches: () => false, open: noRequest };
  for (const disposableTarget of [undefined, noMatch]) {
    const base = family();
    for (const hasCapture of [true, false]) {
      const measured: AuthorizationFamily = hasCapture ? { ...base, minimumCollectionCapture: fictionalRecording() } : base;
      const [result] = await runFamilyAssertions(probe, {
        families: { ["authorization"]: measured },
        ...(disposableTarget && { disposableTarget }),
      });
      assert.equal(result?.outcome, hasCapture ? completeOutcome : absentOutcome);
    }
  }
});
