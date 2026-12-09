// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { LifecycleDeployment } from "../src/harness/lifecycle-deployment.ts";
import { capabilityAbsent } from "../src/tests/lifecycle-case.ts";

const declare = (claim: { supported: boolean; source: string }) =>
  ({ capabilities: { "security-revoke": claim }, open: async () => null }) as unknown as LifecycleDeployment;

test("a declared absence of the security ending is not applicable under Core 2777, with its source as evidence", () => {
  const verdict = capabilityAbsent(
    declare({ supported: false, source: "product has no security ending" }),
    "security-revoke"
  );
  assert.equal(verdict?.outcome, "not-applicable");
  assert.equal(verdict?.outcome === "not-applicable" && verdict.applicability.condition?.coreLine, 2777);
});

test("a supported claim or an empty source never excuses the security ending", () => {
  assert.equal(capabilityAbsent(declare({ supported: true, source: "x" }), "security-revoke"), undefined);
  assert.equal(capabilityAbsent(declare({ supported: false, source: "  " }), "security-revoke"), undefined);
  assert.equal(
    capabilityAbsent({ open: async () => null } as unknown as LifecycleDeployment, "security-revoke"),
    undefined
  );
});
