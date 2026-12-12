// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 2777: the AS MAY end a grant for a security reason. A deployment's captured security-ending document is its own
// declaration: no request starts or refuses a security ending, so the run observes nothing about it. The five records
// that follow such an ending (P7-1, P7-2, P7-3, 7.15-4b; AS-46a) are Not run with that reason, never Not applicable
// shown by an observation the run did not make. A declaration the run contradicts still fails, and a declared
// supported ending still runs the case.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import { makeContext, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { LIFECYCLE_DURABILITY_CASES } from "../src/tests/lifecycle-durability.ts";
import { OWNER_ENDING_CASES } from "../src/tests/owner-lifecycle-ending.ts";
import { lifecycleTarget } from "./fixtures/lifecycle-target.ts";

const captured = (supported: boolean, observedSupported: boolean) => {
  const document = JSON.stringify({ "security-ending": observedSupported });
  return {
    supported,
    observedSupported,
    kind: "role-manifest" as const,
    source: "Assessed deployment manifest",
    sha256: createHash("sha256").update(document, "utf8").digest("hex"),
    document,
  };
};

const notRunForSecurityEnding = (id: string, outcome: { outcome: string; reason?: { code: string; text: string } }) => {
  assert.equal(outcome.outcome, "not-run", `${id}: ${JSON.stringify(outcome)}`);
  assert.equal(outcome.reason?.code, "input:capability:security-ending", id);
  assert.match(outcome.reason?.text ?? "", /declar/u, id);
};

test("P7-1 family: a declared-absent security ending leaves all four records Not run, never Not applicable", async () => {
  const probe = OWNER_ENDING_CASES.find(({ caseId }) => caseId.startsWith("P7-1/"));
  assert.ok(probe);
  let opened = 0;
  const family = {
    kind: "tokens",
    openOwnerLifecycle() {
      opened++;
      throw new Error("Disposable fixture not included in this unit test");
    },
  } as unknown as TokenLifecycleFamily;
  const outcomes = (securityEnding: ReturnType<typeof captured>) =>
    runFamilyAssertions(probe, { families: { tokens: family }, applicability: { securityEnding } });
  const absent = await outcomes(captured(false, false));
  for (const id of ["P7-1", "P7-2", "7.15-4b", "P7-3"]) {
    const outcome = absent.find(({ caseId }) => caseId.endsWith(`@${id}`));
    assert.ok(outcome, id);
    notRunForSecurityEnding(id, outcome as never);
  }
  const contradicted = await outcomes(captured(false, true));
  assert.equal(contradicted.find(({ caseId }) => caseId.endsWith("@P7-1"))?.outcome, "fail");
  assert.equal(opened, 0);
  await outcomes(captured(true, true));
  assert.equal(opened, 1);
});

test("AS-46 P7: a declared-absent security ending leaves AS-46a and 7.15-4 Not run, never Not applicable", async () => {
  const scenario = LIFECYCLE_DURABILITY_CASES.find(({ caseId }) =>
    caseId.endsWith("/P7-security-revocation-offers-later-disposition")
  );
  assert.ok(scenario);
  const run = (securityEnding: ReturnType<typeof captured>) =>
    runCase(scenario, makeContext({ ...lifecycleTarget(() => ({})), applicability: { securityEnding } }, []));
  const result = (await run(captured(false, false))) as unknown as {
    byRecord?: Record<string, { outcome: string; reason?: { code: string; text: string } }>;
  };
  for (const id of ["AS-46a", "7.15-4"]) {
    const outcome = result.byRecord?.[id];
    assert.ok(outcome, `${id}: ${JSON.stringify(result)}`);
    notRunForSecurityEnding(id, outcome);
  }
  const contradicted = (await run(captured(false, true))) as unknown as {
    byRecord?: Record<string, { outcome: string }>;
  };
  assert.equal(contradicted.byRecord?.["AS-46a"]?.outcome, "fail");
});
