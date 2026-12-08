// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

const processingRecords = [
  "AS-36a", "AS-36b", "AS-36c", "AS-36d", "AS-36e", "AS-36f", "AS-36g",
  "AS-37a", "AS-37c", "AS-37d", "AS-37e", "6.8-22-mn", "C7-3", "C7-4", "C7-7", "7-1650-0",
  "6.R1289-1", "6.R1296-1",
] as const;

async function assess(authorization: ReturnType<typeof createAuthorizationStandIn>) {
  const findings = new Map<string, Awaited<ReturnType<typeof runFamilyAssertions>>[number]>();
  const cases = AUTHORIZATION_CASES.filter(({ caseId }) =>
    caseId.endsWith("-no-implicit-processing-authority") || caseId.endsWith("-post-ending-disclosure")
  );
  for (const testCase of cases) {
    const results = await runFamilyAssertions(testCase, { families: { authorization } });
    for (const record of testCase.requirements) {
      const finding = results.find(({ caseId }) => caseId === assertionId(testCase, record));
      assert.ok(finding, record.id);
      findings.set(record.id, finding);
    }
  }
  return findings;
}

test("each profile-dependent duty cites its locked Core condition when the observed inventory is empty", async () => {
  const findings = await assess(createAuthorizationStandIn());
  for (const id of processingRecords) {
    const result = findings.get(id);
    assert.equal(result?.outcome, "not-applicable", id);
    if (result?.outcome === "not-applicable") {
      assert.ok(result.condition.coreLine > 0, id);
      assert.match(result.evidence[0].source, /locked Core lines 1144, 1146, 1166 and 2660/u, id);
    }
  }
  assert.equal(findings.get("6.R1299-1")?.outcome, "not-verified", "client-offered deletion is unrelated");
  assert.equal(findings.get("6.8-24b")?.outcome, "pass", "the ordinary grant control still runs");
});

test("a seeded contradictory permission advertisement cannot remove any profile duty", async () => {
  const authorization = createAuthorizationStandIn();
  authorization.fault("6.9-7");
  const findings = await assess(authorization);
  for (const id of processingRecords) {
    assert.notEqual(findings.get(id)?.outcome, "not-applicable", id);
  }
});

test("an observed ordinary grant carrying an unsolicited permission still fails", async () => {
  const authorization = createAuthorizationStandIn();
  authorization.fault("AS-36d");
  const findings = await assess(authorization);
  assert.equal(findings.get("AS-36d")?.outcome, "fail");
  assert.equal(findings.get("6.8-24b")?.outcome, "fail");
});
