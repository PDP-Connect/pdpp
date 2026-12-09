// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import { type AnswerAttributionReceipt, ProductAnswer } from "../src/harness/product-answer.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { AssessmentPlan, PlannedRecord } from "../src/report/plan.ts";
import { legacyAssertionResults } from "../src/report/plan.ts";
import type { AssessedAssertion, AssertionPlanItem } from "../src/report/result.ts";
import { assessRecords } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { judgeRefusals, reviewFrom } from "../src/tests/authorization-family-support.ts";

const noCall = async (): Promise<never> => {
  throw new Error("This fixture never contacts a target, opens a review, or provisions a grant.");
};

const inertTarget: TargetAdapter = {
  targetId: "inert-refusal",
  targetVersion: "1",
  baseUrl: "https://example.invalid",
  roles: ["authorization-server"],
  capabilities: {
    incrementalSync: false, ownerTokens: false, separatedDeployment: false,
    selfExport: false, singleUseGrants: false, views: false,
  },
  setup: noCall,
  teardown: noCall,
  issueGrant: noCall,
  revokeGrant: noCall,
  ownerToken: noCall,
};

const validPublic: AnswerAttributionReceipt = {
  request: { kind: "valid" },
  translation: { kind: "direct" },
  errorCode: "invalid_request",
};

function runRecordedRefusal(requirementId: string, action: () => Promise<never>) {
  return runCase({
    caseId: `${requirementId}/inert-recorded-refusal`,
    requirementId,
    assertion: "Attribute this already observed refusal.",
    run: action,
  }, makeContext(inertTarget, []));
}

test("the real runner fails the proven acceptance duty and protects the dependent", async () => {
  const answer = () => { throw new ProductAnswer("authorization.submit", { status: 400, attribution: validPublic }); };
  const own = await runRecordedRefusal("AS-1", answer);
  assert.equal(own.outcome, "fail");
  const dependent = await runRecordedRefusal("AS-2c", answer);
  assert.equal(dependent.outcome, "not-run");
  assert.equal(dependent.reason?.code, "blocked-by:AS-1");
  assert.equal(dependent.violation?.recordId, "AS-1");
});

test("a permitted bound refusal is not a Fail, and a transient or unbound answer proves no duty failed", async () => {
  const allowed = await runRecordedRefusal("AS-2c", async () => {
    throw new ProductAnswer("authorization.request-review", {
      status: 403,
      attribution: {
        request: { kind: "owner-dependent", when: "owner-dependent" },
        translation: { kind: "direct" },
        interaction: "after",
        errorCode: "access_denied",
        refusalForm: "required",
      },
    });
  });
  assert.equal(allowed.outcome, "not-run");
  assert.equal(allowed.reason?.code, "fixture:owner-eligible-state");
  const transient = await runRecordedRefusal("AS-1", async () => {
    throw new ProductAnswer("authorization.submit", { status: 503, attribution: validPublic });
  });
  assert.equal(transient.outcome, "inconclusive");
  assert.equal(transient.reason?.code, "rerun");
  const unbound = await runRecordedRefusal("AS-1", async () => {
    throw new ProductAnswer("authorization.submit", { status: 400 });
  });
  assert.equal(unbound.outcome, "not-run");
  assert.equal(unbound.reason?.code, "product-answered:authorization.submit");
});

test("an already observed public review refusal is attributed without opening a review", async () => {
  const family: Pick<AuthorizationFamily, "client" | "review"> = {
    client: { id: "unused-inert-client", redirectUri: "urn:fixture:unused-return" },
    review: noCall,
  };
  const outcome = await runRecordedRefusal("AS-1", async () => {
    await reviewFrom(family, new Response(null, { status: 400 }), undefined, validPublic);
    return noCall();
  });
  assert.equal(outcome.outcome, "fail");
});

test("a positive control's bound refusal blocks rather than deciding the associated probe", () => {
  const result = judgeRefusals({
    controlsAccepted: [false],
    controlsRefusedPublic: [true],
    probesAccepted: [false],
    probesRefused: [true],
    probesUnanswered: [false],
  }, [0], "inert bound observation", undefined, new Map());
  assert.equal(result.outcome, "not-run");
  assert.equal(result.outcome === "not-run" ? result.reason.code : null, "blocked-by:AS-1");
});

function planned(recordId: string, caseId: string, legacy?: string) {
  const record = requirementRecord(recordId);
  assert.ok(record);
  const item: AssertionPlanItem = { caseId, requirement: record, ...(legacy ? { legacy: { caseId: legacy } } : {}) };
  const entry: PlannedRecord = { kind: "cases", record, cases: [item] };
  return { entry, item };
}

test("the report folds a real blocker violation before resolving its dependent", () => {
  const own = planned("AS-1", "acceptance");
  const other = planned("AS-2c", "dependent");
  const evidence = [
    { source: "inert receipt", observation: "The valid public request was refused." },
  ] as const;
  const results = new Map<string, AssessedAssertion>([
    [own.item.caseId, { ...own.item, outcome: "pass", evidence: [{ source: "inert receipt", observation: "Another observation passed." }] }],
    [other.item.caseId, {
      ...other.item, outcome: "not-run", reason: reason.blockedBy("AS-1", "Needs the acceptance duty."),
      violation: { recordId: "AS-1", detail: "A valid public request was refused.", evidence },
    }],
  ]);
  const rows = assessRecords([own.entry, other.entry], results, []);
  const blocker = rows.find(({ record }) => record.id === "AS-1");
  const dependent = rows.find(({ record }) => record.id === "AS-2c");
  assert.ok(blocker?.state === "selected" && dependent?.state === "selected");
  assert.equal(blocker.verdict, "fail");
  assert.equal(blocker.violations?.[0]?.caseId, "dependent");
  assert.deepEqual(blocker.violations?.[0]?.evidence, evidence);
  assert.equal(dependent.verdict, "not-run");
  assert.equal(dependent.reasons[0]?.code, "blocked-by:AS-1");
});

test("the legacy bridge keeps the original stop reason for the assessment", async () => {
  const run = await runRecordedRefusal("AS-1", async () => {
    throw new ProductAnswer("authorization.submit", { status: 503 });
  });
  const scoped = planned("AS-1", "translated-run", run.caseId);
  const plan: AssessmentPlan = { cases: [scoped.item], entries: [scoped.entry], outOfScope: [] };
  const [row] = legacyAssertionResults(plan, [run]);
  assert.equal(row?.outcome, "inconclusive");
  assert.equal(row?.outcome === "inconclusive" ? row.reason.code : null, "rerun");
});
