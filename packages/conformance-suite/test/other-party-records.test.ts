// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// A hosted client service's report says whose each duty is: its own, the app's that holds the data, or none.
//
// Protected risk: a declaration hides an observed failure, or a duty of the app is counted as the service's pass.
// Other party is neither Pass nor Not applicable, is counted on its own, cites the Core lines and the declaration, and
// never replaces an outcome a case observed.

import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAssessmentMarkdown } from "../src/report/assessment-markdown.ts";
import { renderAssessmentText } from "../src/report/assessment-text.ts";
import { assessmentView } from "../src/report/assessment-view.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import type { AssertionEvidence, AssertionResult } from "../src/report/result.ts";
import { isScopedPass } from "../src/report/result.ts";
import { reason as typedReason } from "../src/report/verdict.ts";
import type { RequirementRecord } from "../src/requirements/catalog.ts";
import type { TargetDeclarations } from "../src/requirements/declared-outcomes.ts";
import { declarationFor, inapplicabilityProblem } from "../src/requirements/declared-outcomes.ts";
import { HOLDER_DUTY_GROUPS, hostedClientServiceProblem, sharedDuty } from "../src/requirements/other-party.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import {
  FIXTURE_AUDITED_REVISION,
  FIXTURE_DATA_HOLDER,
  hostedClientFixtureDeclarations,
} from "./fixtures/hosted-client-target.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import {
  assessedPartOf,
  dutyOf,
  failedCaseOutcome,
  legacyCounts,
  legacyRecord,
  selectedRow,
} from "./legacy-record-kit.ts";

const SERVICE_DECLARATIONS = hostedClientFixtureDeclarations(FIXTURE_AUDITED_REVISION);
assert.ok(SERVICE_DECLARATIONS);

const OTHER_PARTY_ROW = /OTHER PARTY · 4\.4-8 · Core line \d+/u;
const NOT_VERIFIED_ROW = /NOT VERIFIED · 4\.4-8/u;
const FILE_LINE = /:\d+/u;
const RANGE = /^\d+(?:-\d+)?$/u;
const subject = { id: "hosted service", version: "0", limits: [] };
const byId = new Map(CORE_RECORDS.map((entry) => [entry.id, entry]));
const record = (id: string): RequirementRecord => {
  const found = byId.get(id);
  assert.ok(found, id);
  return found;
};
const HOLDER = "the app that uses the service";
const hosted: TargetDeclarations = {
  hostedClientService: { dataHolder: HOLDER, holdsRecordPayload: false, source: "the maker's declaration, test" },
};
const evidence: readonly [AssertionEvidence, ...AssertionEvidence[]] = [
  { source: "stand-in", observation: "observed" },
];
const pass = (caseId: string): AssertionResult => ({ caseId, outcome: "pass", evidence });
const fail = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "fail",
  detail: "The duty was broken.",
  evidence,
});
const unresolved = (caseId: string): AssertionResult => ({
  caseId,
  outcome: "not-run",
  reason: typedReason.fixture("input-only-app-holds", "An input only the app holds"),
});

/** A client record with a case, planned alone so one outcome is all that decides it. */
function planFor(id: string, declarations: TargetDeclarations | undefined) {
  const found = record(id);
  const cases = [{ caseId: `case-${id}`, requirement: found }];
  return buildAssessmentPlan({ roles: ["client"], records: [found], cases, notTested: [], declarations });
}

const assess = (id: string, declarations: TargetDeclarations | undefined, results: readonly AssertionResult[]) =>
  assessPlan({ subject, plan: planFor(id, declarations), results });

test("a record the holder owns is Other party when no case observed it, counted on its own", () => {
  const report = assess("4.4-8", hosted, [unresolved("case-4.4-8")]);
  const [row] = report.records;
  assert.equal(legacyRecord(row).outcome, "other-party");
  assert.equal(row?.state === "not-applicable" && row.basis.code, "role:data-holder");
  assert.equal(legacyCounts(report).otherParty, 1);
  assert.equal(legacyCounts(report).pass, 0);
  assert.equal(report.counts.notApplicable.capability, 0);
  assert.equal(legacyCounts(report).notVerified.suite + legacyCounts(report).notVerified.target, 0);
  assert.deepEqual(dutyOf(row)?.coreLines, ["2622-2624", "2629-2630"]);
  assert.equal(dutyOf(row)?.dataHolder, HOLDER);
  assert.equal(dutyOf(row)?.declarationSource, "the maker's declaration, test");
});

