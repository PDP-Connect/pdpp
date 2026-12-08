// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// Authorization-server clauses that were `partial` in the clause matrix and now have a judgement that covers their whole
// text. Each closed clause is checked three ways: the matrix no longer marks it partial for the authorization server,
// the case the matrix cites is the one that judges it, and that case passes a clean target and fails the seeded fault
// that breaks the part the clause previously left unjudged.

import assert from "node:assert/strict";
import { it } from "node:test";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { clauseById, isPartialFor } from "../src/requirements/matrix.ts";
import { ReferenceTargetAdapter } from "../src/targets/reference-adapter.ts";
import type { Defect } from "../src/targets/reference-server.ts";
import { DECLARATION_ADMISSION_CASES } from "../src/tests/declaration-admission.ts";

interface ClosedClause {
  readonly caseId: string;
  readonly clauseId: string;
  readonly fault: Defect;
}

const CLOSED_CLAUSES: readonly ClosedClause[] = [
  {
    clauseId: "5.5-7",
    caseId: "AS-22/invalid-declaration-locale-refused",
    fault: "accept-unchecked-localized-positions",
  },
];

async function runDeclarationCase(caseId: string, defects: readonly Defect[]) {
  const testCase = DECLARATION_ADMISSION_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, `No declaration admission case ${caseId}`);
  const adapter = new ReferenceTargetAdapter(undefined, new Set(defects));
  const { streams } = await adapter.setup();
  try {
    return await runCase(testCase, makeContext(adapter, streams));
  } finally {
    await adapter.teardown();
  }
}

for (const { clauseId, caseId, fault } of CLOSED_CLAUSES) {
  it(`${clauseId} is judged in full for the authorization server by ${caseId}`, () => {
    const clause = clauseById(clauseId);
    assert.ok(clause, clauseId);
    assert.equal(isPartialFor(clause, "authorization-server"), false, `${clauseId} is still partial`);
    assert.ok(clause.caseIds.includes(caseId), `${clauseId} is not cited by ${caseId}`);
  });

  it(`${caseId} passes a clean target for ${clauseId}`, async () => {
    const result = await runDeclarationCase(caseId, []);
    assert.equal(result.outcome, "pass", result.detail ?? "(no detail)");
  });

  it(`${caseId} fails the seeded fault "${fault}" that ${clauseId} would otherwise hide`, async () => {
    const result = await runDeclarationCase(caseId, [fault]);
    assert.equal(result.outcome, "fail", result.detail ?? "(no detail)");
    assert.ok(result.detail && result.detail.length > 0, "a failure with no detail is not reviewable evidence");
  });
}
