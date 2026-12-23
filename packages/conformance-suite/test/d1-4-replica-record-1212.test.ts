// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// D1-4 is the D1 stale-replica variant (Core 2685): a stale replica holds an advance election and is queried after the
// originally scheduled time. It applies only where a replica exists (Core 1820), so the stale-replica case decides it. A
// deployment that declares no replica, with metadata that names none, reads Not applicable for D1-4, never a pass.

import assert from "node:assert/strict";
import { test } from "node:test";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import type { CaseResult } from "../src/report/result.ts";
import { capabilityAbsent } from "../src/tests/lifecycle-case.ts";
import { staleReplicaOnlyVerdict } from "../src/tests/lifecycle-ordering.ts";

const RECORD = "D1-4";
const CASE = "AS-44/D1-4-stale-replica-returns-authoritative-instruction-or-unavailable";
const subject = { id: "fake adapter", version: "0", limits: [] };
const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
const deployment = {
  capabilities: { "lifecycle-replica": { supported: false, source: "packages/server/src/pdpp/replica.ts:1 keeps no history copy." } },
} as never;
const declaredAbsentPath = {
  path: "replica or failover of the authorization history",
  discovery: { source: "https://as.example/.well-known/oauth-authorization-server", observation: "The AS metadata document names no replica or failover endpoint." },
  refusal: { source: "packages/server/src/pdpp/replica.ts:1", observation: "Declared, not observable." },
};

function result(verdict: object): CaseResult {
  return { caseId: CASE, assertion: "x", evidence: [], ...verdict, byRecord: { [RECORD]: verdict } } as never;
}

test("D1-4 is planned from its own stale-replica case, which cites no other record", () => {
  const items = plan.cases.filter(({ requirement }) => requirement.id === RECORD);
  assert.deepEqual(
    items.map(({ caseId }) => caseId),
    [`${CASE}@${RECORD}`]
  );
});

test("D1-4: a declared-absent replica with no advertised endpoint reads Not applicable", () => {
  const absence = capabilityAbsent(deployment, "lifecycle-replica", declaredAbsentPath);
  assert.ok(absence?.outcome === "not-applicable");
  const verdict = staleReplicaOnlyVerdict(absence);
  assert.ok(verdict.outcome === "not-applicable");
  const rowCondition = plan.cases.find(({ requirement }) => requirement.id === RECORD)?.requirement.trigger;
  assert.equal(rowCondition?.kind, "core-condition");
  assert.equal(verdict.applicability?.condition?.coreLine, 2685);
  const legacy = legacyAssertionResults(plan, [result(verdict)]).filter(({ caseId }) => caseId === `${CASE}@${RECORD}`);
  assert.equal(legacy.length, 1);
  assert.ok(legacy[0]?.outcome === "not-applicable" && !legacy[0].absentPath, JSON.stringify(legacy[0]));
  const report = assessPlan({ subject, plan, results: legacy });
  const row = report.records.find(({ record }) => record.id === RECORD);
  assert.equal(row?.state, "not-applicable", JSON.stringify(row));
});

test("D1-4: a replica that serves the old election fails", () => {
  const verdict = { outcome: "fail", detail: "The stale replica exposed an obsolete or inferred erasure instruction." };
  const legacy = legacyAssertionResults(plan, [result(verdict)]).filter(({ caseId }) => caseId === `${CASE}@${RECORD}`);
  const report = assessPlan({ subject, plan, results: legacy });
  const row = report.records.find(({ record }) => record.id === RECORD);
  assert.ok(row?.state === "selected" && row.verdict === "fail", JSON.stringify(row));
});