test("a target that does not declare it is planned as before", () => {
  const plan = planFor("4.4-8", undefined);
  assert.deepEqual(
    plan.entries.map(({ kind }) => kind),
    ["cases"]
  );
  const report = assessPlan({ subject, plan, results: [unresolved("case-4.4-8")] });
  assert.equal(legacyCounts(report).otherParty, 0);
  assert.equal(legacyOutcomeName(legacyRecord(report.records[0]).outcome), "not-verified");
});

test("an invalid hosted-service declaration places no duty elsewhere", () => {
  for (const bad of [
    { dataHolder: HOLDER, holdsRecordPayload: true, source: "x" },
    { dataHolder: " ", holdsRecordPayload: false, source: "x" },
    { dataHolder: HOLDER, holdsRecordPayload: false, source: "" },
  ]) {
    const declarations = { hostedClientService: bad } as unknown as TargetDeclarations;
    assert.ok(hostedClientServiceProblem(declarations.hostedClientService));
    assert.equal(legacyCounts(assess("4.4-8", declarations, [unresolved("case-4.4-8")])).otherParty, 0);
  }
});

test("an observed failure wins over an other-party declaration; an unscoped pass does not", () => {
  const failed = assess("4.4-8", hosted, [fail("case-4.4-8")]);
  assert.equal(legacyRecord(failed.records[0]).outcome, "fail");
  assert.equal(legacyCounts(failed).otherParty, 0);
  assert.equal(failed.exitCode, 1);
  const passed = assess("4.4-8", hosted, [pass("case-4.4-8")]);
  assert.equal(legacyOutcomeName(legacyRecord(passed.records[0]).outcome), "not-verified");
  assert.equal(legacyCounts(passed).otherParty, 0);
});

test("another party's duty never completes a verdict and never fails one", () => {
  // Only other-party records: nothing the subject owns was judged, so the verdict is incomplete, not clean.
  const report = assess("4.4-8", hosted, [unresolved("case-4.4-8")]);
  assert.equal(report.exitCode, 2);
  // Beside a passing record of the service's own, the verdict is clean and says what it left apart.
  const own = record("CL-1");
  const holderOwned = record("4.4-8");
  const plan = buildAssessmentPlan({
    roles: ["client"],
    records: [own, holderOwned],
    cases: [
      { caseId: "own-case", requirement: own },
      { caseId: "held-case", requirement: holderOwned },
    ],
    notTested: [],
    declarations: hosted,
  });
  const both = assessPlan({ subject, plan, results: [pass("own-case"), unresolved("held-case")] });
  assert.equal(both.exitCode, 0);
  assert.equal(legacyCounts(both).pass, 1);
  assert.equal(legacyCounts(both).otherParty, 1);
  assert.ok(renderAssessmentText(both).includes("1 duties belong to another party in this deployment"));
});

test("the report counts add up and the text and Markdown name the Core lines and the declaration", () => {
  const report = assess("4.4-8", hosted, [unresolved("case-4.4-8")]);
  const counts = legacyCounts(report);
  assert.equal(
    counts.pass +
      counts.scopedPass +
      counts.fail +
      counts.notApplicable +
      counts.notTested +
      counts.optional +
      counts.otherParty +
      counts.notVerified.suite +
      counts.notVerified.target,
    counts.inScope
  );
  const text = renderAssessmentText(report);
  assert.match(text, OTHER_PARTY_ROW);
  assert.ok(text.includes(`Duty of: ${HOLDER}`));
  assert.ok(text.includes("Core lines that place the duty on the party that holds the data: 2622-2624, 2629-2630"));
  assert.ok(text.includes("Deployment declaration: the maker's declaration, test"));
  assert.ok(text.includes("Duties of another party in this deployment: 1"));
  assert.ok(!NOT_VERIFIED_ROW.test(text), "an unobserved case of another party's duty is not listed as missing work");
  assert.ok(renderAssessmentMarkdown(report).includes("OTHER PARTY"));
  assert.ok(JSON.stringify(report).includes('"code":"role:data-holder"'));
});

test("every holder duty names a Core client record once and cites real Core lines", () => {
  const seen = new Set<string>();
  for (const group of HOLDER_DUTY_GROUPS) {
    assert.ok(group.coreLines.length > 0 && group.basis.trim() && group.title.trim(), group.id);
    for (const range of group.coreLines) {
      assert.match(range, RANGE, `${group.id} ${range}`);
    }
    for (const id of group.recordIds) {
      assert.equal(record(id).role, "client", id);
      assert.ok(!seen.has(id), `${id} is in two groups`);
      seen.add(id);
    }
  }
  assert.equal(seen.size, 144);
});

