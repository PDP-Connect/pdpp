// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { startClientFixture } from "../src/harness/client-adapter.ts";
import type { TokenLifecycleFault } from "../src/harness/families/tokens.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

// Authorization-server records this change closes. Each was a suite gap before it (plan.ts reported it with no case).
const CLOSED_AUTHORIZATION_SERVER_RECORDS = [
  "AS-18a",
  "AS-18b",
  "AS-19a",
  "AS-19b",
  "AS-35b",
  "7.L1483-1",
  "7-1484-4",
  "7-1484-4b",
  "8.L1995a",
  "8.L1996a",
  "8.L1998a",
  "8.L1999a",
  "8.L2000a",
  "8.L2000b",
  "8.L2001a",
  "8.L2002a",
  "8.L2002b",
  "8.L2006a",
  "8.L2028a",
  "S10-token-security-3",
  "S10-token-security-6",
  "S10-token-security-7",
  "S10-token-security-8",
  "S10-token-security-9",
  "S10-token-security-11",
  "S10-token-security-12",
  "S10-token-security-12-mn",
  "S10-token-security-13",
  "S10-token-security-14",
  "S10-token-security-15",
  "S10-token-security-20",
  "S10-token-security-21a",
  "S10-token-security-21b",
] as const;

const NOT_APPLICABLE = "not-applicable";

/**
 * Each judgement this change adds or changes, with the seeded fault that must fail it. `clean` is the verdict on the
 * stand-in with no fault: a judged record passes, and a record whose Core condition is absent is not applicable.
 */
const JUDGEMENTS: readonly {
  readonly fault: TokenLifecycleFault;
  readonly caseId: string;
  readonly record: string;
  readonly clean: "pass" | typeof NOT_APPLICABLE;
}[] = [
  { fault: "AS-20", caseId: "AS-20/token-family-no-single-use-refresh-token", record: "AS-20", clean: "pass" },
  {
    fault: "S10-token-security-6",
    caseId: "AS-20/token-family-no-single-use-refresh-token",
    record: "S10-token-security-6",
    clean: "pass",
  },
  {
    fault: "S10-token-security-13",
    caseId: "AS-20/token-family-no-single-use-refresh-token",
    record: "S10-token-security-13",
    clean: "pass",
  },
  {
    fault: "S10-token-security-15",
    caseId: "AS-20/token-family-no-single-use-refresh-token",
    record: "S10-token-security-15",
    clean: "pass",
  },
  {
    fault: "S10-token-security-16",
    caseId: "AS-20/token-family-no-single-use-refresh-token",
    record: "S10-token-security-16",
    clean: "pass",
  },
  {
    fault: "S10-token-security-17",
    caseId: "AS-20/token-family-no-single-use-refresh-token",
    record: "S10-token-security-17",
    clean: "pass",
  },
  {
    fault: "AS-20",
    caseId: "AS-20/token-family-no-single-use-refresh-token",
    record: "S10-token-security-18",
    clean: "pass",
  },
  {
    fault: "S10-token-security-12",
    caseId: "S10-token-security-12/token-family-code-replay-refused",
    record: "S10-token-security-12",
    clean: "pass",
  },
  {
    fault: "S10-token-security-12",
    caseId: "S10-token-security-12/token-family-code-replay-refused",
    record: "AS-19b",
    clean: "pass",
  },
  {
    fault: "S10-token-security-12",
    caseId: "S10-token-security-12/token-family-code-replay-refused",
    record: "S10-token-security-12-mn",
    clean: "pass",
  },
  {
    fault: "AS-19a",
    caseId: "AS-19a/token-family-concurrent-code-redemption",
    record: "AS-19a",
    clean: "pass",
  },
  {
    fault: "AS-19a",
    caseId: "AS-19a/token-family-concurrent-code-redemption",
    record: "S10-token-security-11",
    clean: "pass",
  },
  { fault: "AS-10", caseId: "AS-10/token-family-first-single-use-window", record: "8.L2000a", clean: "pass" },
  {
    fault: "S10-token-security-7",
    caseId: "AS-35/token-family-continuous-token-finite-expiration",
    record: "S10-token-security-7",
    clean: "pass",
  },
  {
    fault: "S10-token-security-8",
    caseId: "AS-35/token-family-continuous-token-finite-expiration",
    record: "S10-token-security-8",
    clean: NOT_APPLICABLE,
  },
  {
    fault: "S10-token-security-9",
    caseId: "AS-35/token-family-continuous-token-finite-expiration",
    record: "S10-token-security-9",
    clean: NOT_APPLICABLE,
  },
  { fault: "AS-35", caseId: "AS-35/token-family-continuous-token-finite-expiration", record: "AS-35b", clean: "pass" },
  {
    fault: "S10-token-security-6",
    caseId: "AS-35/token-family-continuous-token-finite-expiration",
    record: "7-1484-4",
    clean: "pass",
  },
  {
    fault: "8.L1995a",
    caseId: "8.L1995a/token-family-introspection-response-members",
    record: "8.L1995a",
    clean: "pass",
  },
  {
    fault: "8.L1996a",
    caseId: "8.L1995a/token-family-introspection-response-members",
    record: "8.L1996a",
    clean: "pass",
  },
  {
    fault: "8.L1998a",
    caseId: "8.L1995a/token-family-introspection-response-members",
    record: "8.L1998a",
    clean: "pass",
  },
  { fault: "AS-9", caseId: "8.L1995a/token-family-introspection-response-members", record: "8.L1999a", clean: "pass" },
  {
    fault: "8.L2001a",
    caseId: "8.L1995a/token-family-introspection-response-members",
    record: "8.L2001a",
    clean: "pass",
  },
  {
    fault: "8.L2028a",
    caseId: "8.L1995a/token-family-introspection-response-members",
    record: "8.L2028a",
    clean: "pass",
  },
  { fault: "AS-18b", caseId: "8.L1995a/token-family-introspection-response-members", record: "AS-18b", clean: "pass" },
  {
    fault: "S10-token-security-3",
    caseId: "8.L1995a/token-family-introspection-response-members",
    record: "S10-token-security-3",
    clean: NOT_APPLICABLE,
  },
];

