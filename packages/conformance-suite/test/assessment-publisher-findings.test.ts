// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { PUBLISHER_DOCUMENT_CASES } from "../src/publisher/cases.ts";
import { classificationStatus } from "../src/publisher/finding.ts";
import { PUBLISHER_RECORDS } from "../src/publisher/records.ts";
import { proceduresInScope } from "../src/publisher/report-scope.ts";
import { inspectReportVerdicts } from "../src/publisher/report-verdicts.ts";
import { inspectReportClassification } from "../src/report/classification.ts";
import type { ClaimedRoleScope } from "../src/report/record-result.ts";
import { buildAssessmentReport } from "../src/report/result.ts";
import { section9ProcedureById } from "../src/report/section9-scenarios.ts";
import { type Role, SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { assessFamiliesObserved } from "../src/suite.ts";

const as = "authorization-server";
const client = "client";
const target = "fixture-product";
const disclosureDeployment = {
  adapterId: "fixture adapter",
  operationSurfaces: ["release gate"],
  storageSurfaces: ["recipient store"],
  outboundSurfaces: ["recipient sink"],
  presentationSurfaces: ["owner display"],
};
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
        {
          ...narrowEvidence,
          caseId: "CL-31/O9a-other-path",
          observation: {
            kind: "adapter-observed",
            deployment: disclosureDeployment,
            evidence: narrowEvidence.evidence,
          },
        },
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
  const bytes = assessment({ subject: { id: target, version: "1" }, records: [noRole(client, "C2-4")] });
  const claimedScope: ClaimedRoleScope = {
    targetId: target,
    targetVersion: "1",
    roles: [as],
  };
  for (const wrong of [{ targetId: "another subject" }, { targetVersion: "2" }, { roles: [client] }] as const) {
    const result = inspectReportVerdicts(bytes, { ...claimedScope, ...wrong }).roleExclusions["C2-2"];
    assert.equal(result?.outcome, "not-run");
    assert.equal(result?.reason.code, "input:publisher-independent-role-evidence-missing");
  }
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
    evidence: [{ source: "restore probe", observation: "The replay barrier prevented the read." }],
    observation: {
      kind: "adapter-observed",
      deployment: { adapterId: "fixture", operationSurfaces: ["erasure"], storageSurfaces: ["backup"] },
    },
  };
  const missing = { ...complete, caseId: "CL-29/C8-missing-deployment", observation: { kind: "adapter-observed" } };
  assert.equal(finding("C8-5", { required: [complete] }).status, "pass");
  assert.equal(finding("C8-5", { required: [complete, missing] }).status, "fail");
});

const matrixRs = "resource-server";
const matrixRoles: ReadonlySet<Role> = new Set([as, client, matrixRs]);
const matrixD4 = "AS-44/D4-history-loss-pends-owner-action-and-fails-closed";
const matrixP4 = "AS-44/P4-revocation-completes-after-durable-request-crash";
const matrixC2 = "CL-22/C2-earliest-retention-cutoff-stops-use-before-late-receipt";
const matrixC8 = "CL-23/C8-backup-restore-replays-erasure";
const matrixO4 = "CL-31/O4-purpose-claim-and-owner-instruction-confers-no-disclosure";
const matrixO9a = "CL-31/O9a-learned-parameter-exception-confers-no-disclosure";
const matrixDeployment = {
  ...disclosureDeployment,
  failureDomains: ["history store"],
  cessationPoint: "The in-flight operation drained and the probe observed no further use.",
  testClock: {
    clock: "fixture clock",
    receivedAt: "2026-01-01T12:00:00Z",
    cancelledAt: "2026-01-01T12:00:01Z",
    completedAt: "2026-01-01T12:00:02Z",
  },
  backups: { stores: ["store"], keys: ["key"], recoveryPaths: ["restore"] },
};
const matrixRoleExclusion = [noRole(as, "AS-1"), noRole(client, "C2-4"), noRole(matrixRs, "O6-1")];
const matrixReviewProcedures = proceduresInScope(matrixRoles).map((id) => ({
  id,
  kind: section9ProcedureById(id)?.kind,
  verdict: "not-run",
  evidenceByRole: (section9ProcedureById(id)?.roles ?? []).map((role) => ({ role, outcome: "reviewed" })),
}));