test("a hosted client statement's declarations are valid: each inapplicable condition is its record's own, and nothing is both", () => {
  const inapplicable = SERVICE_DECLARATIONS.inapplicable ?? [];
  assert.equal(inapplicable.length, 15);
  for (const declared of inapplicable) {
    assert.equal(inapplicabilityProblem(record(declared.recordId), declared), undefined, declared.recordId);
  }
  const holder = new Set(HOLDER_DUTY_GROUPS.flatMap(({ recordIds }) => recordIds));
  assert.ok(inapplicable.every(({ recordId }) => !holder.has(recordId)));
  assert.equal(SERVICE_DECLARATIONS.hostedClientService?.holdsRecordPayload, false);
});

test("a declared Not applicable needs the record's own condition and evidence, and never removes an unconditional duty", () => {
  const found = record("7.21-7");
  const { trigger } = found;
  assert.ok(trigger.kind === "core-condition");
  const good = {
    recordId: found.id,
    condition: { coreLine: trigger.coreLine, condition: trigger.condition },
    evidence,
  } as const;
  const run = (
    declared: typeof good | { recordId: string; condition: typeof good.condition; evidence: typeof evidence }
  ) => assess(found.id, { inapplicable: [declared] }, [unresolved(`case-${found.id}`)]);
  assert.equal(legacyRecord(run(good).records[0]).outcome, "not-applicable");
  const [declaredRow] = run(good).records;
  assert.ok(declaredRow?.state === "not-applicable" && "shownBy" in declaredRow.basis);
  assert.equal(declaredRow.basis.shownBy, "declaration");
  assert.equal(
    legacyOutcomeName(
      legacyRecord(run({ ...good, condition: { ...good.condition, condition: "Another condition." } }).records[0])
        .outcome
    ),
    "not-verified"
  );
  assert.equal(
    legacyOutcomeName(legacyRecord(run({ ...good, evidence: [{ source: " ", observation: "x" }] }).records[0]).outcome),
    "not-verified"
  );
  const unconditional = CORE_RECORDS.find(
    (candidate) => candidate.role === "client" && candidate.trigger.kind === "unconditional"
  );
  assert.ok(unconditional);
  assert.ok(inapplicabilityProblem(unconditional, { ...good, recordId: unconditional.id }));
});

test("an observed failure of a record the target declares inapplicable still fails the report", () => {
  const found = record("7.21-7");
  assert.ok(found.trigger.kind === "core-condition");
  const declarations: TargetDeclarations = {
    inapplicable: [
      {
        recordId: found.id,
        condition: { coreLine: found.trigger.coreLine, condition: found.trigger.condition },
        evidence,
      },
    ],
  };
  const report = assess(found.id, declarations, [fail(`case-${found.id}`)]);
  assert.equal(legacyRecord(report.records[0]).outcome, "fail");
  assert.equal(report.exitCode, 1);
});

test("a required statement is a slot with its text; an observed failure under it still fails", () => {
  const declarations: TargetDeclarations = { requiredStatements: [{ recordId: "CL-8a", statement: "Sign this." }] };
  const open = assess("CL-8a", declarations, [unresolved("case-CL-8a")]);
  const openRow = selectedRow(open.records[0]);
  assert.ok(openRow.reasons.some(({ code, text }) => code.startsWith("input:") && text.includes("Sign this.")));
  assert.equal(legacyOutcomeName(legacyRecord(open.records[0]).outcome), "not-verified");
  assert.ok(renderAssessmentText(open).includes("Statement to sign: Sign this."));
  assert.equal(legacyRecord(assess("CL-8a", declarations, [fail("case-CL-8a")]).records[0]).outcome, "fail");
});