async function runWith(caseId: string, fault?: TokenLifecycleFault): Promise<readonly AssertionResult[]> {
  const testCase = TOKEN_LIFECYCLE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const peer = await startClientFixture(undefined, undefined, undefined, undefined, {
    clock: () => Date.parse("2026-12-01T00:00:00Z"),
  });
  try {
    peer.tokenLifecycle.fault(fault);
    return await runFamilyAssertions(testCase, { families: { tokens: peer.tokenLifecycle } });
  } finally {
    await peer.close();
  }
}

test("every authorization-server record this change closes has a judging case, not a suite gap", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const id of CLOSED_AUTHORIZATION_SERVER_RECORDS) {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.ok(entry, id);
    assert.equal(entry.kind, "cases", `${id} is still a suite gap`);
  }
});

for (const { fault, caseId, record, clean } of JUDGEMENTS) {
  test(`${record} is judged by ${caseId}: the ${fault} fault fails it, and the clean stand-in gives ${clean}`, async () => {
    const faultResults = await runWith(caseId, fault);
    const failing = faultResults.find((result) => result.caseId === `${caseId}@${record}`);
    assert.equal(failing?.outcome, "fail", JSON.stringify(failing ?? faultResults));

    const cleanResults = await runWith(caseId);
    const passing = cleanResults.find((result) => result.caseId === `${caseId}@${record}`);
    assert.equal(passing?.outcome, clean, JSON.stringify(passing ?? cleanResults));
  });
}

test("the race fault turns the concurrent probe red and leaves the sequential replay case and its records green", async () => {
  const racing = await runWith("AS-19a/token-family-concurrent-code-redemption", "AS-19a");
  assert.deepEqual(
    racing.map(({ outcome }) => outcome),
    ["fail", "fail"]
  );
  // A code that is consumed only after a gap still refuses a repeat sent afterwards: the sequential duty is unaffected.
  const sequential = await runWith("S10-token-security-12/token-family-code-replay-refused", "AS-19a");
  for (const result of sequential) {
    assert.equal(result.outcome, "pass", JSON.stringify(result));
  }
});

test("the concurrent probe lists every round it tested and passes only on the sampled scope", async () => {
  const results = await runWith("AS-19a/token-family-concurrent-code-redemption");
  const pass = results.find(({ caseId }) => caseId.endsWith("@AS-19a"));
  assert.equal(pass?.outcome, "pass");
  assert.ok(pass?.outcome === "pass" && pass.testedOn?.length === 3);
  assert.ok(pass?.outcome === "pass" && pass.testedOn?.every(({ exchanges }) => exchanges.length === 4));
});

const RACE_CASE = "S10-token-security-14/token-family-refresh-races-family-revocation";

test("S10-token-security-14 is judged by the refresh and revocation probe: the late-issuance fault fails it and the clean stand-in passes", async () => {
  const [seeded] = await runWith(RACE_CASE, "S10-token-security-14");
  assert.equal(seeded?.outcome, "fail", JSON.stringify(seeded));
  const [clean] = await runWith(RACE_CASE);
  assert.equal(clean?.outcome, "pass", JSON.stringify(clean));
});

test("the refresh and revocation probe lists every round it tested and passes only on the sampled scope", async () => {
  const [pass] = await runWith(RACE_CASE);
  assert.equal(pass?.outcome, "pass");
  assert.ok(pass?.outcome === "pass" && pass.testedOn?.length === 6);
  assert.ok(pass?.outcome === "pass" && pass.testedOn?.every(({ exchanges }) => exchanges.length === 2));
});

test("the late-issuance fault is caught by the simultaneous probe and not by the sequential refresh case", async () => {
  const racing = await runWith(RACE_CASE, "S10-token-security-14");
  assert.deepEqual(
    racing.map(({ outcome }) => outcome),
    ["fail"]
  );
  const sequential = await runWith("AS-20/token-family-no-single-use-refresh-token", "S10-token-security-14");
  for (const result of sequential) {
    assert.notEqual(result.outcome, "fail", JSON.stringify(result));
  }
});
