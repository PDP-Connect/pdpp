// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// No report can say a duty was skipped, unsupported or not tested. Every path ends in one of
// Pass, Fail, Not applicable (with evidence) or Not verified (with a named input).

import assert from "node:assert/strict";
import { test } from "node:test";
import { stop } from "../src/harness/case-stop.ts";
import type { TokenLifecycleFamily } from "../src/harness/families/tokens.ts";
import type { FamilyAdapters } from "../src/harness/family.ts";
import type { ConformanceCase } from "../src/harness/runner.ts";
import { fail, makeContext, notRun, pass, runCase, runFamilyAssertions } from "../src/harness/runner.ts";
import { renderMarkdown } from "../src/report/markdown.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { CLAUSE_RESULTS } from "../src/report/requirements.ts";
import type { AssertionResult, CaseResult } from "../src/report/result.ts";
import { allApplicableMustsTestedAndPassed, buildReport } from "../src/report/result.ts";
import { reason } from "../src/report/verdict.ts";
import { CORE_ROLES } from "../src/requirements/catalog.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { ALL_CASES, runSuite } from "../src/suite.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { registeredFamilyCaseList } from "../src/tests/family-registry.ts";

import { legacyCounts } from "./legacy-record-kit.ts";

const FORBIDDEN_OUTCOME = /"(?:outcome|result|caseOutcome)":"(?:skip|unsupported|not-tested|partial|untestable)"/u;
const FORBIDDEN_MARKER = /\b(?:SKIP|UNSUPPORTED|NOT TESTED|SKIPPED|PARTIAL|UNTESTABLE)\b/u;
const UNRECOGNIZED_OUTCOME = /unrecognized outcome/u;
const UNKNOWN_SCOPE = /must be registered|unknown/u;
const ALLOWED = new Set(["pass", "warning", "fail", "inconclusive", "not-run", "error", "not-applicable", "uncovered"]);
const subject = { id: "fake adapter", version: "0", limits: [] };

const stub = (run: ConformanceCase["run"], appliesWhen?: ConformanceCase["appliesWhen"]): ConformanceCase => ({
  caseId: "AS-8/no-skip-probe",
  requirementId: "AS-8",
  assertion: "A probe.",
  ...(appliesWhen && { appliesWhen }),
  run,
});

test("every way a case can end without a verdict reads as a typed undecided outcome, never skip", async () => {
  const context = makeContext(new SelfTestAdapter(), []);
  const outcomes = await Promise.all([
    runCase(
      stub(() => Promise.resolve(notRun(reason.fixture("seeded-streams", "No fixture.")))),
      context
    ),
    runCase(
      stub(() => Promise.reject(stop.control("issueGrant", "no grant"))),
      context
    ),
    runCase(
      stub(() => Promise.reject(new Error("boom"))),
      context
    ),
    runCase(
      stub(
        () => Promise.resolve(pass()),
        () => false
      ),
      context
    ),
    runCase(
      stub(() => Promise.resolve(pass())),
      context
    ),
    runCase(
      stub(() => Promise.resolve(fail("The target refused."))),
      context
    ),
  ]);
  assert.deepEqual(
    outcomes.map(({ outcome }) => outcome),
    ["not-run", "not-run", "error", "not-run", "pass", "fail"]
  );
  for (const result of outcomes) {
    assert.ok(ALLOWED.has(result.outcome), result.outcome);
  }
});

test("a legacy report refuses an outcome outside the four", () => {
  for (const outcome of ["skip", "unsupported", "not-tested"]) {
    assert.throws(
      () =>
        buildReport({
          suite: { name: "t", version: "0" },
          target: { id: "t", version: "0", baseUrl: "http://127.0.0.1:1", roles: ["authorization-server"] },
          run: { startedAt: "", finishedAt: "", timestampsFixed: true },
          cases: [{ caseId: "AS-8/x", requirementId: "AS-8", outcome, assertion: "x" } as unknown as CaseResult],
        }),
      UNRECOGNIZED_OUTCOME,
      outcome
    );
  }
});

test("a full run of the self-test target contains no skip, unsupported, not-tested or partial result", async () => {
  const report = await runSuite(new SelfTestAdapter());
  assert.ok(!FORBIDDEN_OUTCOME.test(JSON.stringify(report)), "JSON report");
  for (const result of report.requirements) {
    assert.ok(ALLOWED.has(result.outcome) && ALLOWED.has(result.caseOutcome), result.requirement.id);
    assert.ok(
      result.cases.every(({ outcome }) => ALLOWED.has(outcome)),
      result.requirement.id
    );
  }
  assert.ok(!FORBIDDEN_MARKER.test(renderMarkdown(report)), "Markdown report");
  assert.deepEqual(
    [...CLAUSE_RESULTS].sort((a, b) => a.localeCompare(b)),
    ["error", "fail", "inconclusive", "not-applicable", "not-run", "pass", "uncovered", "warning"]
  );
  assert.ok(ALL_CASES.length > 0 && CLAUSE_MATRIX.length > 0);
});