test("a hosted client statement allocates the same duty consistently across Core body and checklist records", () => {
  // A Core line can carry several different duties. Match the subclause governed by each
  // lead-in and the matching checklist sentence, then include the scenario restatements.
  const twins = [
    [
      [323, "4.4-13"],
      [2622, "CL-3b"],
    ],
    [
      [408, "4.6-11"],
      [2629, "CL-10a"],
    ],
    [
      [317, "4.4-8"],
      [2629, "CL-10b"],
    ],
    [
      [319, "4.4-9"],
      [2624, "CL-5b"],
    ],
    [
      [321, "4.4-12"],
      [2249, "8.12-13"],
      [2624, "CL-5a"],
    ],
    [
      [1582, "7.16-1"],
      [1582, "7.16-2"],
      [2644, "CL-25a"],
    ],
    [
      [1597, "7-1597-0"],
      [2639, "CL-20a"],
    ],
    [
      [1603, "7-reconciliation-1603"],
      [2787, "S10-revocation-24"],
      [2628, "CL-9c"],
      [2640, "CL-21c"],
    ],
    [
      [1633, "7-1633-0"],
      [1633, "7.18-6"],
      [1633, "7.18-7"],
      [2641, "CL-22a"],
      [2678, "C2-1"],
      [2678, "C2-4"],
      [2678, "C2-5"],
      [2678, "C2-6"],
    ],
    [
      [1637, "7-erasure-1637"],
      [2679, "C4-1"],
    ],
    [
      [1640, "7.18-9"],
      [1640, "7.18-10"],
      [2641, "CL-22c"],
      [2679, "C4-2"],
    ],
    [
      [1648, "7.18-18"],
      [2645, "CL-26a"],
    ],
    [
      [1847, "7.24-4"],
      [2625, "CL-6a"],
    ],
    [
      [1849, "7.24-5"],
      [2625, "CL-6b"],
      [2681, "C6-1"],
    ],
    [
      [2644, "CL-25b"],
      [2670, "P4-1"],
    ],
    [
      [1210, "6.11-21"],
      [2799, "S11-data-minimization-1"],
    ],
  ] as const;
  for (const pair of twins) {
    const allocations = pair.map(([line, id]): "app" | "shared" => {
      const found = record(id);
      assert.equal(found.coreLine, line, id);
      const declaration = declarationFor(found, SERVICE_DECLARATIONS);
      assert.equal(declaration?.kind, "other-party", id);
      return SERVICE_DECLARATIONS.hostedClientDuties?.[id]?.service ? "shared" : "app";
    });
    assert.equal(new Set(allocations).size, 1, pair.map(([, id]) => id).join(", "));
  }
});

test("a hosted client statement's shared allocations cite the source of the assessed behavior", () => {
  const facts = SERVICE_DECLARATIONS.implementationStatement?.facts;
  for (const [id, duty] of Object.entries(SERVICE_DECLARATIONS.hostedClientDuties ?? {})) {
    if (duty.service) {
      assert.ok(duty.declarationSource, id);
    }
  }
  for (const [id, factId] of Object.entries({
    "6.11-21": "selectionAndApproval",
    "CL-20a": "deliveryAndSync",
    "CL-9c": "reconciliation",
    "CL-22c": "erasureAndDisconnect",
    "CL-26a": "erasureAndDisconnect",
    "CL-25a": "erasureAndDisconnect",
    "CL-22a": "inFlightReadCessation",
    "7-1569-2": "erasureAndDisconnect",
  })) {
    const declaration = declarationFor(record(id), SERVICE_DECLARATIONS);
    assert.equal(declaration?.kind, "other-party", id);
    assert.ok(facts?.[factId]?.[0].source, factId);
    assert.equal(declaration.duty.declarationSource, facts[factId][0].source, id);
  }
});

test("a hosted client plan marks 132 records other party and 15 declared not applicable, leaving no duty of its own unnamed", () => {
  const plan = buildAssessmentPlan({ roles: ["client"], declarations: SERVICE_DECLARATIONS });
  const report = assessPlan({ subject, plan, results: [] });
  assert.equal(legacyCounts(report).otherParty, 132);
  assert.equal(report.counts.notApplicable.capability, 15);
  assert.equal(legacyCounts(report).pass, 0);
  assert.equal(legacyCounts(report).inScope, 278);
  const { implementationStatement } = report;
  assert.equal(implementationStatement?.revision, FIXTURE_AUDITED_REVISION);
  assert.ok(implementationStatement?.facts.blobReads && implementationStatement.facts.refresh);
  assert.ok(
    Object.values(implementationStatement.facts).every((sources) =>
      sources.every(({ source }) => FILE_LINE.test(source))
    )
  );
  assert.ok(renderAssessmentText(report).includes("Implementation conformance statement v1"));
});

