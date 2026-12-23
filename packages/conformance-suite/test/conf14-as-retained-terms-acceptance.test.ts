// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { judgeRetainedRecipientTerms } from "../src/harness/retained-consent-binding.ts";
import { familyPlanItems, runFamilyAssertions, type FamilyCase } from "../src/harness/runner.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionOutcome } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { retainedTermsAcceptanceFixture } from "./fixtures/conf14-retained-terms-acceptance.ts";

const recordId = "AS-31a";
const caseId = "AS-31a/synthetic-retained-terms-acceptance";
const requirements = requirementRecords([recordId]);
const plan = buildAssessmentPlan({
  roles: ["authorization-server"],
  records: requirements,
  cases: familyPlanItems({ caseId, requirements }),
  notTested: [],
});

test("AS-31a fixture distinguishes the sent request and distinct independently approved standing terms", () => {
  const f = retainedTermsAcceptanceFixture();
  assert.equal(f.scope, "synthetic-only");
  assert.notEqual(f.requested.terms.purposeCode, f.standing.terms.purposeCode);
  assert.notDeepEqual(f.requested.terms.retention, f.standing.terms.retention);
  assert.equal(judgeRetainedRecipientTerms(f.retainedRequest, f.requested, f.approval), "pass");
  assert.equal(judgeRetainedRecipientTerms(f.retainedStanding, f.standing, f.approval), "pass");
  assert.equal(judgeRetainedRecipientTerms(f.retainedStanding, f.requested, f.approval), "fail");
  assert.equal(judgeRetainedRecipientTerms(f.retainedRequest, f.standing, f.approval), "fail");
  assert.equal(judgeRetainedRecipientTerms(f.unexpected, f.requested, f.approval), "fail");
});

test("AS-31a fixture leaves stale or unsupported source attribution undecided and exact readback disagreement adverse", () => {
  const f = retainedTermsAcceptanceFixture();
  assert.equal(judgeRetainedRecipientTerms(f.retainedStanding, { ...f.standing, standingAuthorized: false }, f.approval), "not-run");
  assert.equal(judgeRetainedRecipientTerms(f.retainedStanding, { ...f.standing, revision: "fixture-retired-revision" }, f.approval), "not-run");
  assert.equal(judgeRetainedRecipientTerms(f.retainedStanding, { ...f.standing, subjectAlias: "fixture-other-owner" }, f.approval), "not-run");
  assert.equal(judgeRetainedRecipientTerms(f.retainedStanding, undefined, f.approval), "not-run");

  const unboundAgreement = { ...f.requested, terms: { ...f.unexpected.terms, source: "request" as const } };
  assert.equal(judgeRetainedRecipientTerms(f.unexpected, unboundAgreement, f.approval), "not-run");
  for (const changes of [
    { revision: "fixture-retired-revision" },
    { terms: { ...f.retainedStanding.terms, version: "fixture-retired-version" } },
    { terms: { ...f.retainedStanding.terms, purposeDescription: f.approval.requestTerms.purposeDescription } },
    { terms: { ...f.retainedStanding.terms, retention: f.approval.requestTerms.retention } },
  ]) {
    assert.equal(judgeRetainedRecipientTerms({ ...f.retainedStanding, ...changes }, f.standing, f.approval), "fail");
  }
});

async function fixtureReport(comparison: ReturnType<typeof judgeRetainedRecipientTerms>) {
  const tripwire = (): never => assert.fail("a passive terms fixture cannot arrange or contact a target");
  const authorization = { beforeCase: tripwire } as unknown as AuthorizationFamily;
  const adapter = { families: { authorization }, disposableTarget: { matches: tripwire, open: tripwire } };
  // A fixture match is a shape check only. Report the absence of a current product observation, not a Pass.
  const outcome: AssertionOutcome = comparison === "fail"
    ? {
      outcome: "fail",
      detail: "The fictional retained terms contradict the independently approved same-revision terms.",
      evidence: [{ source: "synthetic fixture", observation: "Only a fictional receipt contradiction was recorded." }],
    }
    : {
      outcome: "not-run",
      reason: reason.control("fixture.currentRetainedTerms", "The current assessed release's independent terms and retained consent are not observed."),
    };
  const fixtureCase: FamilyCase<"authorization"> = { caseId, family: "authorization", requirements,
    receiptOnly: true, run: async () => outcome };
  const results = await runFamilyAssertions(fixtureCase, adapter);
  const report = assessPlan({ subject: { id: "synthetic-terms-only", version: "fixture", limits: [] }, plan, results });
  const row = report.records.find(({ record }) => record.id === recordId);
  assert.ok(row && row.state === "selected");
  assert.equal(report.signedStatements.length, 0);
  return row;
}

test("AS-31a report-only acceptance preserves contradiction and gives no product credit to fixture agreement", async () => {
  const f = retainedTermsAcceptanceFixture();
  const matched = await fixtureReport(judgeRetainedRecipientTerms(f.retainedStanding, f.standing, f.approval));
  assert.equal(matched.verdict, "not-run");
  const missing = await fixtureReport(judgeRetainedRecipientTerms(f.retainedStanding, undefined, f.approval));
  assert.equal(missing.verdict, "not-run");
  const adverse = await fixtureReport(judgeRetainedRecipientTerms(f.unexpected, f.requested, f.approval));
  assert.ok(adverse.verdict === "fail" || (adverse.violations?.length ?? 0) > 0);
  assert.notEqual(adverse.verdict, "pass");
});
