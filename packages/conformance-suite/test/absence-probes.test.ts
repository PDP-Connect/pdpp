// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Absence probes: a rule under a declared Not applicable item is confirmed only when a probe for that item passed in
// the run. Protected risk: a report that confirms a rule because a probe row exists, or because the target says so,
// when the answer shows the product offers the feature, or when the answer was not a real reading.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AbsenceCheck, RequestedAbsenceProbe } from "../src/harness/absence-probes.ts";
import { findingOf, judgeAbsenceProbe } from "../src/harness/absence-probes.ts";
import { assessAdmissions } from "../src/report/admissions.ts";
import { absenceProbeReport, confirmedByProbe, withAbsenceProbes } from "../src/report/absence-probes.ts";
import { assessPlan, buildAssessmentPlan, inapplicabilityProblem } from "../src/index.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { capabilityItemOf } from "../src/report/result.ts";

const URL_META = "https://ps.invalid/.well-known/oauth-protected-resource";
const checks = [
  { role: "control", kind: "status", anyOf: [200], why: "the metadata answered 200" },
  { role: "control", kind: "member-present", path: "resource", why: "the document names its resource" },
  { role: "absence", kind: "member-absent", path: "freshness", why: "no freshness member is advertised" },
] as const satisfies readonly AbsenceCheck[];

const probe = (body: unknown, status = 200, over: Partial<RequestedAbsenceProbe> = {}): RequestedAbsenceProbe => ({
  kind: "request",
  items: ["freshness"],
  pics: "freshness",
  coreLine: 2604,
  productRef: "packages/core/src/pdpp-http/pdpp-well-known.ts:15",
  label: "resource metadata advertises no freshness",
  request: { method: "GET", url: URL_META, credential: "none" },
  answer: { status, headers: {}, body: JSON.stringify(body) },
  checks,
  ...over,
});

test("a probe passes only when the controls hold and the feature is absent", () => {
  assert.equal(judgeAbsenceProbe(probe({ resource: "https://ps.invalid" })).state, "passed");
});

test("a product that offers the feature fails its probe, even though a declaration says it does not", () => {
  const offered = judgeAbsenceProbe(probe({ resource: "https://ps.invalid", freshness: { granularity: "hour" } }));
  assert.equal(offered.state, "failed");
  assert.match(offered.detail, /offers the feature/u);
});

test("an answer that is not a real reading is unobserved, not passed and not failed", () => {
  assert.equal(judgeAbsenceProbe(probe({ error: { code: "unauthorized" } }, 401)).state, "unobserved");
  assert.equal(judgeAbsenceProbe(probe("not json")).state, "unobserved");
  assert.equal(judgeAbsenceProbe(probe({ resource: "https://ps.invalid" }, 200, { checks: [checks[0], checks[1]] as never })).state, "unobserved");
});

test("paths reach every element of an array", () => {
  const list = (data: unknown) =>
    judgeAbsenceProbe(
      probe({ data }, 200, {
        checks: [
          { role: "control", kind: "member-present", path: "data[]", why: "records were returned" },
          { role: "absence", kind: "member-absent", path: "data[].evidence", why: "no record carries evidence" },
        ],
      })
    ).state;
  assert.equal(list([{ id: "a" }, { id: "b" }]), "passed");
  assert.equal(list([{ id: "a" }, { id: "b", evidence: [] }]), "failed");
});

const freshnessRecords = CORE_RECORDS.filter(
  (record) =>
    capabilityItemOf(record) === "freshness" &&
    record.trigger.kind !== "unconditional" &&
    !inapplicabilityProblem(record, {
      recordId: record.id,
      condition: { coreLine: record.trigger.coreLine, condition: record.trigger.condition },
      evidence: [{ source: "s", observation: "o" }],
    })
);

function assessedWithDeclaration() {
  const plan = buildAssessmentPlan({
    roles: ["resource-server"],
    declarations: {
      inapplicable: freshnessRecords.map((record) => {
        const { trigger } = record;
        assert.notEqual(trigger.kind, "unconditional");
        return {
          recordId: record.id,
          condition: { coreLine: (trigger as { coreLine: number }).coreLine, condition: (trigger as { condition: string }).condition },
          evidence: [{ source: "conformance/DECLARATION.md", observation: "freshness is not offered" }],
        };
      }),
    },
  });
  return assessPlan({ subject: { id: "t", version: "1", limits: [] }, plan, results: [] });
}