test("the service judges handoff and relaying a choice while the app owns its copies and disconnect flow", () => {
  const plan = buildAssessmentPlan({ roles: ["client"], declarations: SERVICE_DECLARATIONS });
  const appFlow = ["7.16-1", "7.16-2", "CL-25a"];
  const allPassing = assessPlan({
    subject,
    plan,
    results: plan.cases
      .filter(({ requirement }) => !appFlow.includes(requirement.id))
      .map(({ caseId }) => pass(caseId)),
  });
  const assessedById = new Map(allPassing.records.map((row) => [row.record.id, row]));
  const reconciliation = assessedById.get("CL-21c");
  assert.equal(legacyRecord(reconciliation).outcome, "pass");
  assert.equal(reconciliation?.caseIds.length, 3);
  assert.ok(dutyOf(reconciliation)?.basis.includes("on resume"));
  assert.ok(reconciliation?.caseIds.every((id) => id.startsWith("CL-9/before-use")));
  for (const id of ["7-1633-0", "7.18-6", "7.18-7", "CL-22a", "C2-1", "C2-4", "C2-5", "C2-6"]) {
    const row = assessedById.get(id);
    assert.equal(legacyRecord(row).outcome, "pass", id);
    assert.ok(assessedPartOf(row)?.includes("before handing"), id);
    assert.ok(dutyOf(row)?.basis.includes("copy it already holds"), id);
    const [caseId] = row?.caseIds ?? [];
    assert.ok(caseId, id);
    const failed = assessPlan({ subject, plan, results: [fail(caseId)] });
    assert.equal(
      legacyRecord(failed.records.find(({ record: requirement }) => requirement.id === id)).outcome,
      failedCaseOutcome(id),
      id
    );
  }
  for (const id of appFlow) {
    const row = assessedById.get(id);
    assert.equal(legacyRecord(row).outcome, "other-party", id);
    assert.ok(dutyOf(row)?.basis.includes("dashboard serves developers"), id);
  }
  const disconnect = assessedById.get("7-1569-2");
  const apiId = "hosted-client/disconnect-requires-an-explicit-choice";
  const wireId = "CL-21/observed-client-revocation-conveys-the-owner-choice@7-1569-2";
  assert.equal(legacyRecord(disconnect).outcome, "pass");
  assert.deepEqual(disconnect?.caseIds, [apiId, wireId]);
  for (const failureId of [apiId, wireId]) {
    const failed = assessPlan({ subject, plan, results: [fail(failureId)] });
    assert.equal(
      legacyRecord(failed.records.find(({ record: requirement }) => requirement.id === "7-1569-2")).outcome,
      "fail"
    );
  }

  const markdown = renderAssessmentMarkdown(allPassing);
  assert.ok(markdown.includes("Shared client duties"));
  assert.ok(markdown.includes("before handing"));
});

test("app-allocated disconnect observations retain the app duty without crediting an undeclared part", () => {
  for (const id of ["CL-25b", "P4-1"]) {
    const result: AssertionResult = {
      caseId: `case-${id}`,
      outcome: "pass",
      evidence: [{ source: "case assertion", observation: "The observed service behavior." }],
    };
    const report = assess(id, SERVICE_DECLARATIONS, [result]);
    const [row] = report.records;
    assert.equal(legacyOutcomeName(legacyRecord(row).outcome), "not-verified", id);
    assert.equal(row && isScopedPass(row), false, id);
    assert.equal(report.counts.scopedPass, 0, id);
    // The part assessed is not declared, so the record asks for the declaration and carries no scope to credit.
    assert.ok(row?.state === "selected", id);
    assert.equal(row.verdict, "not-run", id);
    assert.equal(row.reasons[0]?.code, "input:hosted-client-duties", id);
    assert.equal(row.scope, undefined, id);
    const failed = assess(id, SERVICE_DECLARATIONS, [fail(result.caseId)]);
    assert.equal(legacyRecord(failed.records[0]).outcome, failedCaseOutcome(id));
    assert.equal(legacyCounts(failed).fail, failedCaseOutcome(id) === "fail" ? 1 : 0);
  }
});

const ASSESSED_DISCONNECT_PART = "The service relays the application choice.";
const declaredDisconnectPart = (id: string): TargetDeclarations => ({
  ...SERVICE_DECLARATIONS,
  hostedClientDuties: {
    ...SERVICE_DECLARATIONS.hostedClientDuties,
    [id]: sharedDuty("2644", "The app handles its copy.", ASSESSED_DISCONNECT_PART, [`case-${id}`]),
  },
});

