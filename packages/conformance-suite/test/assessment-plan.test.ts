// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import type { FamilyAdapters } from "../src/harness/family.ts";
import { assertionId, familyPlanItems, runFamilyAssertions } from "../src/harness/runner.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionResult, SignedStatement } from "../src/report/result.ts";
import { CORE_ROLES } from "../src/requirements/catalog.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";

const SUITE_CASE = /suite case/iu;
const ARTIFACT = /artifact/iu;
const DUPLICATE_DUTY = /Duplicate requirement record ID/u;
const WRONG_ROLE = /asserts the wrong role/u;
const subject = { id: "fake adapter", version: "0", limits: [] };
const inScopeRoles = [...CORE_ROLES];
const claimed = (role: (typeof CORE_ROLES)[number]) => CORE_RECORDS.filter((record) => record.role === role);

// A family adapter that supplies nothing the token cases need: every case reports a named missing input.
const emptyTokens = {
  kind: "tokens",
  limits: [],
  metadataUrl: "http://127.0.0.1:1/.well-known/oauth-authorization-server",
  client: { id: "c", redirectUri: "http://127.0.0.1:1/cb", authentication: "public" },
  ordinaryDetail: {},
  introspect: async () => ({}),
  read: async () => new Response(null, { status: 500 }),
} satisfies TokenLifecycleFamily;
const adapter: { families: Partial<FamilyAdapters> } = { families: { tokens: emptyTokens } };

test("a plan gives every in-scope record exactly one outcome and the counts add up", async () => {
  const plan = buildAssessmentPlan({ roles: inScopeRoles });
  const inScope = CORE_RECORDS.filter((record) => inScopeRoles.some((role) => role === record.role));
  assert.equal(plan.entries.length, inScope.length);
  assert.equal(new Set(plan.entries.map(({ record }) => record.id)).size, inScope.length);
  assert.equal(plan.outOfScope.length, CORE_RECORDS.length - inScope.length);

  const planned = new Set(plan.cases.map(({ caseId }) => caseId));
  const results: AssertionResult[] = (
    await Promise.all(
      registeredFamilyCaseList().map(async (testCase) => {
        const [first] = testCase.requirements;
        if (!(first && planned.has(assertionId(testCase, first)))) {
          return [];
        }
        return await runFamilyAssertions(testCase, adapter);
      })
    )
  ).flat();
  assert.equal(results.length, planned.size);
  const report = assessPlan({ subject, plan, results });
  assert.equal(report.records.length, inScope.length);
  const { counts } = report;
  assert.equal(counts.inScope, inScope.length);
  assert.equal(counts.outOfScope, CORE_RECORDS.length - inScope.length);
  assert.equal(
    counts.pass + counts.fail + counts.notApplicable + counts.notVerified.suite + counts.notVerified.target,
    counts.inScope
  );
  assert.equal(report.exitCode, 2);
});

test("a record with no case is Not verified for a suite gap, and a signed-statement record gets a slot", () => {
  const plan = buildAssessmentPlan({ roles: inScopeRoles });
  const tokenIds = new Set(TOKEN_LIFECYCLE_CASES.flatMap(({ requirements }) => requirements.map(({ id }) => id)));
  const gap = plan.entries.find(({ kind }) => kind === "gap");
  assert.ok(gap && gap.kind === "gap");
  assert.equal(gap.cause, "suite");
  assert.match(gap.missingInput, SUITE_CASE);
  assert.ok(!tokenIds.has(gap.record.id));
  for (const entry of plan.entries) {
    if (tokenIds.has(entry.record.id)) {
      assert.equal(entry.kind, "cases", entry.record.id);
    }
    if (entry.record.evidenceMethod === "signed-statement" && !tokenIds.has(entry.record.id)) {
      assert.equal(entry.kind, "statement-slot", entry.record.id);
    }
  }
});

test("a record with several cases takes the worst outcome of its cases", () => {
  const [first] = TOKEN_LIFECYCLE_CASES;
  assert.ok(first);
  const [firstRecord] = first.requirements;
  assert.ok(firstRecord);
  const second = { ...first, caseId: `${firstRecord.id}/second-case` };
  const plan = buildAssessmentPlan({
    roles: ["authorization-server"],
    cases: [...familyPlanItems(first), ...familyPlanItems(second)],
  });
  const entry = plan.entries.find(({ record }) => record.id === firstRecord.id);
  assert.ok(entry && entry.kind === "cases");
  assert.equal(entry.cases.length, 2);
  const evidence = [{ source: "s", observation: "o" }] as const;
  const report = assessPlan({
    subject,
    plan,
    results: [
      { caseId: first.caseId, outcome: "pass", evidence },
      { caseId: second.caseId, outcome: "fail", detail: "d", evidence },
    ],
  });
  assert.equal(report.records.find(({ record }) => record.id === firstRecord.id)?.outcome, "fail");
  assert.equal(report.exitCode, 1);
});

test("roles the subject does not claim are out of scope, and external actors need their artifact", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  assert.ok(plan.entries.every(({ record }) => record.role === "resource-server"));
  assert.equal(plan.entries.length + plan.outOfScope.length, CORE_RECORDS.length);

  const noArtifact = buildAssessmentPlan({ roles: ["source-declaration"] });
  assert.ok(noArtifact.entries.length > 0);
  for (const entry of noArtifact.entries) {
    assert.equal(entry.kind, "gap");
    assert.ok(entry.kind === "gap" && entry.cause === "target" && ARTIFACT.test(entry.missingInput));
  }
  const supplied = buildAssessmentPlan({ roles: ["source-declaration"], artifacts: ["source-declaration"] });
  assert.ok(
    supplied.entries.every(
      (entry) =>
        (entry.kind === "gap" && entry.cause === "suite") || entry.kind === "statement-slot" || entry.kind === "cases"
    )
  );
});

test("a signed statement is counted as attested but does not score a record", () => {
  const plan = buildAssessmentPlan({ roles: inScopeRoles });
  const slot = plan.entries.find(({ kind }) => kind === "statement-slot");
  assert.ok(slot);
  const statement: SignedStatement = {
    kind: "self-signed",
    requirementIds: [slot.record.id],
    signer: "operator",
    statement: "We comply.",
    signature: "sig",
  };
  const report = assessPlan({ subject, plan, results: [], signedStatements: [statement] });
  const row = report.records.find(({ record }) => record.id === slot.record.id);
  assert.equal(row?.outcome, "not-verified");
  assert.equal(report.counts.attested, 1);
  assert.equal(claimed("client").length > 0, true);
});

test("a duplicate duty ID cannot produce multiple plan rows", () => {
  const [record] = CORE_RECORDS;
  assert.ok(record);
  assert.throws(
    () => buildAssessmentPlan({ roles: [record.role], records: [record, record], cases: [] }),
    DUPLICATE_DUTY
  );
});

test("the duty plan refuses a case bound to a different role for the same ID", () => {
  const [first] = TOKEN_LIFECYCLE_CASES;
  assert.ok(first);
  const [item] = familyPlanItems(first);
  assert.ok(item);
  const role = item.requirement.role === "resource-server" ? "authorization-server" : "resource-server";
  assert.throws(
    () =>
      buildAssessmentPlan({
        roles: [...CORE_ROLES],
        cases: [{ ...item, requirement: { ...item.requirement, role } }],
      }),
    WRONG_ROLE
  );
});