test("an assessment against a fake adapter with only the token family has no unlisted outcome", async () => {
  const plan = buildAssessmentPlan({ roles: [...CORE_ROLES] });
  const adapter: { families: Partial<FamilyAdapters> } = {
    families: {
      tokens: {
        kind: "tokens",
        limits: [],
        metadataUrl: "http://127.0.0.1:1/.well-known/oauth-authorization-server",
        client: { id: "c", redirectUri: "http://127.0.0.1:1/cb", authentication: "public" },
        ordinaryDetail: {},
        introspect: async () => ({}),
        read: async () => new Response(null, { status: 500 }),
      } satisfies TokenLifecycleFamily,
    },
  };
  const planned = new Set(plan.cases.map(({ caseId }) => caseId));
  const results: AssertionResult[] = await Promise.all(
    registeredFamilyCaseList().map((testCase) => runFamilyAssertions(testCase, adapter))
  ).then((groups) => groups.flat().filter(({ caseId }) => planned.has(caseId)));
  const report = assessPlan({ subject, plan, results });
  assert.ok(
    report.records.every(
      (row) =>
        row.state !== "selected" ||
        ["pass", "warning", "fail", "inconclusive", "not-run", "error"].includes(row.verdict)
    )
  );
  // A Core record that states no duty of its own is reported Not tested with its reason (never as a result a
  // case produced); every other record must carry none of the forbidden outcomes.
  const notTested = report.records.filter((row) => row.state === "uncovered" && row.why === "no-duty");
  assert.ok(notTested.every((row) => row.state === "uncovered" && row.text.trim().length > 0));
  assert.ok(
    !FORBIDDEN_OUTCOME.test(
      JSON.stringify({ ...report, records: report.records.filter((r) => !notTested.includes(r)) })
    )
  );
  const counts = legacyCounts(report);
  assert.equal(
    counts.pass +
      counts.fail +
      counts.notApplicable +
      counts.notTested +
      counts.optional +
      counts.otherParty +
      counts.notVerified.suite +
      counts.notVerified.target,
    counts.inScope
  );
});

test("a registered case id under no requirement result is reported, not matched away by prefix", () => {
  const standalone = CLAUSE_MATRIX.find(
    ({ requirementIds, caseIds, role }) => requirementIds.length === 0 && caseIds.length > 0 && role.length === 1
  );
  assert.ok(standalone);
  const [caseId] = standalone.caseIds;
  assert.ok(caseId);
  const withClauseCase = buildReport({
    suite: { name: "t", version: "0" },
    target: { id: "t", version: "0", baseUrl: "http://127.0.0.1:1", roles: ["resource-server"] },
    run: { startedAt: "", finishedAt: "", timestampsFixed: true },
    cases: [],
    registeredCases: [{ caseId }],
  });
  assert.ok(withClauseCase.summary.unattributedMissingCaseIds.includes(caseId));
  assert.ok(!withClauseCase.requirements.some(({ missingCaseIds }) => missingCaseIds.includes(caseId)));
  // `AS-1/` is not a prefix of `AS-10/...`: the scope is compared whole.
  const as10 = ALL_CASES.find(({ requirementId }) => requirementId === "AS-10");
  assert.ok(as10);
  const report = buildReport({
    suite: { name: "t", version: "0" },
    target: { id: "t", version: "0", baseUrl: "http://127.0.0.1:1", roles: ["authorization-server"] },
    run: { startedAt: "", finishedAt: "", timestampsFixed: true },
    cases: [],
    registeredCases: [{ caseId: as10.caseId }],
  });
  assert.deepEqual(report.requirements.find(({ requirement }) => requirement.id === "AS-1")?.missingCaseIds, []);
  assert.ok(
    report.requirements.find(({ requirement }) => requirement.id === "AS-10")?.missingCaseIds.includes(as10.caseId)
  );
  assert.throws(
    () =>
      buildReport({
        suite: { name: "t", version: "0" },
        target: { id: "t", version: "0", baseUrl: "http://127.0.0.1:1", roles: ["authorization-server"] },
        run: { startedAt: "", finishedAt: "", timestampsFixed: true },
        cases: [],
        registeredCases: [{ caseId: "ZZ-99/never-registered" }],
      }),
    UNKNOWN_SCOPE
  );
});

test("a registered standalone case with no result blocks a complete pass beside otherwise complete evidence", () => {
  const complete = {
    wholeRun: true,
    registeredIds: new Set(["AS-10/ran"]),
    resultIds: ["AS-10/ran"],
    applicableMusts: [{ outcome: "pass" }],
    incompleteMustClauses: [],
    failedMustClauses: [],
    section9Scenarios: [{ assertions: [{ verdict: "pass" }, { verdict: "not-applicable" }] }],
    unattributedMissingCaseIds: [],
  };
  assert.equal(allApplicableMustsTestedAndPassed(complete), true);
  assert.equal(
    allApplicableMustsTestedAndPassed({ ...complete, unattributedMissingCaseIds: ["4.2-4/standalone-never-ran"] }),
    false
  );
});

test("the complete-pass gate itself requires every in-scope registered case to have a result or a disposition", () => {
  const complete = {
    wholeRun: true,
    registeredIds: new Set(["AS-10/ran", "AS-10/never-ran"]),
    resultIds: ["AS-10/ran"],
    applicableMusts: [{ outcome: "pass" }],
    incompleteMustClauses: [],
    failedMustClauses: [],
    section9Scenarios: [{ assertions: [{ verdict: "pass" }] }],
    unattributedMissingCaseIds: [],
  };
  // A registered case with no result and no disposition blocks the pass even when the caller's own lists are empty.
  assert.equal(allApplicableMustsTestedAndPassed(complete), false);
  // A case a numbered requirement claims is dispositioned there, so that requirement's outcome carries it.
  assert.equal(allApplicableMustsTestedAndPassed({ ...complete, attributedMissingCaseIds: ["AS-10/never-ran"] }), true);
  // A case of a role this run does not claim has no duty here.
  assert.equal(
    allApplicableMustsTestedAndPassed({ ...complete, inScope: (caseId: string) => caseId !== "AS-10/never-ran" }),
    true
  );
});
