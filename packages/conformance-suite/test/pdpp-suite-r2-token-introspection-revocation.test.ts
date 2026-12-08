// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Acceptance for the token introspection and revocation group: each record this group closes is in the
// assessment plan as judged by a registered case, the case passes on a clean reference target, and the
// seeded fault for that record makes the case fail on that record.

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import type { FamilyCase } from "../src/harness/runner.ts";
import { assertionId, runFamilyAssertions } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const now = Date.parse("2026-12-01T00:00:00Z");

/** Each record this group closes, the case that now judges it, and the seeded fault that must fail it. */
const CLOSED: readonly { readonly record: string; readonly caseId: string; readonly fault: TokenLifecycleFault }[] = [
  { record: "8.L1995a", caseId: "AS-8/token-family-immediate-introspection-revocation", fault: "AS-8" },
  {
    record: "S10-token-security-13",
    caseId: "AS-20/token-family-no-single-use-refresh-token",
    fault: "S10-token-security-16",
  },
  { record: "8.L1998a", caseId: "8.L1998a/token-family-client-introspection-grant-id", fault: "8.L1998a" },
  { record: "8.L1999a", caseId: "8.L1999a/token-family-client-introspection-client-id", fault: "8.L1999a" },
  {
    record: "8.L2000a",
    caseId: "8.L2000a/token-family-client-introspection-exp-when-expiring",
    fault: "8.L2000a",
  },
  {
    record: "8.L2001a",
    caseId: "8.L2001a/token-family-client-introspection-authorization-details",
    fault: "8.L2001a",
  },
  {
    record: "S10-revocation-4",
    caseId: "S10-revocation-4/token-family-refresh-revocation-ends-family",
    fault: "S10-revocation-4",
  },
  {
    record: "S10-revocation-5",
    caseId: "S10-revocation-5/token-family-access-revocation-ends-token",
    fault: "S10-revocation-5",
  },
];

async function runCase(testCase: FamilyCase<"tokens">, fault?: TokenLifecycleFault) {
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, { clock: () => now });
  try {
    peer.tokenLifecycle.fault(fault);
    return await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    await peer.close();
  }
}

/** The registered case that cites this record, and the assertion id the runner reports for it. */
function judgingCase(caseId: string, record: string) {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, `${caseId} is registered`);
  const requirement = testCase.requirements.find(({ id }) => id === record);
  assert.ok(requirement, `${caseId} cites ${record}`);
  return { testCase, assertion: assertionId(testCase, requirement) };
}

test("each record this group closes is judged by a planned case", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const { record, caseId } of CLOSED) {
    const entry = plan.entries.find((planned) => planned.record.id === record);
    assert.equal(entry?.kind, "cases", `${record} is no longer a suite gap`);
    assert.ok(
      entry.kind === "cases" && entry.cases.some((item) => item.caseId.startsWith(caseId)),
      `${record} is planned under ${caseId}`
    );
  }
});

test("each closed record's case passes on the clean reference and fails with its seeded fault", async () => {
  await Promise.all(
    CLOSED.map(async ({ record, caseId, fault }) => {
      const { testCase, assertion } = judgingCase(caseId, record);
      const [clean, faulted] = await Promise.all([runCase(testCase), runCase(testCase, fault)]);
      const cleanResult = clean.find((result) => result.caseId === assertion);
      const faultedResult = faulted.find((result) => result.caseId === assertion);
      assert.equal(cleanResult?.outcome, "pass", `${assertion} clean: ${JSON.stringify(cleanResult)}`);
      assert.equal(faultedResult?.outcome, "fail", `${assertion} with ${fault}: ${JSON.stringify(faultedResult)}`);
    })
  );
});

test("each seeded fault of this group is cited by a registered case", () => {
  for (const { fault } of CLOSED) {
    assert.ok(
      TOKEN_LIFECYCLE_CASES.some((testCase) => testCase.requirements.some(({ id }) => id === fault)),
      `${fault} is cited by a case`
    );
  }
});
