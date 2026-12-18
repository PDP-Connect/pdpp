// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A legacy case named in LEGACY_RECORD_ALONGSIDE_FAMILY observes a record its family case already decides. It can fail the
// record, and it decides nothing otherwise: a deployment that cannot stage its fixture keeps the family case's verdict.

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import type { IntakeFacts } from "../src/report/admissions.ts";
import { admissionIntakePayload, admissionPlanSha256, assessAdmissions } from "../src/report/admissions.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { restrictToGroup } from "../src/suite.ts";
import { LEGACY_RECORD_ALONGSIDE_FAMILY } from "../src/tests/case-judgements.ts";
import { registeredFamilyCases } from "../src/tests/family-registry.ts";

const subject = { id: "app", version: "1", limits: [] };
const suite = { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) };
const programme = generateKeyPairSync("ed25519");
const FAMILY_CASE = "7-1381-5/issued-grant-outlives-source-declaration-update";
const evidence = [{ source: "case", observation: "The server answered the read." }] as const;

function run(
  recordId: string,
  alongside: (caseId: string) => AssertionResult | undefined,
  tamper: (report: ReturnType<typeof assessPlan>) => ReturnType<typeof assessPlan> = (report) => report
) {
  const record = requirementRecord(recordId);
  const plan = buildAssessmentPlan({
    roles: [record.role],
    cases: [{ caseId: FAMILY_CASE, requirement: record }],
    records: [record],
  } as unknown as Parameters<typeof buildAssessmentPlan>[0]);
  const alongsideId = `RS-26/projection-meaning-read-discloses-no-withheld-member@${recordId}`;
  const results: AssertionResult[] = [
    { caseId: FAMILY_CASE, outcome: "pass", evidence: [...evidence] },
    ...[alongside(alongsideId)].flatMap((result) => result ?? []),
  ];
  const report = tamper(assessPlan({ subject, plan, results, suite }));
  const facts = {
    roles: [record.role],
    specificationVersion: SPEC_SOURCE.revision,
    completeForm: true,
    accountabilityConfirmed: true,
    reportSubjectId: subject.id,
    reportSubjectVersion: subject.version,
    dco: true,
    reproductionVerified: true,
    suiteRevision: suite.revision,
    corporateIdentityAttached: true,
    accessorLegalAttestationAttached: true,
    reproducedReportSha256: createHash("sha256").update(JSON.stringify(report)).digest("hex"),
    programmePlanSha256: admissionPlanSha256(plan),
  } as IntakeFacts;
  const programmeIntake = {
    maintainerKey: programme.publicKey.export({ type: "spki", format: "pem" }).toString(),
    signature: sign(null, admissionIntakePayload(facts), programme.privateKey).toString("base64"),
  };
  const registered = assessAdmissions(report, facts, { plan, programmeIntake }).roles[0]?.registered;
  const row = report.records.find(({ record: { id } }) => id === recordId);
  return { verdict: row?.state === "selected" ? row.verdict : row?.state, eligible: registered?.eligible, blockers: registered?.blockers ?? [] };
}

const RECORDS = Object.keys(LEGACY_RECORD_ALONGSIDE_FAMILY);

for (const recordId of RECORDS) {
  test(`${recordId}: an alongside Not run, Inconclusive or Pass leaves the family verdict and the admission`, () => {
    for (const make of [
      (caseId: string): AssertionResult => ({ caseId, outcome: "not-run", reason: reason.fixture("completed-observation", "No fixture.") }),
      (caseId: string): AssertionResult => ({ caseId, outcome: "inconclusive", reason: reason.rerun("The server answered 500.") }),
      (caseId: string): AssertionResult => ({ caseId, outcome: "pass", evidence: [...evidence] }),
    ]) {
      const seen = run(recordId, make);
      assert.equal(seen.verdict, "pass");
      assert.equal(seen.eligible, true, JSON.stringify(seen.blockers));
    }
  });

  test(`${recordId}: a full-plan run whose results omit the alongside row records an error for it, and a selected run does not plan the row`, () => {
    const absent = run(recordId, () => undefined);
    assert.equal(absent.verdict, "error");
  });

  test(`${recordId}: an alongside fail fails the record`, () => {
    const seen = run(recordId, (caseId) => ({ caseId, outcome: "fail", detail: "The server refused a read it could serve.", evidence: [...evidence] }));
    assert.equal(seen.verdict, "fail");
    assert.notEqual(seen.eligible, true);
  });
}

