// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-46 P7 (legacy): a digest-matched declaration that the deployment never ends a grant for a security reason (Core 2777:
// the AS MAY) is not an observation, so the case is Not run with that reason. A declaration the run contradicts fails; one
// it cannot read decides nothing.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SECURITY_ENDING_DECLARED_NOT_OBSERVED } from "../src/requirements/applicability.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { lifecycleTarget } from "./fixtures/lifecycle-target.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";

const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
  caseId.endsWith("/P7-security-revocation-offers-later-disposition")
);
assert.ok(scenario);

const captured = (supported: boolean, observedSupported: boolean, source = "Assessed deployment manifest") => {
  const document = JSON.stringify({ "security-ending": observedSupported });
  return {
    supported,
    observedSupported,
    kind: "role-manifest" as const,
    source,
    sha256: createHash("sha256").update(document, "utf8").digest("hex"),
    document,
  };
};

const run = (securityEnding: ReturnType<typeof captured>) => {
  const target = lifecycleTarget(() => ({}));
  return runCase(scenario, makeContext({ ...target, applicability: { securityEnding } }, []));
};

it("a captured declaration of no security ending is Not run, never Not applicable", async () => {
  const result = await run(captured(false, false));
  assert.equal(legacyOutcomeName(result.outcome), "not-verified");
  const { reason } = result as unknown as { reason?: { code: string; text: string } };
  assert.equal(reason?.code, "input:capability:security-ending");
  assert.equal(reason?.text, SECURITY_ENDING_DECLARED_NOT_OBSERVED);
});

it("a declaration the observation contradicts fails, and an unreadable one is not verified", async () => {
  assert.equal(legacyOutcomeName((await run(captured(false, true))).outcome), "fail");
  assert.equal(legacyOutcomeName((await run(captured(false, false, ""))).outcome), "not-verified");
});

it("a declaration that the deployment supports security endings runs the case", async () => {
  const result = await run(captured(true, true));
  assert.notEqual(legacyOutcomeName(result.outcome), "not-applicable");
});