test("a declared Not applicable rule is confirmed only under a passed probe", () => {
  assert.ok(freshnessRecords.length > 0);
  const report = assessedWithDeclaration();
  const declared = freshnessRecords.map(({ id }) => id);
  const applied = report.records.filter(({ state, record }) => state === "not-applicable" && declared.includes(record.id));
  assert.equal(applied.length, declared.length);

  const passed = withAbsenceProbes(report, [probe({ resource: "https://ps.invalid" })]);
  assert.deepEqual([...confirmedByProbe(passed)].sort(), [...declared].sort());
  assert.deepEqual(passed.absenceProbes?.findings[0]?.state, "passed");
  // The probe adds evidence beside the records; it changes none of them.
  assert.deepEqual(passed.records, report.records);
  assert.deepEqual(passed.counts, report.counts);
  assert.equal(passed.exitCode, report.exitCode);

  const offered = withAbsenceProbes(report, [probe({ resource: "https://ps.invalid", freshness: {} })]);
  assert.equal(confirmedByProbe(offered).size, 0);
  assert.equal(offered.absenceProbes?.findings[0]?.state, "failed");

  const unreadable = withAbsenceProbes(report, [probe({}, 503)]);
  assert.equal(confirmedByProbe(unreadable).size, 0);
  assert.equal(unreadable.absenceProbes?.findings[0]?.state, "unobserved");
});

test("an item with no probe row is listed as owed, and a not-observable row confirms nothing", () => {
  const report = assessedWithDeclaration();
  const none = absenceProbeReport(report, []);
  assert.deepEqual(none.owed.map(({ item }) => item), ["freshness"]);

  const stated = absenceProbeReport(report, [
    {
      kind: "not-observable",
      items: ["freshness"],
      pics: "freshness",
      coreLine: 2604,
      productRef: "packages/core/src/pdpp-http/pdpp-well-known.ts:15",
      reason: "no ordinary request can show it",
    },
  ]);
  assert.deepEqual(stated.owed, []);
  assert.equal(stated.findings[0]?.state, "not-observable");
  const confirmed = confirmedByProbe({ ...report, absenceProbes: stated });
  assert.equal(confirmed.size, 0);
});

test("a report without probes is returned as it was", () => {
  const report = assessedWithDeclaration();
  assert.equal(withAbsenceProbes(report, undefined), report);
});

test("a probe that shows the feature offered blocks admission", () => {
  const record = CORE_RECORDS.find((r) => r.role === "client" && r.level === "must" && r.evidenceMethod === "exchange");
  assert.ok(record);
  const item = { caseId: "executed", requirement: record };
  const plan = buildAssessmentPlan({ roles: ["client"], cases: [item], records: [record] });
  const report = assessPlan({
    subject: { id: "app", version: "1", limits: [] },
    plan,
    results: [{ caseId: "executed", outcome: "pass", evidence: [{ source: "fixture", observation: "exact pass" }] }],
    suite: { name: "fixture suite", version: "1", dirty: false, revision: "a".repeat(40) },
  });
  const intake = {
    roles: ["client"] as const,
    specificationVersion: SPEC_SOURCE.revision,
    completeForm: true,
    accountabilityConfirmed: true,
    reportSubjectId: "app",
    reportSubjectVersion: "1",
    dco: true,
    reproductionVerified: true,
    suiteRevision: "a".repeat(40),
    corporateIdentityAttached: true,
    accessorLegalAttestationAttached: true,
  };
  const reasons = (r: typeof report) =>
    assessAdmissions(r, intake, { plan }).roles.flatMap(({ registered }) => registered.blockers.map(({ reason }) => reason));
  const offered = {
    ...report,
    absenceProbes: {
      owed: [],
      findings: [{ ...findingOf(probe({ freshness: {}, resource: "x" })), rules: [record.id] }],
    },
  };
  assert.ok(!reasons(report).some((text) => /absence probe/u.test(text)));
  assert.ok(reasons(offered).some((text) => /absence probe shows the product offers/u.test(text)));
});

test("a rule under an item with two probes is confirmed only when both passed", () => {
  const report = assessedWithDeclaration();
  const detail = probe({ resource: "x" }, 200, { label: "list" });
  const pass = withAbsenceProbes(report, [probe({ resource: "x" }), detail]);
  assert.ok(confirmedByProbe(pass).size > 0);
  const mixed = withAbsenceProbes(report, [probe({ resource: "x" }), probe({ resource: "x", freshness: [] })]);
  assert.equal(confirmedByProbe(mixed).size, 0);
});

test("a report carrying absence probes still validates against the assessment schema", async () => {
  const { readFileSync } = await import("node:fs");
  const { default: Ajv2020 } = await import("ajv/dist/2020.js");
  const validate = new Ajv2020({ allErrors: true, strict: true }).compile(
    JSON.parse(readFileSync(new URL("../schema/assessment-3.schema.json", import.meta.url), "utf8"))
  );
  const report = withAbsenceProbes(assessedWithDeclaration(), [
    probe({ resource: "x" }),
    {
      kind: "not-observable",
      items: ["core-231"],
      pics: "live-passthrough",
      coreLine: 231,
      productRef: "a.ts:1",
      reason: "internal",
    },
  ]);
  assert.ok(validate(JSON.parse(JSON.stringify(report))), JSON.stringify(validate.errors));
});
