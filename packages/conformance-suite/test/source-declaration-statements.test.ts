// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { familyPlanItems } from "../src/harness/runner.ts";
import { assessAdmissions } from "../src/report/admissions.ts";
import { renderAssessmentText } from "../src/report/assessment-text.ts";
import { ed25519Verifier, screenAttestations, statementPayload, subjectSha256 } from "../src/report/attestation.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { SPEC_SOURCE } from "../src/requirements/catalog.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { SOURCE_ARTIFACT_CASES } from "../src/source/family.ts";
import { registeredFamilyCases } from "../src/tests/family-registry.ts";
import { legacyRecord, selectedRow } from "./legacy-record-kit.ts";

function byCodeUnit(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

const expected = [
  { id: "5.R868-1", line: 868, reason: "separate members by construction" },
  { id: "S12-predicate-based-grant-scoping-3", line: 2890, reason: "design preference" },
  { id: "S12-predicate-based-grant-scoping-4", line: 2890, reason: "no lexical rule" },
] as const;
const ids = expected.map(({ id }) => id);
const subject = { id: "source-fixture", version: "1", limits: [] };
const records = ids.map(requirementRecord);
const sourceRole = ["source-declaration"] as const;

function sourceReport() {
  const plan = buildAssessmentPlan({ roles: sourceRole, artifacts: sourceRole, records, cases: [] });
  return { plan, report: assessPlan({ subject, plan, results: [] }) };
}

const keys = generateKeyPairSync("ed25519");
const pins = { party: { id: subject.id }, artifactSha256: ["a".repeat(64)], configSha256: "b".repeat(64) };
const context = {
  now: new Date("2026-12-01T00:00:00Z"),
  subject: pins,
  verifier: ed25519Verifier(
    { "Fixture maker": keys.publicKey.export({ type: "spki", format: "pem" }).toString() },
    undefined,
    { "Fixture maker": subject.id }
  ),
  revokedStatementSha256: new Set<string>(),
};

function signed(requirementIds: readonly string[], checksum = subjectSha256(pins)) {
  const fields = {
    kind: "self-signed" as const,
    signer: "Fixture maker",
    requirementIds,
    statement: "Our declaration implements the three stated source design duties.",
    subjectSha256: checksum,
    issuedAt: "2026-11-01T00:00:00Z",
    expiresAt: "2027-11-01T00:00:00Z",
  };
  return {
    ...fields,
    signature: sign(null, Buffer.from(statementPayload(fields)), keys.privateKey).toString("base64"),
  };
}

test("the three statement-only source Core records plan and render as signed-statement slots", () => {
  const { plan, report } = sourceReport();
  assert.deepEqual(
    plan.entries.map(({ kind }) => kind),
    ids.map(() => "statement-slot")
  );
  assert.equal(plan.cases.length, 0);
  const slots = new Set<string>(ids);
  assert.ok(!registeredFamilyCases().some(({ requirement }) => slots.has(requirement.id)));
  const rendered = renderAssessmentText(report);
  for (const { id, line, reason } of expected) {
    const row = report.records.find(({ record }) => record.id === id);
    assert.ok(selectedRow(row).reasons.some(({ code }) => code.startsWith("input:statement-list")));
    assert.equal(legacyRecord(row).cause, "target");
    assert.notEqual(legacyRecord(row).outcome, "pass");
    const label = `Needs the implementer's signed statement · ${id} · Core line ${line}\n`;
    const start = rendered.indexOf(label);
    assert.ok(start >= 0, id);
    const block = rendered
      .slice(start + label.length)
      .split("\n")
      .slice(0, 2)
      .join("\n");
    assert.ok(block.includes(requirementRecord(id).text), id);
    assert.ok(block.includes(reason), id);
  }
});

test("the source slots close for the assessed subject, not another subject or an executable failure", () => {
  const basic = sourceReport();
  const hard = SOURCE_ARTIFACT_CASES.find(({ requirements }) => requirements.some(({ id }) => id === "4.6-3"));
  assert.ok(hard);
  const hardItems = familyPlanItems(hard);
  const [hardItem] = hardItems;
  assert.ok(hardItem);
  const plan = buildAssessmentPlan({
    roles: sourceRole,
    artifacts: sourceRole,
    records: [...records, hardItem.requirement],
    cases: hardItems,
  });
  const report = assessPlan({
    subject,
    plan,
    results: [
      {
        caseId: hardItem.caseId,
        outcome: "fail",
        detail: "Fixture observed an invalid primary key declaration",
        evidence: [{ source: "fixture", observation: "A key member has the wrong type" }],
      },
    ],
  });
  const screened = screenAttestations(report, [signed([...ids, hardItem.requirement.id])], context);
  assert.deepEqual(
    screened.slots.map(({ requirementId }) => requirementId).sort(byCodeUnit),
    [...ids].sort(byCodeUnit)
  );
  assert.ok(screened.slots.every(({ label }) => label === "Attested, not reviewed"));
  assert.equal(screened.accepted[0]?.refusedSlots[0]?.reason, "executable-observation-required");
  assert.deepEqual(screened.report.records, report.records);
  assert.deepEqual(screened.report.counts, report.counts);
  assert.equal(screened.report.exitCode, 1);
  const rendered = renderAssessmentText({ ...screened.report, slots: screened.slots });
  for (const { id, line } of expected) {
    assert.ok(rendered.includes(`Attested, not reviewed · ${id} · Core line ${line}\n`));
  }
  const wrong = screenAttestations(basic.report, [signed(ids, "c".repeat(64))], context);
  assert.equal(wrong.slots.length, 0);
  assert.ok(wrong.refused[0]?.refusals.some(({ reason }) => reason === "wrong-subject"));
});

test("admission lists missing source statements as pending without making the SHOULD required", () => {
  const { plan, report } = sourceReport();
  const decision = assessAdmissions(
    report,
    { roles: sourceRole, specificationVersion: SPEC_SOURCE.revision },
    { plan }
  );
  const [source] = decision.roles;
  assert.ok(source && "pendingStatements" in source);
  assert.ok(Array.isArray(source.pendingStatements));
  assert.deepEqual([...source.pendingStatements].sort(byCodeUnit), [...ids].sort(byCodeUnit));
  const pending = source.registered.blockers.find(({ reason }) => reason.startsWith("Pending, not failed"));
  assert.deepEqual(
    [...(pending?.requirementIds ?? [])].sort(byCodeUnit),
    ids.filter((id) => id !== "S12-predicate-based-grant-scoping-3").sort(byCodeUnit)
  );
});
