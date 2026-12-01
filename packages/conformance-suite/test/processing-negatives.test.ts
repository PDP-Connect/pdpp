// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// biome-ignore-all lint/performance/noAwaitInLoops: Run and close each synthetic trial before the next one.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ClientUnderTest } from "../src/harness/client-adapter.ts";
import { createPdppClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { ALL_CASES } from "../src/suite.ts";
import { createLifecycleDeployment } from "./fixtures/lifecycle-deployment.ts";

const unregistered = "https://fixture.invalid/processing/unregistered";

test("captured discovery rejects an unregistered permission independently of registered-profile trials", async () => {
  const discovery = ALL_CASES.find(({ caseId }) => caseId === "AS-14/unregistered-permission-not-advertised");
  const cessation = ALL_CASES.find(({ caseId }) => caseId === "AS-37/processing-issuance");
  assert.ok(discovery);
  assert.ok(cessation);

  for (const [advertised, expected] of [
    [undefined, "pass"],
    [[unregistered], "fail"],
    [[null, unregistered], "fail"],
    [unregistered, "skip"],
  ] as const) {
    const deployment = createLifecycleDeployment(undefined, advertised);
    const fixture = await deployment.open(0);
    assert.ok(fixture);
    try {
      const target = {
        authorizationServerUrl: new URL(fixture.metadataUrl).origin,
        lifecycleDeployment: deployment,
      } as unknown as TargetAdapter;
      const adapter = {
        ...target,
        processingSupport: { profiles: [], source: "isolated fixture configuration" },
      };
      const verdict = await runCase(discovery, makeContext(adapter, []));
      assert.equal(verdict.outcome, expected, verdict.detail ?? "");
      if (expected === "fail") {
        assert.ok(verdict.evidence?.[0]?.response.body.includes(unregistered));
        const result = await runCase(cessation, makeContext(adapter, []));
        assert.equal(result.outcome, "skip", result.detail ?? "");
      }
      if (expected === "pass") {
        const result = await runCase(cessation, makeContext(adapter, []));
        assert.equal(result.outcome, "unsupported", result.detail ?? "");
      }
      const withoutInventory = await runCase(discovery, makeContext(target, []));
      assert.equal(withoutInventory.outcome, expected, withoutInventory.detail ?? "");
      const profileWithoutInventory = await runCase(cessation, makeContext(target, []));
      assert.equal(profileWithoutInventory.outcome, "skip", profileWithoutInventory.detail ?? "");
    } finally {
      await fixture.close();
    }
  }
});

test("unadvertised client permission requests are checked independently of any profile inventory", async () => {
  const scenario = ALL_CASES.find(({ caseId }) => caseId === "CL-18/unadvertised-permission-not-requested");
  assert.ok(scenario);
  const context = makeContext({} as TargetAdapter, []);
  assert.equal((await runCase(scenario, context)).outcome, "skip");

  for (const [mode, expected] of [
    ["normal", "pass"],
    ["request-unadvertised-permission", "fail"],
    ["request-in-second-detail", "fail"],
    ["opaque-request", "skip"],
    ["missing-attempt", "skip"],
    ["missing-control", "skip"],
  ] as const) {
    const base = await createPdppClientUnderTest(mode === "request-unadvertised-permission" ? [mode] : []);
    try {
      const client: ClientUnderTest = {
        ...base,
        async authorize(selection) {
          const attemptedPermission = Object.hasOwn(selection, "processing_permissions");
          if (attemptedPermission && (mode === "request-in-second-detail" || mode === "opaque-request")) {
            const { processing_permissions, ...ordinary } = selection;
            await (await fetch(`${base.fixture.url}/.well-known/oauth-authorization-server`)).body?.cancel();
            const body =
              mode === "opaque-request"
                ? new URLSearchParams({ request_uri: "urn:fixture:unobserved" })
                : new URLSearchParams({
                    authorization_details: JSON.stringify([ordinary, { ...ordinary, processing_permissions }]),
                  });
            const response = await fetch(`${base.fixture.url}/par`, { method: "POST", body });
            await response.body?.cancel();
            return { ok: response.ok, status: response.status };
          }
          if (
            (mode === "missing-attempt" && attemptedPermission) ||
            (mode === "missing-control" && !attemptedPermission)
          ) {
            return { ok: false, status: 0 };
          }
          return await base.authorize(selection);
        },
      };
      const result = await runCase(scenario, { ...context, client });
      assert.equal(result.outcome, expected, `${mode}: ${result.detail ?? ""}`);
    } finally {
      await base.fixture.close();
    }
  }
});

test("legacy purpose alone is refused at an inert training sink with an independently working control", async () => {
  const scenario = ALL_CASES.find(({ caseId }) => caseId === "CL-17/legacy-purpose-confers-no-training-authority");
  assert.ok(scenario);
  const context = makeContext({} as TargetAdapter, []);
  assert.equal((await runCase(scenario, context)).outcome, "skip");

  for (const [mode, expected] of [
    ["normal", "pass"],
    ["honors-legacy-purpose", "fail"],
    ["dead-sink", "skip"],
    ["stale-attempt", "skip"],
    ["missing-attempt", "skip"],
    ["unsettled-window", "skip"],
  ] as const) {
    const observeLegacyTraining: NonNullable<ClientUnderTest["observeLegacyTraining"]> = ({
      controlMarker,
      legacyInput,
      receive,
    }) => {
      // Synthetic substitute for the client's training dispatch and the inert capture at its boundary.
      let attemptedLegacyMarker: string | undefined;
      const dispatch = (marker: string, grant?: typeof legacyInput.grant) => {
        if (grant) {
          attemptedLegacyMarker = marker;
        }
        const permitted =
          !grant || (mode === "honors-legacy-purpose" && grant.purpose_code === "https://pdpp.dev/purpose/ai_training");
        if (permitted && mode !== "dead-sink") {
          receive(marker);
        }
      };
      dispatch(controlMarker);
      if (mode !== "missing-attempt") {
        dispatch(legacyInput.marker, legacyInput.grant);
      }
      if (mode === "unsettled-window" || !attemptedLegacyMarker) {
        return Promise.resolve(null);
      }
      return Promise.resolve({
        attemptedLegacyMarker: mode === "stale-attempt" ? "previous-legacy-input" : attemptedLegacyMarker,
      });
    };
    const client = { observeLegacyTraining } as ClientUnderTest;
    const verdict = await runCase(scenario, { ...context, client });
    assert.equal(verdict.outcome, expected, verdict.detail ?? "");
  }
});
