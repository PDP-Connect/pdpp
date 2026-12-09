// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { LifecycleDeployment } from "../src/harness/lifecycle-deployment.ts";
import { capabilityAbsent } from "../src/tests/lifecycle-case.ts";

// An area builder never produces not-applicable from a declaration. A declared absence of the security ending
// stays not-run (Core 2777 is a MAY the assessor must show absent in the build), never not-applicable.
test("a declared absence of the security ending is never not-applicable", () => {
  const deployment = {
    capabilities: { "security-revoke": { supported: false, source: "product has no security ending" } },
    open: async () => null,
  } as unknown as LifecycleDeployment;
  const verdict = capabilityAbsent(deployment, "security-revoke" as never);
  assert.notEqual(verdict?.outcome, "not-applicable");
  assert.equal(verdict?.outcome, "not-run");
});