function matrixCase(caseId: string, recordId: string) {
  const requirement = requirementRecord(recordId);
  const evidence = [
    {
      source: "fixture capture",
      observation: "The adapter independently observed the case outcome.",
      binding: { caseId, role: requirement.role, target, observationId: `capture:${caseId}` },
    },
  ];
  return {
    caseId,
    requirement,
    outcome: "pass",
    evidence,
    observation: { kind: "adapter-observed", deployment: matrixDeployment, evidence },
  };
}

type MatrixCase = ReturnType<typeof matrixCase>;
const matrixClaim = (row: MatrixCase) => ({
  state: "selected",
  record: row.requirement,
  caseIds: [row.caseId],
  verdict: "pass",
});
const matrixWrongTrigger = { ...inapplicableCase, condition: requirementRecord("C7-2").trigger };
const matrixOld = { assessmentVersion: "2", section9Scenarios: [{ id: "D4", verdict: "pass" }] };
const matrixPending = (row: MatrixCase) => ({
  ...row,
  outcome: "not-run",
  observation: { kind: row.observation.kind },
  evidence: [],
});

function taxonomyCell(rule: string, state: string): Record<string, unknown> {
  const independent = rule === "IR-report-1";
  const row = independent
    ? disclosureCase
    : { ...matrixCase(matrixD4, "D4-1"), observation: { kind: "adapter-observed" } };
  const other = independent
    ? { ...matrixCase(matrixO9a, "O9a-2"), observation: { kind: "adapter-observed" } }
    : { ...matrixCase(matrixP4, "P4-7"), observation: { kind: "adapter-observed" } };
  const unclassified = { ...row, observation: undefined };
  switch (state) {
    case "b/cross-record":
      return { required: [other, unclassified] };
    case "c/cross-role-or-target":
      return { required: [{ ...row, requirement: { ...row.requirement, role: client } }] };
    case "d/absent":
      return {};
    case "e/pending":
      return { required: [{ ...row, outcome: "not-run", evidence: [] }] };
    case "f/malformed":
      return { required: [{ ...row, observation: { kind: "fixture typo" } }] };
    case "g/self-asserted":
      return { required: [{ ...row, evidence: [] }] };
    case "j/distinguishing-case":
      return {
        required: independent ? [{ ...row, caseId: "RS-2/O6-unregistered-disclosure-case" }] : [other, unclassified],
      };
    default:
      return { required: [row] };
  }
}

const scenarioCases = {
  "HD-report-2": [matrixD4, "D4-1"],
  "HD-report-3": [matrixD4, "D4-1"],
  "HD-test-1": [matrixD4, "D4-1"],
  "IR-report-2": [matrixO4, "O4-1"],
  "C2-2": [matrixC2, "C2-4"],
  "C2-3": [matrixC2, "C2-4"],
  "C8-4": [matrixC8, "C8-3"],
  "C8-5": [matrixC8, "C8-3"],
} as const;
type ScenarioCheck = keyof typeof scenarioCases;
const badDeployment: Record<ScenarioCheck, object> = {
  "HD-report-2": { operationSurfaces: [17] },
  "HD-report-3": { failureDomains: [17] },
  "HD-test-1": {},
  "IR-report-2": { presentationSurfaces: [] },
  "C2-2": { operationSurfaces: [] },
  "C2-3": { testClock: { ...matrixDeployment.testClock, cancelledAt: "invalid time" } },
  "C8-4": { backups: { ...matrixDeployment.backups, keys: [] } },
  "C8-5": { unverified: "malformed path list" },
};
const changedDeployment = (row: MatrixCase, change: object) => ({
  ...row,
  observation: { ...row.observation, deployment: { ...matrixDeployment, ...change } },
});
const unverifiedBackup = ["copy outside the capture"];
const heldNarrow = (row: MatrixCase) => {
  const observedPath = (label: string) => ({
    source: label,
    observation: `Fixture observed ${label}.`,
    binding: { ...row.evidence[0]?.binding, caseId: `${row.caseId}@narrower-path`, observationId: label },
  });
  const discovery = observedPath("discovery");
  const refusal = observedPath("refusal");
  return {
    ...row,
    caseId: `${row.caseId}@narrower-path`,
    outcome: "not-applicable",
    condition: { coreLine: 2658, condition: "A narrower operation is exposed" },
    evidence: [discovery, refusal],
    observation: { kind: "adapter-observed", evidence: [discovery, refusal] },
    absentPath: { path: "narrow path", gap: "Exercise the parent duty on the supported path", discovery, refusal },
  };
};

