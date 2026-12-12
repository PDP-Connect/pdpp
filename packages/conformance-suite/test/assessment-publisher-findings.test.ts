// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { classificationStatus } from "../src/publisher/finding.ts";
import { proceduresInScope } from "../src/publisher/report-scope.ts";
import { inspectReportVerdicts } from "../src/publisher/report-verdicts.ts";
import { inspectReportClassification } from "../src/report/classification.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { section9ProcedureById } from "../src/report/section9-scenarios.ts";
import { type Role, SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";

const as = "authorization-server";
const client = "client";
const target = "fixture-product";
const noRole = (role: string, id: string) => ({
  record: { id },
  state: "not-applicable",
  basis: { code: `role:${role}`, role },
});
const assessment = (fields: Record<string, unknown>) =>
  Buffer.from(
    JSON.stringify({ assessmentVersion: "3", spec: SPEC_SOURCE, subject: { id: target }, records: [], ...fields })
  );
const finding = (rule: string, fields: Record<string, unknown>) => {
  const result = inspectReportVerdicts(assessment(fields)).findings.find((entry) => entry.rule === rule);
  assert.ok(result, rule);
  return result;
};

test("HD-test-1 leaves a pending mandatory review incomplete", () => {
  const procedures = proceduresInScope(new Set([as])).map((id) => ({
    id,
    verdict: "not-run",
    evidenceByRole: [{ role: as, outcome: "pending" }],
  }));
  const records = [noRole(client, "C2-4"), noRole("resource-server", "O6-1")];
  const result = finding("HD-test-1", {
    records,
    section9Procedures: procedures,
  });
  assert.equal(result.status, "incomplete");
  assert.ok(result.reason.includes("P3.owner-disposition-terms/authorization-server"), result.reason);
  const reviewed = procedures.map((row) => ({ ...row, evidenceByRole: [{ role: as, outcome: "reviewed" }] }));
  assert.equal(finding("HD-test-1", { records, section9Procedures: reviewed }).status, "pass");
});

test("C7-2 requires both procedures and every named role", () => {
  const pin = "a".repeat(64);
  const claim = {
    status: "declared",
    sourceSha256: pin,
    profiles: [],
    procedureScopes: [
      { caseId: "C7.each-supported-profile", role: as, target },
      { caseId: "C7.each-supported-profile", role: client, target },
      { caseId: "C7.owner-stop-time", role: as, target },
    ],
  };
  const protocol = {
    id: "C7.each-supported-profile",
    verdict: "not-applicable",
    applicableWhen: section9ProcedureById("C7.each-supported-profile")?.condition,
    sourcedAbsence: { sourceSha256: pin },
    evidenceByRole: [{ role: as, outcome: "not-applicable" }],
  };
  const owner = { ...protocol, id: "C7.owner-stop-time" };
  for (const [section9Procedures, missing] of [
    [[protocol], "C7.owner-stop-time"],
    [[protocol, owner], "C7.each-supported-profile/client"],
  ] as const) {
    const result = finding("C7-2", { section9Procedures, processingProfileClaim: claim });
    assert.equal(result.status, "incomplete");
    assert.ok(result.reason.includes(missing), result.reason);
  }
  const complete = {
    ...protocol,
    evidenceByRole: [...protocol.evidenceByRole, { role: client, outcome: "not-applicable" }],
  };
  assert.equal(
    finding("C7-2", { section9Procedures: [complete, owner], processingProfileClaim: claim }).status,
    "pass"
  );
  const pending = [complete, owner].map((row) => ({
    id: row.id,
    verdict: "not-run",
    evidenceByRole: row.evidenceByRole.map(({ role }) => ({ role, outcome: "pending" })),
  }));
  const claimedProfile = finding("C7-2", {
    section9Procedures: pending,
    processingProfileClaim: {
      ...claim,
      profiles: [{ status: "declared", idSha256: pin, versionSha256: pin, documentSha256: pin }],
    },
  });
  assert.equal(claimedProfile.status, "incomplete");
  assert.ok(
    claimedProfile.reason.includes("procedure-evidence-bound-to-each-supported-profile"),
    claimedProfile.reason
  );
});

test("HD-report-3 counts an adapter-observed case with no deployment", () => {
  const caseId = "AS-44/D4-history-loss";
  const result = finding("HD-report-3", {
    required: [{ caseId, outcome: "pass", observation: { kind: "adapter-observed" } }],
  });
  assert.equal(result.status, "fail");
  assert.ok(result.reason.includes(caseId), result.reason);
});

test("legacy report findings are incomplete even when one observed row names its deployment", () => {
  const bytes = Buffer.from(
    JSON.stringify({
      section9Scenarios: [
        {
          id: "D4",
          assertions: [
            {
              id: "observed-with-domain",
              kind: "adapter-observed",
              verdict: "pass",
              observation: { deployment: { failureDomains: ["store"] } },
            },
            { id: "observed-without-deployment", kind: "adapter-observed", verdict: "pass" },
          ],
        },
      ],
    })
  );
  const { findings } = inspectReportVerdicts(bytes);
  assert.equal(findings.find(({ rule }) => rule === "HD-report-3")?.status, "incomplete");
  assert.equal(findings.length, 11);
  assert.ok(findings.every(({ status, reason }) => status === "incomplete" && reason === "unsupported report shape"));
  const { checks } = inspectReportClassification(bytes);
  assert.deepEqual(
    checks.map(({ status }) => classificationStatus(status)),
    ["incomplete", "incomplete"]
  );
  assert.ok(checks.every(({ status, reason }) => status === "incomplete" && reason === "unsupported report shape"));
  for (const shape of [{ kind: "migrated-legacy-assessment" }, { assessmentVersion: "2", records: [] }]) {
    const unsupported = Buffer.from(JSON.stringify(shape));
    assert.ok(inspectReportVerdicts(unsupported).findings.every(({ status }) => status === "incomplete"));
    assert.ok(
      inspectReportClassification(unsupported).checks.every(
        ({ status, reason }) => status === "incomplete" && reason === "unsupported report shape"
      )
    );
  }
});

test("HD-report-2 and IR-report-2 count observed passes without deployment", () => {
  const result = {
    required: [
      { caseId: "AS-44/D4-history-loss", outcome: "pass", observation: { kind: "adapter-observed" } },
      {
        caseId: "RS-2/O6-fresh-owner-grant-uses-own-recipient",
        outcome: "pass",
        observation: { kind: "adapter-observed" },
      },
    ],
  };
  assert.equal(finding("HD-report-2", result).status, "fail");
  assert.equal(finding("IR-report-2", result).status, "fail");
});

const applicability = requirementRecord("O9a-2").trigger;
const observedAbsence = {
  source: "fixture inventory",
  observation: "No registered processing profiles are supported.",
  binding: { recordId: "O9a-2", role: client as Role, target, observationId: "inventory-observation" },
};
const inapplicableCase = {
  caseId: "CL-31/O9a-learned-parameters",
  requirement: { id: "O9a-2" },
  outcome: "not-applicable",
  condition: applicability,
  evidence: [observedAbsence],
};
const inventoryObservation = {
  caseId: "inventory",
  requirement: inapplicableCase.requirement,
  outcome: "pass",
  evidence: [observedAbsence],
};

const disclosureCase = {
  caseId: "RS-2/O6-fresh-owner-grant-uses-own-recipient",
  requirement: { id: "O6-1" },
  outcome: "pass",
  observation: { kind: "protocol-visible" },
  evidence: [{ source: "case exchange", observation: "The request used the owner's recipient." }],
};
const procedureId = "O9a.supported-profile";
const procedurePin = "a".repeat(64);
const waivedProcedure = {
  id: procedureId,
  verdict: "not-applicable",
  applicableWhen: section9ProcedureById(procedureId)?.condition,
  sourcedAbsence: { sourceSha256: procedurePin },
  evidenceByRole: [{ role: client, outcome: "not-applicable" }],
};
const procedureScope = { caseId: procedureId, role: client as Role, target };
const inventoryFor = (scope: Partial<typeof procedureScope>) => ({
  status: "declared",
  sourceSha256: procedurePin,
  profiles: [],
  procedureScopes: [{ ...procedureScope, ...scope }],
});
const legacyEvidence = { source: observedAbsence.source, observation: observedAbsence.observation };
const observationFrom = (binding: Partial<typeof observedAbsence.binding>) => ({
  ...inventoryObservation,
  evidence: [{ ...observedAbsence, binding: { ...observedAbsence.binding, ...binding } }],
});
const separateObservation = {
  ...inapplicableCase,
  observation: { kind: "protocol-visible", evidence: [observedAbsence] },
};
const caseBoundObservation = {
  ...observedAbsence,
  binding: { caseId: inventoryObservation.caseId, role: client, target, observationId: "inventory-observation" },
};
const discovery = { ...observedAbsence, binding: { ...observedAbsence.binding, observationId: "discovery" } };
const refusal = {
  ...observedAbsence,
  source: "fixture refusal",
  observation: "The operation was refused.",
  binding: { ...observedAbsence.binding, observationId: "refusal" },
};
const narrowPath = {
  ...inapplicableCase,
  condition: { coreLine: 2694, condition: "A narrower path exercised by this case" },
  absentPath: { path: "fixture path", gap: "Observe the other paths", discovery, refusal },
};
const narrowEvidence = { ...inventoryObservation, evidence: [discovery, refusal] };
const declaredPass = { record: inapplicableCase.requirement, state: "selected", verdict: "pass" };

for (const [rule, state, expected, fields] of [
  [
    "HD-test-2",
    "independent evidence bound to the record, role and target",
    "pass",
    { required: [inventoryObservation, inapplicableCase] },
  ],
  [
    "HD-test-2",
    "independent evidence bound to the deciding case",
    "pass",
    {
      required: [
        { ...inventoryObservation, evidence: [caseBoundObservation] },
        { ...inapplicableCase, evidence: [caseBoundObservation] },
      ],
    },
  ],
  ["HD-test-2", "case's independently recorded evidence", "pass", { required: [separateObservation] }],
  [
    "HD-test-2",
    "evidence borrowed from another record",
    "fail",
    { required: [{ ...inventoryObservation, requirement: { id: "C7-2" } }, inapplicableCase] },
  ],
  [
    "HD-test-2",
    "self-listed discovery and refusal",
    "fail",
    { required: [{ ...inapplicableCase, absentPath: { discovery: observedAbsence, refusal: observedAbsence } }] },
  ],
  ["HD-test-2", "verdict citation alone", "fail", { required: [inapplicableCase] }],
  ["HD-test-2", "evidence for another role", "fail", { required: [observationFrom({ role: as }), inapplicableCase] }],
  [
    "HD-test-2",
    "evidence for another target",
    "fail",
    { required: [observationFrom({ target: "other-product" }), inapplicableCase] },
  ],
  [
    "HD-test-2",
    "evidence naming another observation",
    "fail",
    { required: [observationFrom({ observationId: "other-observation" }), inapplicableCase] },
  ],
  [
    "HD-test-2",
    "older evidence without binding",
    "incomplete",
    { required: [{ ...inapplicableCase, evidence: [legacyEvidence] }] },
  ],
  ["HD-test-2", "narrower path with bound discovery and refusal", "pass", { required: [narrowEvidence, narrowPath] }],
  ["HD-test-2", "narrower path with self-listed discovery and refusal", "fail", { required: [narrowPath] }],
  [
    "HD-test-2",
    "another record's Core trigger",
    "fail",
    { required: [inventoryObservation, { ...inapplicableCase, condition: requirementRecord("C7-2").trigger }] },
  ],
  [
    "HD-test-2",
    "older report shape",
    "incomplete",
    { assessmentVersion: "2", required: [inventoryObservation, inapplicableCase] },
  ],
  ["IR-report-2", "observed disclosure", "pass", { required: [disclosureCase] }],
  [
    "IR-report-2",
    "not-run disclosure with context evidence",
    "incomplete",
    { required: [{ ...disclosureCase, outcome: "not-run" }] },
  ],
  ["IR-report-2", "pending disclosure", "incomplete", { required: [{ ...disclosureCase, outcome: "pending" }] }],
  ["IR-report-2", "disclosure with no evidence", "incomplete", { required: [{ ...disclosureCase, evidence: [] }] }],
  [
    "IR-report-2",
    "disclosure with no observation kind",
    "incomplete",
    { required: [{ ...disclosureCase, observation: undefined }] },
  ],
  [
    "IR-report-2",
    "disclosure with malformed evidence",
    "incomplete",
    { required: [{ ...disclosureCase, evidence: [{ source: "fixture" }] }] },
  ],
  [
    "IR-report-2",
    "disclosure procedure with a pending role",
    "incomplete",
    {
      required: [disclosureCase],
      section9Procedures: [
        { ...waivedProcedure, verdict: "not-run", evidenceByRole: [{ role: client, outcome: "pending" }] },
      ],
    },
  ],
  [
    "IR-report-2",
    "narrower path beside a deciding pass",
    "pass",
    {
      records: [declaredPass],
      required: [
        { ...narrowEvidence, caseId: "CL-31/O9a-other-path", observation: { kind: "protocol-visible" } },
        narrowPath,
      ],
    },
  ],
  [
    "O9a-1",
    "inventory scope binds the procedure, role and target",
    "pass",
    { section9Procedures: [waivedProcedure], processingProfileClaim: inventoryFor({}) },
  ],
  [
    "O9a-1",
    "inventory scope names another procedure",
    "incomplete",
    { section9Procedures: [waivedProcedure], processingProfileClaim: inventoryFor({ caseId: "C7.owner-stop-time" }) },
  ],
  [
    "O9a-1",
    "inventory scope names another role",
    "incomplete",
    { section9Procedures: [waivedProcedure], processingProfileClaim: inventoryFor({ role: as }) },
  ],
  [
    "O9a-1",
    "inventory scope names another target",
    "incomplete",
    { section9Procedures: [waivedProcedure], processingProfileClaim: inventoryFor({ target: "other-product" }) },
  ],
] as const) {
  test(`${rule} / ${state} / ${expected}`, () => {
    const result = finding(rule, fields);
    assert.equal(result.status, expected, result.reason);
  });
}

test("the assessment writer carries observation bindings and the independent inventory scope", () => {
  assert.ok(applicability.kind !== "unconditional");
  const plan = [{ caseId: inapplicableCase.caseId, requirement: requirementRecord("O9a-2") }];
  const page = buildAssessmentReport({
    subject: { id: target, limits: [], version: "1" },
    plan,
    results: [
      {
        caseId: inapplicableCase.caseId,
        condition: applicability,
        outcome: "not-applicable",
        evidence: [observedAbsence],
        observation: { kind: "protocol-visible", evidence: [observedAbsence] },
      },
    ],
    processingSupport: { source: "fixture inventory", profiles: [], procedureScopes: [procedureScope] },
  });
  const fields = JSON.parse(JSON.stringify(page));
  assert.equal(finding("HD-test-2", fields).status, "pass");
  assert.equal(finding("O9a-1", fields).status, "pass");
});

test("O9a-1 uses O9a alone even when O9 has a broken outcome", () => {
  const result = finding("O9a-1", {
    required: [
      { caseId: "CL-29/O9-non-identifiability", outcome: "not-applicable" },
      inventoryObservation,
      inapplicableCase,
    ],
  });
  assert.equal(result.status, "pass");
  assert.equal(
    finding("O9a-1", { required: [{ caseId: "CL-29/O9-non-identifiability", outcome: "pass" }] }).status,
    "incomplete"
  );
});

test("a pending procedure label alone is incomplete classification evidence", () => {
  const id = "P3.owner-disposition-terms";
  const kind = section9ProcedureById(id)?.kind;
  const check = (outcome: string) =>
    inspectReportClassification(
      assessment({ section9Procedures: [{ id, kind, evidenceByRole: [{ role: as, outcome }] }] })
    ).checks[0];
  assert.equal(check("pending")?.status, "no-case-outcome-in-scope");
  assert.equal(check("reviewed")?.status, "pass");
});

test("a role exclusion names a catalog record of its own role", () => {
  const forged = finding("C2-2", { records: [noRole(client, "AS-1")] });
  assert.equal(forged.status, "incomplete");
  const excluded = finding("C2-2", { records: [noRole(client, "C2-4")] });
  assert.equal(excluded.status, "not-applicable");
  assert.deepEqual(excluded.condition, {
    coreLine: 2678,
    condition: "The client receives it at q no later than w plus the stop-use bound",
  });
  assert.ok(excluded.reason.includes("C2-4"), excluded.reason);
});

test("HD-test-1 leaves a procedure waived without its assessment inventory incomplete", () => {
  const pin = "a".repeat(64);
  const id = "C7.owner-stop-time";
  const section9Procedures = proceduresInScope(new Set([as])).map((procedure) => ({
    id: procedure,
    verdict: procedure === id ? "not-applicable" : "not-run",
    evidenceByRole: [{ role: as, outcome: procedure === id ? "not-applicable" : "reviewed" }],
    ...(procedure === id && {
      applicableWhen: section9ProcedureById(id)?.condition,
      sourcedAbsence: { sourceSha256: pin },
    }),
  }));
  const fields = { records: [noRole(client, "C2-4"), noRole("resource-server", "O6-1")], section9Procedures };
  assert.equal(finding("HD-test-1", fields).status, "incomplete");
  const claim = { status: "declared", sourceSha256: pin, profiles: [] };
  assert.equal(finding("HD-test-1", { ...fields, processingProfileClaim: claim }).status, "incomplete");
  assert.equal(
    finding("HD-test-1", {
      ...fields,
      processingProfileClaim: {
        ...claim,
        procedureScopes: [{ caseId: id, role: as, target }],
      },
    }).status,
    "pass"
  );
});

test("HD-test-2 checks capability record evidence against the cited trigger and observations", () => {
  const record = {
    record: { id: "O9a-2" },
    state: "not-applicable",
    basis: { code: "capability:test", condition: applicability, evidence: [observedAbsence] },
  };
  assert.equal(finding("HD-test-2", { records: [record] }).status, "fail");
  assert.equal(finding("HD-test-2", { records: [record], required: [inventoryObservation] }).status, "pass");
  const forged = { ...record, basis: { ...record.basis, condition: requirementRecord("C7-2").trigger } };
  assert.equal(finding("HD-test-2", { records: [forged], required: [inventoryObservation] }).status, "fail");
});

test("C8-5 includes an observed backup pass with missing deployment", () => {
  const complete = {
    caseId: "CL-29/C8-observed-backup",
    outcome: "pass",
    observation: {
      kind: "adapter-observed",
      deployment: { adapterId: "fixture", operationSurfaces: ["erasure"], storageSurfaces: ["backup"] },
    },
  };
  const missing = { ...complete, caseId: "CL-29/C8-missing-deployment", observation: { kind: "adapter-observed" } };
  assert.equal(finding("C8-5", { required: [complete] }).status, "pass");
  assert.equal(finding("C8-5", { required: [complete, missing] }).status, "fail");
});
