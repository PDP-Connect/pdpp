// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/noAwaitInLoops: Run each evidence mutation in isolation and close its fixture before the next one.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { exerciseProfileAssertion, PROCESSING_PROFILE_CASES } from "../src/tests/processing-profiles.ts";
import { PROCESSING_REFUSAL } from "../src/tests/processing-refusal.ts";
import { PROFILE_ASSERTIONS } from "../src/tests/processing-trials.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";
import { ORACLE_ONLY, simulatedProbe } from "./fixtures/processing-profile.ts";

for (const scenario of PROFILE_ASSERTIONS) {
  test(`${scenario.slug}: independent case-oracle-only control and controlled wrong observations`, async () => {
    const normal = await exerciseProfileAssertion(scenario, ORACLE_ONLY, simulatedProbe);
    assert.equal(normal.outcome, "pass", JSON.stringify(normal));
    // Change the received artifact, never the instruction or oracle. Corruption of even the last
    // observation must be visible; accepting an earlier trial alone cannot satisfy a case.
    for (const step of scenario.trials(ORACLE_ONLY)) {
      const target = Object.keys(step.expected).at(-1) ?? "grantExpiry";
      const result = await exerciseProfileAssertion(scenario, ORACLE_ONLY, {
        ...simulatedProbe,
        receive: async (request) => {
          const receipt = await simulatedProbe.receive(request);
          assert.ok(receipt);
          if (request.trial !== step.name) {
            return receipt;
          }
          return { ...receipt, observed: { ...receipt.observed, refusal: false, [target]: "wrong-observation" } };
        },
      });
      assert.equal(result.outcome, "fail", `${scenario.slug} / ${step.name} / ${target}`);
    }
  });
}

test("missing, cross-profile, wrong-role or stale receipts and substituted documents cannot supply proof", async () => {
  const [scenario] = PROFILE_ASSERTIONS;
  assert.ok(scenario);
  for (const change of [
    { challenge: "previous-run" },
    { role: "client" as const },
    { caseId: "wrong-case" },
    { trial: "wrong-trial" },
    { registrationSha256: "0".repeat(64) },
    { profile: { ...ORACLE_ONLY, version: "wrong" } },
    { profile: { ...ORACLE_ONLY, id: "different" } },
    { profile: { ...ORACLE_ONLY, sha256: "0".repeat(64) } },
  ]) {
    const result = await exerciseProfileAssertion(scenario, ORACLE_ONLY, {
      ...simulatedProbe,
      receive: async (request) => {
        const receipt = await simulatedProbe.receive(request);
        assert.ok(receipt);
        return { ...receipt, ...change };
      },
    });
    assert.equal(result.outcome, "skip");
  }
  for (const probe of [
    { ...simulatedProbe, document: Buffer.from("different") },
    { ...simulatedProbe, registrationDocument: Buffer.from("different") },
    { ...simulatedProbe, receive: () => Promise.resolve(null) },
  ]) {
    assert.equal((await exerciseProfileAssertion(scenario, ORACLE_ONLY, probe)).outcome, "skip");
  }
});

test("even a matching pinned case-oracle-only claim and advertisement never admit the simulated profile", async () => {
  const deployment = createLifecycleDeployment(undefined, [ORACLE_ONLY.permission]);
  const adapter = {
    lifecycleDeployment: {
      ...deployment,
      open: async (now: number) => {
        const fixture = await deployment.open(now);
        assert.ok(fixture);
        return {
          ...fixture,
          processingProfile: () => assert.fail("unregistered synthetic profile reached the observation hook"),
        };
      },
    },
    processingSupport: { profiles: [ORACLE_ONLY], source: "case-oracle-only" },
  } as unknown as TargetAdapter;
  for (const scenario of PROCESSING_PROFILE_CASES) {
    const result = await runCase(scenario, makeContext(adapter, []));
    assert.equal(result.outcome, "skip", result.detail ?? "");
    assert.ok(result.detail?.includes("independently approved registrations"));
  }
});

test("ordinary authorization controls malformed permission refusal including null-to-ordinary fallback", async () => {
  for (const [defect, expected] of [
    [undefined, "pass"],
    ["malformed-permission-fallback", "fail"],
  ] as const) {
    const adapter = { lifecycleDeployment: createLifecycleDeployment(defect) } as TargetAdapter;
    const result = await runCase(PROCESSING_REFUSAL, makeContext(adapter, []));
    assert.equal(result.outcome, expected, result.detail ?? "");
  }
});

test("a malformed advertisement cannot demonstrate reserved training permission absence", async () => {
  const fixture = await createLifecycleDeployment(undefined, "https://pdpp.dev/processing/ai_training").open(0);
  assert.ok(fixture);
  try {
    const assertion = AUTHORIZATION_SERVER_CASES.find(
      ({ caseId }) => caseId === "AS-14/reserved-ai-training-permission-not-advertised"
    );
    assert.ok(assertion);
    const adapter = { authorizationServerUrl: new URL(fixture.metadataUrl).origin } as TargetAdapter;
    const result = await runCase(assertion, makeContext(adapter, []));
    assert.equal(result.outcome, "skip", result.detail ?? "");
  } finally {
    await fixture.close();
  }
});

test("an evidenced empty advertisement and inventory report unsupported, and a missing inventory stays incomplete", async () => {
  const [assertion] = PROCESSING_PROFILE_CASES;
  assert.ok(assertion);
  const deployment = createLifecycleDeployment();
  const declared = {
    lifecycleDeployment: deployment,
    processingSupport: { source: "normal metadata and configuration", profiles: [] },
  } as unknown as TargetAdapter;
  assert.equal((await runCase(assertion, makeContext(declared, []))).outcome, "unsupported");
  assert.equal(
    (await runCase(assertion, makeContext({ lifecycleDeployment: deployment } as TargetAdapter, []))).outcome,
    "skip"
  );
});

test("a shorter valid authority is allowed, an overlong one fails, and an absent issuance control is incomplete", async () => {
  const scenario = PROFILE_ASSERTIONS.find(({ slug }) => slug === "processing-issuance");
  assert.ok(scenario);
  for (const [effect, expected] of [
    ["shorter", "pass"],
    ["past-deadline", "fail"],
    ["empty", "skip"],
  ] as const) {
    const verdict = await exerciseProfileAssertion(scenario, ORACLE_ONLY, {
      ...simulatedProbe,
      receive: async (request) => {
        const receipt = await simulatedProbe.receive(request);
        assert.ok(receipt);
        if (request.trial !== "advance-erasure") {
          return receipt;
        }
        const effective = Number(request.input.erasureEffectiveAt);
        return {
          ...receipt,
          observed: {
            ...receipt.observed,
            issuedFor: effect === "empty" ? [] : ["acquisition-b"],
            authorityExpiresAt: effect === "past-deadline" ? effective + 1 : effective - 1,
          },
        };
      },
    });
    assert.equal(verdict.outcome, expected, JSON.stringify(verdict));
  }
});
