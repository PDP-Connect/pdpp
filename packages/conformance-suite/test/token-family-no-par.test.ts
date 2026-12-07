// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import { TOKEN_LIFECYCLE_FAULTS } from "../src/harness/families/tokens.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { runFamilyAssertions, runFamilyCase } from "../src/harness/runner.ts";
import type { RequirementRecord } from "../src/requirements/catalog.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

// Core Section 10 makes PAR a SHOULD. The token journey must reach the same MUSTs through the
// authorization endpoint when the server publishes no pushed endpoint.
const now = Date.parse("2026-12-01T00:00:00Z");

async function run(testCase: FamilyCase<"tokens">, fault?: TokenLifecycleFault) {
  const registration = ["AS-25", "AS-44i"].includes(testCase.requirements[0].id)
    ? { clientId: "fixture-client", clientSecret: "synthetic + secret" }
    : undefined;
  const peer = await startClientFixture(undefined, registration, undefined, undefined, {
    clock: () => now,
    pushedRequests: false,
  });
  try {
    peer.tokenLifecycle.fault(fault);
    const metadata = (await (await fetch(peer.tokenLifecycle.metadataUrl)).json()) as Record<string, unknown>;
    assert.equal("pushed_authorization_request_endpoint" in metadata, false);
    const adapter = { families: { tokens: peer.tokenLifecycle } };
    return testCase.verdict === "per-record"
      ? await runFamilyAssertions(testCase, adapter)
      : [await runFamilyCase(testCase, adapter)];
  } finally {
    await peer.close();
  }
}

test("each token and lifecycle case passes on the clean stand-in without PAR", async () => {
  const results = await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase)));
  for (const result of results.flat()) {
    const dutyNeedsAnUnobservedProbe = ["AS-9/", "AS-10/", "AS-39/"].some((prefix) => result.caseId.startsWith(prefix));
    assert.equal(result.outcome, dutyNeedsAnUnobservedProbe ? "not-verified" : "pass", JSON.stringify(result));
  }
});

for (const fault of TOKEN_LIFECYCLE_FAULTS) {
  test(`without PAR the ${fault} fault fails only its own token or lifecycle cases`, async () => {
    const results = await Promise.all(TOKEN_LIFECYCLE_CASES.map((testCase) => run(testCase, fault)));
    for (const [index, resultSet] of results.entries()) {
      const testCase = TOKEN_LIFECYCLE_CASES[index];
      assert.ok(testCase);
      const cites = testCase.requirements.some(({ id }) => id === fault);
      for (const [assertionIndex, result] of resultSet.entries()) {
        const record: RequirementRecord | undefined = testCase.requirements[assertionIndex];
        // The AS-44i fault also changes the retained instruction covered by 7.23-35.
        const appliesToRecord: boolean =
          testCase.verdict === "per-record"
            ? record?.id === fault || (fault === "AS-44i" && record?.id === "7.23-35")
            : cites;
        const dutyNeedsAnUnobservedProbe = ["AS-9/", "AS-10/", "AS-39/"].some((prefix) =>
          testCase.caseId.startsWith(prefix)
        );
        let expectedOutcome: string = appliesToRecord ? "fail" : "pass";
        if (dutyNeedsAnUnobservedProbe) {
          expectedOutcome = appliesToRecord && result.outcome === "fail" ? "fail" : "not-verified";
        } else if ((fault === "AS-10" || fault === "AS-35") && cites) {
          expectedOutcome = "not-verified";
        }
        assert.equal(result.outcome, expectedOutcome, `${testCase.caseId}: ${JSON.stringify(result)}`);
      }
    }
  });
}