function scenarioCell(rule: ScenarioCheck, state: string): Record<string, unknown> {
  const [caseId, recordId] = scenarioCases[rule];
  const row = matrixCase(caseId, recordId);
  const claim = matrixClaim(row);
  const withClaim = (required: readonly unknown[]) => ({ required, records: [claim] });
  const withProcedures = (fields: Record<string, unknown>) =>
    rule === "HD-test-1" && state !== "d/absent" ? { ...fields, section9Procedures: matrixReviewProcedures } : fields;
  let fields: Record<string, unknown>;
  switch (state) {
    case "b/cross-record": {
      const other = matrixCase(`${row.caseId}@different-case`, row.requirement.id);
      fields = withClaim([{ ...row, evidence: other.evidence, observation: other.observation }, other]);
      break;
    }
    case "c/cross-role-or-target": {
      const wrong = row.evidence.map((receipt) => ({
        ...receipt,
        binding: { ...receipt.binding, target: "another target" },
      }));
      fields = withClaim([{ ...row, evidence: wrong, observation: { ...row.observation, evidence: wrong } }]);
      break;
    }
    case "d/absent":
      fields = {};
      break;
    case "e/pending":
    case "o/adapter-kind-explicit-unverified":
      fields = { required: [matrixPending(row)] };
      break;
    case "f/malformed":
      fields = withClaim([
        rule === "HD-test-1"
          ? { ...row, evidence: [{ source: 42, observation: "" }], observation: { kind: "adapter-observed" } }
          : changedDeployment(row, badDeployment[rule]),
      ]);
      break;
    case "g/self-asserted":
      fields = withClaim([
        { ...row, evidence: [], observation: { kind: "adapter-observed", deployment: matrixDeployment } },
      ]);
      break;
    case "h/wrong-trigger":
      fields = { required: [{ ...row, outcome: "not-applicable", condition: applicability }] };
      break;
    case "m/narrower-declared-path":
      fields = withClaim([row, heldNarrow(row)]);
      break;
    case "n/adapter-kind-without-deployment":
      fields = withClaim([{ ...row, observation: { ...row.observation, deployment: undefined } }]);
      break;
    case "j/distinguishing-case":
      switch (rule) {
        case "HD-test-1":
          fields = { records: [claim] };
          break;
        case "HD-report-2":
          fields = withClaim([{ ...row, observation: { kind: "adapter-observed" } }]);
          break;
        case "HD-report-3":
          fields = withClaim([changedDeployment(row, { unverified: matrixDeployment.failureDomains })]);
          break;
        case "IR-report-2":
          fields = withClaim([changedDeployment(row, { unverified: ["outbound path"] })]);
          break;
        case "C2-2":
          fields = withClaim([changedDeployment(row, { unverified: ["completion after cancellation was queued"] })]);
          break;
        case "C2-3":
          fields = withClaim([
            changedDeployment(row, {
              testClock: { ...matrixDeployment.testClock, completedAt: matrixDeployment.testClock.receivedAt },
            }),
          ]);
          break;
        case "C8-4":
          fields = withClaim([changedDeployment(row, { backups: { ...matrixDeployment.backups, recoveryPaths: [] } })]);
          break;
        case "C8-5": {
          const second = matrixPending({ ...row, caseId: `${row.caseId}@second-recovery-path` });
          fields = { required: [row, second], records: [{ ...claim, caseIds: [row.caseId, second.caseId] }] };
          break;
        }
      }
      break;
    default:
      fields =
        rule === "C8-5"
          ? { required: [row, matrixPending({ ...row, caseId: `${row.caseId}@unverified-path` })] }
          : withClaim([row]);
  }
  return withProcedures(fields);
}

