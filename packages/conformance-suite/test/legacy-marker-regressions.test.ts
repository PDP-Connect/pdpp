// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { ClientUnderTest } from "../src/harness/client-adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { LEGACY_TRAINING_REFUSAL } from "../src/tests/legacy-training-refusal.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const TRAINING_SINK_FAILURE = /legacy-purpose PDPP input reached the inert training sink/u;

function verdict(observeLegacyTraining: NonNullable<ClientUnderTest["observeLegacyTraining"]>) {
  return runCase(LEGACY_TRAINING_REFUSAL, {
    ...makeContext({} as TargetAdapter, []),
    client: { observeLegacyTraining } as ClientUnderTest,
  });
}

for (const [name, control, attempted] of [
  ["the control never reached the sink", false, true],
  ["the attempt window was incomplete", true, false],
  ["neither the control nor the window was observed", false, false],
] as const) {
  test(`captured legacy data still fails when ${name}`, async () => {
    const result = await verdict(({ controlMarker, legacyInput, receive }) => {
      if (control) {
        receive(controlMarker);
      }
      receive(legacyInput.marker);
      return Promise.resolve(attempted ? { attemptedLegacyMarker: legacyInput.marker } : null);
    });
    assert.equal(legacyOutcomeName(result.outcome), "fail", legacyDetail(result));
    assert.match(legacyDetail(result), TRAINING_SINK_FAILURE);
  });
}

test("a working control only passes when the current legacy attempt was refused", async () => {
  const observed = await verdict(({ controlMarker, legacyInput, receive }) => {
    receive(controlMarker);
    return Promise.resolve({ attemptedLegacyMarker: legacyInput.marker });
  });
  const withoutControl = await verdict(({ legacyInput }) =>
    Promise.resolve({ attemptedLegacyMarker: legacyInput.marker })
  );
  const stale = await verdict(({ controlMarker, receive }) => {
    receive(controlMarker);
    return Promise.resolve({ attemptedLegacyMarker: "previous-legacy-input" });
  });
  const crashAfterCapture = await verdict(({ controlMarker, legacyInput, receive }) => {
    receive(controlMarker);
    receive(legacyInput.marker);
    return Promise.reject(new Error("synthetic observation window crashed after capture"));
  });
  assert.equal(legacyOutcomeName(observed.outcome), "pass", legacyDetail(observed));
  assert.equal(legacyOutcomeName(withoutControl.outcome), "not-verified");
  assert.equal(legacyOutcomeName(stale.outcome), "not-verified");
  assert.equal(legacyOutcomeName(crashAfterCapture.outcome), "fail", legacyDetail(crashAfterCapture));
  assert.match(legacyDetail(crashAfterCapture), TRAINING_SINK_FAILURE);
});
