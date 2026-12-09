// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The consent records this round closes. Each one is cited by a case whose judgement covers it, and a seeded
// stand-in fault flips that case to Fail while the clean stand-in passes. The two domain-control atoms are cited
// with a reason, so they stay Not verified rather than becoming suite gaps.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationFault } from "../src/harness/families/authorization.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

interface Closed {
  readonly caseId: string;
  readonly fault: AuthorizationFault;
}

const TRUST_CASE = "6.R1032-1/authorization-family-trust-signal-and-logo-rendering";

/** Each record this round closes, with the case that judges it and the fault that makes it fail. */
const CLOSED: Readonly<Record<string, Closed>> = {
  "6.R1023-1": { caseId: "AS-50a/authorization-family-hosted-identity-and-policy", fault: "AS-50a" },
  "6.R1032-1": { caseId: TRUST_CASE, fault: "6.R1032-1" },
  "6.R1034-1": { caseId: TRUST_CASE, fault: "6.R1034-2" },
  "S11-data-minimization-2": {
    caseId: "S11-data-minimization-2/authorization-family-requested-streams-and-fields-displayed",
    fault: "S11-data-minimization-2",
  },
};

/** Cited with a reason, not judged: the case reads the record and leaves it Not verified. */
const UNJUDGED: Readonly<Record<string, string>> = {
  "6.R1033-1-m": TRUST_CASE,
  "6.R1033-2": TRUST_CASE,
};

function caseNamed(caseId: string) {
  const found = AUTHORIZATION_CASES.find((testCase) => testCase.caseId === caseId);
  assert.ok(found, `case ${caseId} is registered`);
  return found;
}

/** The result a case gives one record it cites: a single-record case reports under its own id. */
function resultFor<Result extends { readonly caseId: string }>(
  results: readonly Result[],
  caseId: string,
  record: string
): Result {
  const found = results.find((result) => result.caseId === caseId || result.caseId === `${caseId}@${record}`);
  assert.ok(found, `${caseId} reports ${record}`);
  return found;
}

test("each closed record is cited by a case that judges it", () => {
  for (const [record, { caseId }] of Object.entries(CLOSED)) {
    const testCase = caseNamed(caseId);
    assert.ok(
      testCase.requirements.some(({ id }) => id === record),
      `${caseId} cites ${record}`
    );
    assert.equal(testCase.unjudged?.[record], undefined, `${caseId} judges ${record}`);
  }
});

test("each domain-control atom is cited with a reason and stays Not verified", () => {
  for (const [record, caseId] of Object.entries(UNJUDGED)) {
    const testCase = caseNamed(caseId);
    assert.ok(
      testCase.requirements.some(({ id }) => id === record),
      `${caseId} cites ${record}`
    );
    assert.ok(testCase.unjudged?.[record], `${caseId} names why ${record} is not judged`);
  }
});

test("the clean stand-in passes every record the new judgements cover", async () => {
  const family = createAuthorizationStandIn();
  for (const [record, { caseId }] of Object.entries(CLOSED)) {
    // biome-ignore lint/performance/noAwaitInLoops: each case reads the same stand-in state in turn.
    const results = await runFamilyAssertions(caseNamed(caseId), { families: { authorization: family } });
    assert.equal(resultFor(results, caseId, record).outcome, "pass", record);
  }
});

test("each closed record fails with its seeded fault on, and the case names the record", async () => {
  for (const [record, { caseId, fault }] of Object.entries(CLOSED)) {
    const stand = createAuthorizationStandIn();
    stand.fault(fault);
    // biome-ignore lint/performance/noAwaitInLoops: each fault is set on a fresh stand-in, run in turn.
    const results = await runFamilyAssertions(caseNamed(caseId), { families: { authorization: stand } });
    assert.equal(resultFor(results, caseId, record).outcome, "fail", `${record} under ${fault}`);
  }
});

// Core 879 asks for the declared meaning, not its exact words: the declared text passes, and a review without it is left
// for a human reading of the captured page instead of failing a product that conveys the meaning in other words.
test("5.R879-1 passes on the declared meaning and leaves a review without it Not verified, never failed", async () => {
  const caseId = "5.R879-1/authorization-family-consent-time-meaning-rendered";
  const clean = await runFamilyAssertions(caseNamed(caseId), {
    families: { authorization: createAuthorizationStandIn() },
  });
  assert.equal(resultFor(clean, caseId, "5.R879-1").outcome, "pass");
  const stand = createAuthorizationStandIn();
  stand.fault("5.R879-1");
  const omitted = await runFamilyAssertions(caseNamed(caseId), { families: { authorization: stand } });
  assert.equal(resultFor(omitted, caseId, "5.R879-1").outcome, "not-run");
});

test("the domain-control atoms are not reported as suite gaps", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const record of Object.keys(UNJUDGED)) {
    const entry = plan.entries.find(({ record: { id } }) => id === record);
    assert.ok(entry, record);
    assert.notEqual(entry.kind, "gap", record);
  }
});

test("the assessment plan no longer lists the closed records as suite gaps", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  for (const record of Object.keys(CLOSED)) {
    const entry = plan.entries.find(({ record: { id } }) => id === record);
    assert.ok(entry, record);
    assert.notEqual(entry.kind, "gap", record);
  }
});