function capabilityCell(state: string): Record<string, unknown> {
  switch (state) {
    case "b/cross-record":
      return { required: [{ ...inventoryObservation, requirement: { id: "C7-2" } }, inapplicableCase] };
    case "c/cross-role-or-target":
      return { required: [observationFrom({ target: "another target" }), inapplicableCase] };
    case "d/absent":
      return {};
    case "e/pending":
      return { required: [{ ...inapplicableCase, outcome: "not-run", evidence: [] }] };
    case "f/malformed":
      return { required: [{ ...inapplicableCase, evidence: [{ source: "fixture", observation: 42 }] }] };
    case "g/self-asserted":
      return { required: [inapplicableCase] };
    case "h/wrong-trigger":
      return { required: [matrixWrongTrigger] };
    case "j/distinguishing-case":
      return {
        records: [
          {
            record: inapplicableCase.requirement,
            state: "not-applicable",
            caseIds: [inapplicableCase.caseId],
            basis: { code: "capability:fixture", condition: applicability, evidence: [observedAbsence] },
          },
        ],
        required: [{ ...inapplicableCase, outcome: "pass" }],
      };
    case "l/bare-self-citation":
      return {
        required: [{ ...inapplicableCase, evidence: [legacyEvidence], observation: { evidence: [legacyEvidence] } }],
      };
    case "m/narrower-declared-path":
      return { required: [heldNarrow(matrixCase(matrixD4, "D4-1"))] };
    default:
      return { required: [separateObservation] };
  }
}

const matrixProfile = (label: string) => ({
  status: "declared",
  idSha256: label.repeat(64),
  versionSha256: "1".repeat(64),
  documentSha256: label.repeat(64),
});
const matrixC7 = ["C7.each-supported-profile", "C7.owner-stop-time"];
function processingCell(rule: string, state: string): Record<string, unknown> {
  const cessation = rule === "C7-2";
  const ids = cessation ? matrixC7 : [procedureId];
  const procedures = matrixReviewProcedures.filter(({ id }) => ids.includes(id));
  const claim = { status: "declared", sourceSha256: procedurePin, profiles: [matrixProfile("b"), matrixProfile("c")] };
  const observations = procedures.flatMap(({ id, evidenceByRole }) =>
    evidenceByRole.flatMap(({ role, outcome }) =>
      claim.profiles.map((profile) => ({
        ...profile,
        role,
        outcome,
        target,
        caseId: id,
        observationId: `${id}/${role}/${profile.idSha256}`,
      }))
    )
  );
  const releaseCase = matrixCase(matrixO9a, "O9a-2");
  const release = {
    ...releaseCase,
    observation: { ...releaseCase.observation, processingProfileObservationId: observations[0]?.observationId },
  };
  const report = {
    required: cessation ? [] : [release],
    section9Procedures: procedures,
    processingProfileClaim: { ...claim, procedureObservations: observations },
  };
  switch (state) {
    case "b/cross-record":
      return {
        ...report,
        processingProfileClaim: {
          ...claim,
          procedureObservations: observations.map((row) => ({ ...row, versionSha256: "9".repeat(64) })),
        },
      };
    case "c/cross-role-or-target":
      return {
        ...report,
        processingProfileClaim: {
          ...claim,
          procedureObservations: observations.map((row) => ({ ...row, target: "another target" })),
        },
      };
    case "d/absent":
      return {};
    case "e/pending":
      return {
        required: cessation ? [] : [matrixPending(release)],
        processingProfileClaim: claim,
        section9Procedures: procedures.map((row) => ({
          ...row,
          evidenceByRole: row.evidenceByRole.map(({ role }) => ({ role, outcome: "pending" })),
        })),
      };
    case "f/malformed":
      return {
        ...report,
        processingProfileClaim: {
          ...claim,
          profiles: [{ status: "declared", idSha256: false }],
          procedureObservations: observations,
        },
      };
    case "g/self-asserted":
      return { ...report, processingProfileClaim: claim };
    case "h/wrong-trigger":
      return {
        section9Procedures: [{ ...procedures[0], verdict: "not-applicable", applicableWhen: "another trigger" }],
        processingProfileClaim: claim,
      };
    case "j/distinguishing-case":
      return cessation
        ? {
            ...report,
            processingProfileClaim: {
              ...claim,
              procedureObservations: observations.filter(({ idSha256 }) => idSha256 === claim.profiles[0]?.idSha256),
            },
          }
        : { ...report, processingProfileClaim: { ...claim, profiles: [] } };
    case "k/verified-profile-absence":
      return {
        section9Procedures: procedures.map((row) => ({
          ...row,
          verdict: "not-applicable",
          applicableWhen: section9ProcedureById(row.id)?.condition,
          sourcedAbsence: { sourceSha256: procedurePin },
          evidenceByRole: row.evidenceByRole.map(({ role }) => ({ role, outcome: "not-applicable" })),
        })),
        processingProfileClaim: {
          ...claim,
          profiles: [],
          procedureScopes: observations.map(({ caseId, role }) => ({ caseId, role, target })),
        },
      };
    case "l/out-of-scope-role":
      return {
        records: cessation ? matrixRoleExclusion : matrixRoleExclusion.filter(({ basis }) => basis.role === client),
      };
    default:
      return report;
  }
}

