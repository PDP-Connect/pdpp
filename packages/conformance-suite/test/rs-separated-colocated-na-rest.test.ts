// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import type { ApplicabilityDeclarations } from "../src/requirements/applicability.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { runLegacyFamilyAssertions } from "./legacy-outcome-kit.ts";

const KINDS = "8.L1958a";
const LIFETIME = "S10-token-security-5";
const HELD = "D1a-7";
const IDS = [KINDS, LIFETIME, HELD];
const MANIFEST = {
  kind: "role-manifest",
  source: "synthetic AS/RS role inventory",
  observedState: "co-located",
  sha256: "7".repeat(64),
} as const;
const VERIFIED = { topology: { state: "co-located", evidence: [MANIFEST] } } as const;
const LOCAL_LOOKUP = /local-equivalent/u;

async function observe(family: ResourcesFamily, id: string, applicability?: ApplicabilityDeclarations) {
  const probe = FAMILY_CASES.resources?.find(({ requirements }) => requirements.some((record) => record.id === id));
  assert.ok(probe, id);
  const outcomes = await runLegacyFamilyAssertions(probe, {
    families: { resources: family },
    ...(applicability && { applicability }),
  });
  const result = outcomes.find(({ caseId }) => caseId === `${probe.caseId}@${id}` || caseId === probe.caseId);
  assert.ok(result, id);
  return result;
}

test("verified co-location excludes the remote held-answer variant but not the local-equivalent duties", async (t) => {
  const peer = await startResourceStandIn();
  t.after(peer.close);
  const { openSeparatedResources: _open, ...family } = peer;
  const local = { ...family, resourceTopology: "co-located" } as const;
  const result = await observe(local, HELD, VERIFIED);
  assert.equal(result.outcome, "not-applicable");
  assert.equal(result.condition.coreLine, 2686);
  assert.deepEqual(result.evidence, [
    {
      source: `role-manifest: ${MANIFEST.source}`,
      observation: `Observed co-located deployment (evidence SHA-256 ${MANIFEST.sha256}).`,
    },
  ]);

  for (const id of [KINDS, "RS-4", LIFETIME]) {
    // biome-ignore lint/performance/noAwaitInLoops: these cases share a fixture and run serially.
    const duty = await observe(local, id, VERIFIED);
    assert.equal(duty.outcome, "not-verified", id);
    assert.match(duty.missingInput, LOCAL_LOOKUP);
  }
});

test("a bare flag or wrong-state evidence cannot exempt the held-answer variant", async (t) => {
  const peer = await startResourceStandIn();
  t.after(peer.close);
  const { openSeparatedResources: _open, ...family } = peer;
  const flagOnly = { ...family, resourceTopology: "co-located" } as const;
  const wrongState = {
    topology: { state: "co-located", evidence: [{ ...MANIFEST, observedState: "separated" }] },
  } as const;
  for (const applicability of [undefined, wrongState]) {
    // biome-ignore lint/performance/noAwaitInLoops: these cases share a fixture and run serially.
    const duty = await observe(flagOnly, HELD, applicability);
    assert.equal(duty.outcome, "not-verified");
    assert.match(duty.missingInput, LOCAL_LOOKUP);
  }
});

test("a manifest does not suppress actual separated observations", async (t) => {
  const clean = await startResourceStandIn();
  t.after(clean.close);
  for (const id of IDS) {
    // biome-ignore lint/performance/noAwaitInLoops: these cases share a fixture and run serially.
    const result = await observe(clean, id, VERIFIED);
    assert.equal(result.outcome, "pass", id);
  }
});

test("known separated fixture failures remain failures with contradictory co-location evidence", async (t) => {
  for (const [id, separated] of [
    [KINDS, "derive-kind-locally"],
    [LIFETIME, "use-expired-answer"],
    [HELD, "accept-late-held-answer-for-record"],
  ] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: each fixture owns its observations until it closes.
    const peer = await startResourceStandIn(undefined, undefined, { separated });
    t.after(peer.close);
    const result = await observe({ ...peer, resourceTopology: "separated" }, id, VERIFIED);
    assert.equal(result.outcome, "fail", id);
    assert.ok(result.evidence.length > 0, id);
  }
});

test("all three records remain in the normal resource assessment plan", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const id of IDS) {
    assert.ok(
      plan.entries.some((entry) => entry.record.id === id && entry.kind === "cases" && entry.cases.length > 0),
      id
    );
  }
});
