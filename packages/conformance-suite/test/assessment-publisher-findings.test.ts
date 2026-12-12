// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectReportVerdicts } from "../src/publisher/report-verdicts.ts";
import { proceduresInScope } from "../src/publisher/report-scope.ts";
import { inspectReportClassification } from "../src/report/classification.ts";
import { section9ProcedureById } from "../src/report/section9-scenarios.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";

const as = "authorization-server";
const client = "client";
const noRole = (role: string) => ({ state: "not-applicable", basis: { code: `role:${role}`, role } });
const assessment = (fields: Record<string, unknown>) =>
  Buffer.from(JSON.stringify({ assessmentVersion: "3", spec: SPEC_SOURCE, records: [], ...fields }));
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
  const records = [noRole(client), noRole("resource-server")];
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
  const claim = { status: "declared", sourceSha256: pin, profiles: [] };
  const protocol = {
    id: "C7.each-supported-profile",
    verdict: "not-applicable",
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

test("O9a-1 uses O9a alone even when O9 has a broken outcome", () => {
  const result = finding("O9a-1", {
    required: [
      { caseId: "CL-29/O9-non-identifiability", outcome: "not-applicable" },
      {
        caseId: "CL-31/O9a-learned-parameters",
        outcome: "not-applicable",
        condition: {
          coreLine: 2707,
          condition: "a supported registered profile can supply valid processing authority",
        },
        evidence: [{ source: "fixture inventory", observation: "No registered processing profiles are supported." }],
      },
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