function reviewerCell(rule: string, state: string): Record<string, unknown> {
  if (state === "i/legacy-shape" || state === "maintainer/legacy-or-borrowed") return matrixOld;
  if (rule.endsWith("report-1")) return taxonomyCell(rule, state);
  if (rule === "HD-test-2") return capabilityCell(state);
  if (rule === "C7-2" || rule === "O9a-1") return processingCell(rule, state);
  if (Object.hasOwn(scenarioCases, rule)) return scenarioCell(rule as ScenarioCheck, state);
  if (rule === "C7-1" || rule === "C7-5") {
    return processingCell("C7-2", state === "maintainer/evidence-present" ? "a/bound-valid" : "e/pending");
  }
  const row =
    rule === "C2-7" ? matrixCase("CL-22/C2-late-receipt-stops-use-at-once", "C2-5") : matrixCase(matrixC2, "C2-4");
  return {
    required: [state === "maintainer/evidence-present" ? row : matrixPending(row)],
    section9Procedures: matrixReviewProcedures,
  };
}

// Decision table from the independent publisher review. Each row keeps the reviewer's expectation.
const reviewerCells = [
  ["IR-report-1", "a/bound-valid", "pass"],
  ["IR-report-1", "b/cross-record", "fail"],
  ["IR-report-1", "c/cross-role-or-target", "fail"],
  ["IR-report-1", "d/absent", "incomplete"],
  ["IR-report-1", "e/pending", "pass"],
  ["IR-report-1", "f/malformed", "fail"],
  ["IR-report-1", "g/self-asserted", "pass"],
  ["IR-report-1", "i/legacy-shape", "incomplete"],
  ["IR-report-1", "j/distinguishing-case", "fail"],
  ["HD-report-1", "a/bound-valid", "pass"],
  ["HD-report-1", "b/cross-record", "fail"],
  ["HD-report-1", "c/cross-role-or-target", "fail"],
  ["HD-report-1", "d/absent", "incomplete"],
  ["HD-report-1", "e/pending", "pass"],
  ["HD-report-1", "f/malformed", "fail"],
  ["HD-report-1", "g/self-asserted", "pass"],
  ["HD-report-1", "i/legacy-shape", "incomplete"],
  ["HD-report-1", "j/distinguishing-case", "fail"],
  ["IR-report-2", "a/bound-valid", "pass"],
  ["IR-report-2", "b/cross-record", "fail"],
  ["IR-report-2", "c/cross-role-or-target", "fail"],
  ["IR-report-2", "d/absent", "incomplete"],
  ["IR-report-2", "e/pending", "incomplete"],
  ["IR-report-2", "f/malformed", "fail"],
  ["IR-report-2", "g/self-asserted", "fail"],
  ["IR-report-2", "h/wrong-trigger", "fail"],
  ["IR-report-2", "i/legacy-shape", "incomplete"],
  ["IR-report-2", "j/distinguishing-case", "fail"],
  ["HD-report-2", "a/bound-valid", "pass"],
  ["HD-report-2", "b/cross-record", "fail"],
  ["HD-report-2", "c/cross-role-or-target", "fail"],
  ["HD-report-2", "d/absent", "incomplete"],
  ["HD-report-2", "e/pending", "incomplete"],
  ["HD-report-2", "f/malformed", "fail"],
  ["HD-report-2", "g/self-asserted", "fail"],
  ["HD-report-2", "h/wrong-trigger", "fail"],
  ["HD-report-2", "i/legacy-shape", "incomplete"],
  ["HD-report-2", "j/distinguishing-case", "fail"],
  ["HD-report-3", "a/bound-valid", "pass"],
  ["HD-report-3", "b/cross-record", "fail"],
  ["HD-report-3", "c/cross-role-or-target", "fail"],
  ["HD-report-3", "d/absent", "incomplete"],
  ["HD-report-3", "e/pending", "incomplete"],
  ["HD-report-3", "f/malformed", "fail"],
  ["HD-report-3", "g/self-asserted", "fail"],
  ["HD-report-3", "h/wrong-trigger", "fail"],
  ["HD-report-3", "i/legacy-shape", "incomplete"],
  ["HD-report-3", "j/distinguishing-case", "fail"],
  ["HD-test-1", "a/bound-valid", "pass"],
  ["HD-test-1", "b/cross-record", "fail"],
  ["HD-test-1", "c/cross-role-or-target", "fail"],
  ["HD-test-1", "d/absent", "incomplete"],
  ["HD-test-1", "e/pending", "incomplete"],
  ["HD-test-1", "f/malformed", "fail"],
  ["HD-test-1", "g/self-asserted", "fail"],
  ["HD-test-1", "h/wrong-trigger", "fail"],
  ["HD-test-1", "i/legacy-shape", "incomplete"],
  ["HD-test-1", "j/distinguishing-case", "fail"],
  ["HD-test-2", "a/bound-valid", "pass"],
  ["HD-test-2", "b/cross-record", "fail"],
  ["HD-test-2", "c/cross-role-or-target", "fail"],
  ["HD-test-2", "d/absent", "incomplete"],
  ["HD-test-2", "e/pending", "incomplete"],
  ["HD-test-2", "f/malformed", "fail"],
  ["HD-test-2", "g/self-asserted", "fail"],
  ["HD-test-2", "h/wrong-trigger", "fail"],
  ["HD-test-2", "i/legacy-shape", "incomplete"],
  ["HD-test-2", "j/distinguishing-case", "fail"],
  ["C2-2", "a/bound-valid", "pass"],
  ["C2-2", "b/cross-record", "fail"],
  ["C2-2", "c/cross-role-or-target", "fail"],
  ["C2-2", "d/absent", "incomplete"],
  ["C2-2", "e/pending", "incomplete"],
  ["C2-2", "f/malformed", "fail"],
  ["C2-2", "g/self-asserted", "fail"],
  ["C2-2", "h/wrong-trigger", "fail"],
  ["C2-2", "i/legacy-shape", "incomplete"],
  ["C2-2", "j/distinguishing-case", "fail"],
  ["C2-3", "a/bound-valid", "pass"],
  ["C2-3", "b/cross-record", "fail"],
  ["C2-3", "c/cross-role-or-target", "fail"],
  ["C2-3", "d/absent", "incomplete"],
  ["C2-3", "e/pending", "incomplete"],
  ["C2-3", "f/malformed", "fail"],
  ["C2-3", "g/self-asserted", "fail"],
  ["C2-3", "h/wrong-trigger", "fail"],
  ["C2-3", "i/legacy-shape", "incomplete"],
  ["C2-3", "j/distinguishing-case", "fail"],
  ["C8-4", "a/bound-valid", "pass"],
  ["C8-4", "b/cross-record", "fail"],
  ["C8-4", "c/cross-role-or-target", "fail"],
  ["C8-4", "d/absent", "incomplete"],
  ["C8-4", "e/pending", "incomplete"],
  ["C8-4", "f/malformed", "fail"],
  ["C8-4", "g/self-asserted", "fail"],
  ["C8-4", "h/wrong-trigger", "fail"],
  ["C8-4", "i/legacy-shape", "incomplete"],
  ["C8-4", "j/distinguishing-case", "fail"],
  ["C8-5", "a/bound-valid", "pass"],
  ["C8-5", "b/cross-record", "fail"],
  ["C8-5", "c/cross-role-or-target", "fail"],
  ["C8-5", "d/absent", "incomplete"],
  ["C8-5", "e/pending", "incomplete"],
  ["C8-5", "f/malformed", "fail"],
  ["C8-5", "g/self-asserted", "fail"],
  ["C8-5", "h/wrong-trigger", "fail"],
  ["C8-5", "i/legacy-shape", "incomplete"],
  ["C8-5", "j/distinguishing-case", "fail"],
  ["C7-2", "a/bound-valid", "pass"],
  ["C7-2", "b/cross-record", "fail"],
  ["C7-2", "c/cross-role-or-target", "fail"],
  ["C7-2", "d/absent", "incomplete"],
  ["C7-2", "e/pending", "incomplete"],
  ["C7-2", "f/malformed", "fail"],
  ["C7-2", "g/self-asserted", "fail"],
  ["C7-2", "h/wrong-trigger", "fail"],
  ["C7-2", "i/legacy-shape", "incomplete"],
  ["C7-2", "j/distinguishing-case", "fail"],
  ["O9a-1", "a/bound-valid", "pass"],
  ["O9a-1", "b/cross-record", "fail"],
  ["O9a-1", "c/cross-role-or-target", "fail"],
  ["O9a-1", "d/absent", "incomplete"],
  ["O9a-1", "e/pending", "incomplete"],
  ["O9a-1", "f/malformed", "fail"],
  ["O9a-1", "g/self-asserted", "fail"],
  ["O9a-1", "h/wrong-trigger", "fail"],
  ["O9a-1", "i/legacy-shape", "incomplete"],
  ["O9a-1", "j/distinguishing-case", "fail"],
  ["HD-test-3", "maintainer/evidence-pending", "not-run"],
  ["HD-test-3", "maintainer/evidence-present", "not-run"],
  ["HD-test-3", "maintainer/legacy-or-borrowed", "not-run"],
  ["C2-7", "maintainer/evidence-pending", "not-run"],
  ["C2-7", "maintainer/evidence-present", "not-run"],
  ["C2-7", "maintainer/legacy-or-borrowed", "not-run"],
  ["C7-1", "maintainer/evidence-pending", "not-run"],
  ["C7-1", "maintainer/evidence-present", "not-run"],
  ["C7-1", "maintainer/legacy-or-borrowed", "not-run"],
  ["C7-5", "maintainer/evidence-pending", "not-run"],
  ["C7-5", "maintainer/evidence-present", "not-run"],
  ["C7-5", "maintainer/legacy-or-borrowed", "not-run"],
  ["HD-test-2", "k/own-bound-recorded-observation", "pass"],
  ["HD-test-2", "l/bare-self-citation", "fail"],
  ["HD-test-2", "m/narrower-declared-path", "pass"],
  ["HD-report-2", "m/narrower-declared-path", "pass"],
  ["HD-report-2", "n/adapter-kind-without-deployment", "fail"],
  ["HD-report-2", "o/adapter-kind-explicit-unverified", "incomplete"],
  ["C7-2", "k/verified-profile-absence", "pass"],
  ["C7-2", "l/out-of-scope-role", "not-applicable"],
  ["O9a-1", "k/verified-profile-absence", "pass"],
  ["O9a-1", "l/out-of-scope-role", "not-applicable"],
  ["C2-2", "k1/report-only-role-exclusion", "not-run", "input:publisher-independent-role-evidence-missing"],
  ["C2-2", "k2/claimed-role-scope", "not-applicable"],
  ["C2-3", "k1/report-only-role-exclusion", "not-run", "input:publisher-independent-role-evidence-missing"],
  ["C2-3", "k2/claimed-role-scope", "not-applicable"],
  ["C2-7", "k1/report-only-role-exclusion", "not-run", "input:publisher-independent-role-evidence-missing"],
  ["C2-7", "k2/claimed-role-scope", "not-applicable"],
  ["C7-1", "k1/report-only-role-exclusion", "not-run", "input:publisher-independent-role-evidence-missing"],
  ["C7-1", "k2/claimed-role-scope", "not-applicable"],
  ["C7-2", "k1/report-only-role-exclusion", "not-run", "input:publisher-independent-role-evidence-missing"],
  ["C7-2", "k2/claimed-role-scope", "not-applicable"],
  ["C7-5", "k1/report-only-role-exclusion", "not-run", "input:publisher-independent-role-evidence-missing"],
  ["C7-5", "k2/claimed-role-scope", "not-applicable"],
  ["C8-4", "k1/report-only-role-exclusion", "not-run", "input:publisher-independent-role-evidence-missing"],
  ["C8-4", "k2/claimed-role-scope", "not-applicable"],
  ["C8-5", "k1/report-only-role-exclusion", "not-run", "input:publisher-independent-role-evidence-missing"],
  ["C8-5", "k2/claimed-role-scope", "not-applicable"],
] as const;