for (const recordId of RECORDS) {
  test(`${recordId}: a full-plan report that omits its failing alongside row is not admissible, and the blocker names the row`, () => {
    const failing = (caseId: string): AssertionResult => ({
      caseId,
      outcome: "fail",
      detail: "The server refused a read it could serve.",
      evidence: [...evidence],
    });
    const omit = (report: ReturnType<typeof assessPlan>) => ({
      ...report,
      required: report.required.filter(({ caseId }) => !caseId.startsWith("RS-26/")),
    });
    const honest = run(recordId, failing);
    const omitted = run(recordId, failing, omit);
    assert.notEqual(honest.eligible, true);
    assert.notEqual(omitted.eligible, true);
    assert.match(
      omitted.blockers.map(({ reason: text }) => text).join("\n"),
      new RegExp(`${recordId}/RS-26/projection-meaning-read-discloses-no-withheld-member@${recordId}`, "u")
    );
    assert.equal(
      honest.blockers.some(({ reason: text }) => text.includes("omits")),
      false
    );
  });

  test(`${recordId}: an alongside row nobody asked for in a selected-test run is absent by construction and costs nothing`, () => {
    const record = requirementRecord(recordId);
    const full = buildAssessmentPlan({
      roles: [record.role],
      cases: registeredFamilyCases().filter(({ requirement }) => requirement.id === recordId),
      records: [record],
    } as unknown as Parameters<typeof buildAssessmentPlan>[0]);
    const alongsideItems = (plan: typeof full) =>
      plan.entries.flatMap((entry) => (entry.kind === "cases" ? entry.cases.filter(({ failsOnly }) => failsOnly) : []));
    assert.equal(alongsideItems(full).length, 1);
    const chosen = restrictToGroup(full, { family: new Set([FAMILY_CASE]), legacy: new Set() });
    assert.equal(alongsideItems(chosen).length, 0);
    const familyRows = chosen.cases.map(
      ({ caseId }): AssertionResult => ({ caseId, outcome: "pass", evidence: [...evidence] })
    );
    const report = assessPlan({ subject, plan: chosen, results: familyRows, suite });
    assert.equal(
      [...report.required, ...report.should, ...report.may].some(({ outcome }) => outcome === "error"),
      false
    );
    const row = report.records.find(({ record: { id } }) => id === recordId);
    assert.equal(row?.state === "selected" ? row.verdict : row?.state, "pass");
  });
}

for (const recordId of RECORDS) {
  test(`${recordId}: a run that selects only the alongside case leaves the record not run, not a suite error`, () => {
    const record = requirementRecord(recordId);
    const full = buildAssessmentPlan({
      roles: [record.role],
      cases: registeredFamilyCases().filter(({ requirement }) => requirement.id === recordId),
      records: [record],
    } as unknown as Parameters<typeof buildAssessmentPlan>[0]);
    const chosen = restrictToGroup(full, {
      family: new Set(),
      legacy: new Set(["RS-26/projection-meaning-read-discloses-no-withheld-member"]),
    });
    const results = chosen.cases.map(
      ({ caseId }): AssertionResult => ({
        caseId,
        outcome: "not-run",
        reason: reason.fixture("completed-observation", "No fixture."),
      })
    );
    const report = assessPlan({ subject, plan: chosen, results, suite });
    const row = report.records.find(({ record: { id } }) => id === recordId);
    assert.equal(row?.state === "selected" ? row.verdict : row?.state, "not-run");
    assert.equal(row?.state === "selected" && row.reasons.some(({ code }) => code === "suite-error"), false);
  });
}
