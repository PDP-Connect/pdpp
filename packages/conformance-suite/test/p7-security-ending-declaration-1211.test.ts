// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-46 P7 (legacy): the case decides on a digest-matched declaration that the deployment never ends a grant for a
// security reason (Core 2777: the AS MAY). A declaration the run contradicts or cannot read decides nothing.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { it } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SECURITY_ENDING_CONDITION } from "../src/requirements/applicability.ts";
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

it("a captured declaration of no security ending is Not applicable under Core 2777", async () => {
  const result = await run(captured(false, false));
  assert.equal(legacyOutcomeName(result.outcome), "not-applicable");
  const { applicability } = result as unknown as { applicability?: { condition: unknown; evidence: unknown[] } };
  assert.deepEqual(applicability?.condition, SECURITY_ENDING_CONDITION);
  assert.equal(applicability?.evidence.length, 1);
});

it("a declaration the observation contradicts fails, and an unreadable one is not verified", async () => {
  assert.equal(legacyOutcomeName((await run(captured(false, true))).outcome), "fail");
  assert.equal(legacyOutcomeName((await run(captured(false, false, ""))).outcome), "not-verified");
});

it("a declaration that the deployment supports security endings runs the case", async () => {
  const result = await run(captured(true, true));
  assert.notEqual(legacyOutcomeName(result.outcome), "not-applicable");
});