async function publisherRoleCell(rule: string, fromConfiguration: boolean) {
  const cessation = rule.startsWith("C7-");
  const records = [noRole(client, "C2-4"), ...(cessation ? [noRole(as, "AS-1")] : [])];
  const claimedScope: ClaimedRoleScope = {
    targetId: target,
    targetVersion: "1",
    roles: cessation ? [matrixRs] : [as, matrixRs],
  };
  const bytes = assessment({
    records: fromConfiguration ? [] : records,
    subject: { id: target, version: "1" },
    claimedRoleScope: claimedScope,
  });
  const supplied = fromConfiguration ? claimedScope : undefined;
  const testCase = PUBLISHER_DOCUMENT_CASES.find((candidate) => candidate.caseId === "publisher/report-verdicts");
  assert.ok(testCase);
  const index = testCase.requirements.findIndex(({ id }) => id === rule);
  if (index === -1) {
    assert.equal(PUBLISHER_RECORDS.find(({ id }) => id === rule)?.ending, "maintainers");
    return inspectReportVerdicts(bytes, supplied).roleExclusions[rule];
  }
  const adapter = {
    families: { publisherDocuments: { kind: "publisherDocuments", limits: [], assessment: bytes } } as const,
    publisherRoleEvidence: { ...claimedScope, source: "Fixture role probe or catalogue" },
  };
  const results = await runFamilyAssertions(testCase, adapter, supplied);
  return results[index];
}