test("a scoped success has its own JSON count and names the remaining duty in the main Markdown list", () => {
  const report = assess("CL-25b", declaredDisconnectPart("CL-25b"), [pass("case-CL-25b")]);
  assert.equal(legacyCounts(report).pass, 0);
  assert.equal(report.counts.scopedPass, 1);
  const markdown = renderAssessmentMarkdown(report);
  assert.ok(markdown.includes("client: pass 0, scoped pass 1"));
  const row = markdown.split("\n").find((line) => line.startsWith("PASS (service part) · CL-25b"));
  assert.ok(row);
  assert.ok(row.includes(FIXTURE_DATA_HOLDER));
  assert.ok(row.includes(dutyOf(report.records[0])?.basis ?? "missing duty"));
  assert.ok(markdown.includes("PASS (service part) means"));
});

test("a mismatched hosted client statement explains its affected rows and preserves a directly observed failure", () => {
  const revision = "a".repeat(40);
  const declarations = hostedClientFixtureDeclarations(revision);
  const plan = buildAssessmentPlan({ roles: ["client"], declarations });
  const result = plan.cases.find(({ requirement }) => requirement.id === "CL-25b");
  assert.ok(result);
  const report = assessPlan({ subject, plan, results: [pass(result.caseId)] });
  const reason = `Implementation statement reviewed for ${FIXTURE_AUDITED_REVISION}, not for ${revision}`;
  for (const id of ["4.4-8", "7.21-7", "CL-21c", "CL-25b"]) {
    const row = report.records.find((entry) => entry.record.id === id);
    assert.equal(legacyOutcomeName(legacyRecord(row).outcome), "not-verified", id);
    assert.ok(legacyRecord(row).missingInputs.includes(reason), id);
  }
  assert.equal(report.implementationStatement, undefined);
  const markdown = renderAssessmentMarkdown(report);
  assert.ok(markdown.includes("CASE PASS (record: NOT RUN) · CL-25b"));
  assert.ok(!markdown.includes("PASS · CL-25b"));
  assert.ok(
    markdown
      .split("\n")
      .slice(0, 10)
      .some((line) => line.includes(reason))
  );
  const failed = assessPlan({ subject, plan, results: [fail(result.caseId)] });
  assert.equal(
    legacyRecord(failed.records.find((entry) => entry.record.id === "CL-25b")).outcome,
    failedCaseOutcome("CL-25b")
  );
});

test("an all-scoped required verdict names the subject and the remaining duty", () => {
  const report = assess("CL-25b", declaredDisconnectPart("CL-25b"), [pass("case-CL-25b")]);
  const view = assessmentView(report);
  assert.equal(report.exitCode, 0);
  assert.equal(view.requiredScopedPass, 1);
  assert.equal(JSON.parse(JSON.stringify(report)).counts.scopedPass, 1);
  assert.ok(
    view.verdict.includes("1 of those passes covers only hosted service's part, and the app owns the rest of each duty")
  );
});

test("no scoped-pass row prints the case's evidence text as the part assessed", () => {
  const secret = "EVIDENCE-TEXT-THAT-IS-NOT-A-DECLARED-PART";
  for (const id of ["CL-25b", "P4-1"]) {
    const report = assess(id, declaredDisconnectPart(id), [
      {
        caseId: `case-${id}`,
        outcome: "pass",
        evidence: [{ source: "case assertion", observation: secret }],
      },
    ]);
    assert.equal(report.counts.scopedPass, 1, id);
    assert.equal(assessedPartOf(report.records[0]), ASSESSED_DISCONNECT_PART, id);
    const view = assessmentView(report);
    assert.ok(view.sharedDuties.length > 0, id);
    for (const duty of view.sharedDuties) {
      assert.equal(duty.assessedPart, ASSESSED_DISCONNECT_PART, id);
    }
    // Case evidence is printed in its own section; a scoped-pass row and its "Assessed here" line carry none of it.
    const rows = (text: string) =>
      text.split("\n").filter((line) => line.startsWith("PASS (service part)") || line.includes("Assessed here:"));
    for (const text of [renderAssessmentText(report), renderAssessmentMarkdown(report)]) {
      const scoped = rows(text);
      assert.ok(scoped.length > 0, id);
      assert.ok(
        scoped.every((line) => !line.includes(secret)),
        `${id}: a scoped-pass row prints evidence text`
      );
    }
  }
});