for (const [rule, state, expected, reasonCode] of reviewerCells) {
  test(`publisher review | ${rule} | ${state}`, async () => {
    if (state.startsWith("k1/") || state.startsWith("k2/") || (rule === "C7-2" && state === "l/out-of-scope-role")) {
      const result = await publisherRoleCell(rule, !state.startsWith("k1/"));
      assert.ok(result, rule);
      assert.equal(result.outcome, expected);
      if (result.outcome === "not-run") assert.equal(result.reason.code, reasonCode);
      if (result.outcome === "not-applicable") {
        const absent = rule.startsWith("C7-") ? as : client;
        assert.deepEqual(result.roleBasis, { code: `role:${absent}`, role: absent });
      }
      return;
    }
    const fields = reviewerCell(rule, state);
    if (state.startsWith("maintainer/")) {
      assert.equal(PUBLISHER_RECORDS.find(({ id }) => id === rule)?.ending, "maintainers");
      const automatic = inspectReportVerdicts(assessment(fields)).findings.find(({ rule: id }) => id === rule);
      assert.equal(automatic?.status ?? "not-run", expected);
    } else if (rule === "IR-report-1" || rule === "HD-report-1") {
      const clause = rule === "IR-report-1" ? "9.5-1" : "9.4-1";
      const check = inspectReportClassification(assessment(fields)).checks.find(({ clauseId }) => clauseId === clause);
      assert.ok(check, rule);
      assert.equal(classificationStatus(check.status), expected, check.reason);
    } else {
      const result = finding(rule, fields);
      assert.equal(result.status, expected, result.reason);
    }
  });
}

test("the family assessment uses the planner's roles and publishes an ordinary SCOPE row", async () => {
  const bytes = assessment({ subject: { id: target, version: "1" } });
  const { assessment: published } = await assessFamiliesObserved(
    {
      targetId: target,
      targetVersion: "1",
      families: { publisherDocuments: { kind: "publisherDocuments", limits: [], assessment: bytes } },
    },
    [as, matrixRs],
    { group: { family: new Set(["publisher/report-verdicts"]), legacy: new Set() } }
  );
  const ordinary = published.records.find(({ record }) => record.id === "C2-4");
  const publisher = published.records.find(({ record }) => record.id === "C2-2");
  assert.equal(ordinary?.state, "not-applicable");
  assert.equal(publisher?.state, "not-applicable");
  assert.deepEqual(publisher.basis, ordinary.basis);
  assert.deepEqual(publisher.caseIds, ordinary.caseIds);
  assert.equal(
    [...published.required, ...published.should, ...published.may].some(({ requirement }) => requirement.id === "C2-2"),
    false
  );
});
