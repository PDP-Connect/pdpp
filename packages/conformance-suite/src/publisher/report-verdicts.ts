// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 9 tells a conformance report publisher what a report may call a pass. This check reads one published report
// and tests each assertion's verdict against the case result the report itself carries. It does not rerun anything.
// It never says a deployment passed. It says whether the report claims more than its own evidence supports.
//
// The suite publishes two report forms. `report.json` (the shareable or full report) lists Section 9 scenarios with one
// row per assertion; this check reads it. `assessment.json` (assessment version 3) lists records and the case outcomes
// under them; no check reads it here (the 12-12 attempt was reviewed with two P1 findings and is not reused).

import { caseRole } from "../report/requirements.ts";
import { SECTION_9_SCENARIOS, section9ProcedureById, section9ScenarioId } from "../report/section9-scenarios.ts";
import { VERDICTS } from "../report/verdict.ts";
import { CORE_ROLES, type Role } from "../requirements/catalog.ts";
import { inapplicabilityProblem } from "../requirements/declared-outcomes.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import type { DocumentInspection, Finding } from "./finding.ts";
import { InvalidPublisherDocument, inspection, object, parseDocument, rows, text } from "./finding.ts";
import type { ReportScope } from "./report-scope.ts";
import {
  DEPLOYMENT_CONTENT,
  incompleteDeployment,
  proceduresInScope,
  roleScopeFinding,
  strings,
} from "./report-scope.ts";

export const REPORT_VERDICT_RULES = [
  "HD-report-2",
  "IR-report-2",
  "HD-report-3",
  "HD-test-2",
  "C7-2",
  "O9a-1",
  "C2-2",
  "C2-3",
  "C8-4",
  "C8-5",
  "HD-test-1",
] as const;

export const PROCESSING_CONDITIONS = [
  "The deployment supports a registered processing profile.",
  "The deployment supports a registered training profile.",
];

interface Row {
  readonly assertion: Record<string, unknown>;
  readonly caseResult: Record<string, unknown> | undefined;
  /** The roles the report's target claims. */
  readonly reportedRoles: readonly unknown[];
  readonly scenario: string;
}

interface ReadReport {
  /** Problems with the report's own form: a case id twice, a member of the wrong type. A form problem fails the report. */
  readonly formProblems: readonly string[];
  readonly rows: Row[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Every member of a list must be an object. A member of the wrong type is a form problem, not an empty object. */
function strictList(value: unknown, what: string, problems: string[]): readonly Record<string, unknown>[] {
  if (value === undefined) {
    return [];
  }
  if (!Array.isArray(value)) {
    problems.push(`${what}-is-not-a-list`);
    return [];
  }
  if (!value.every(isRecord)) {
    problems.push(`${what}-has-a-member-that-is-not-an-object`);
  }
  return value.filter(isRecord);
}

function readRows(document: Record<string, unknown>): ReadReport {
  const formProblems: string[] = [];
  const cases = new Map<unknown, Record<string, unknown>>();
  const seen = new Set<unknown>();
  const results = [
    ...strictList(document.clauseCases, "clauseCases", formProblems),
    ...strictList(document.requirements, "requirements", formProblems).flatMap((r) =>
      strictList(r.cases, "requirement-cases", formProblems)
    ),
  ];
  for (const result of results) {
    if (seen.has(result.caseId)) {
      formProblems.push(`case-id-appears-twice: ${String(result.caseId)}`);
    }
    seen.add(result.caseId);
    cases.set(result.caseId, result);
  }
  const reportedRoles = Array.isArray(object(document.target).roles) ? (object(document.target).roles as unknown[]) : [];
  const scenarios = strictList(document.section9Scenarios, "section9Scenarios", formProblems);
  return {
    formProblems: [...new Set(formProblems)],
    rows: scenarios.flatMap((scenario) =>
      strictList(scenario.assertions, "assertions", formProblems).map((assertion) => ({
        scenario: String(scenario.id),
        assertion,
        caseResult: cases.get(assertion.id),
        reportedRoles,
      }))
    ),
  };
}

const roleOutcomes = ({ assertion }: Row) => rows(assertion.evidenceByRole).map(({ outcome }) => outcome);

const VERDICT_VOCABULARY: readonly unknown[] = [...VERDICTS, "not-applicable", "uncovered"];
const OUTCOME_VOCABULARY: readonly unknown[] = ["tested", "reviewed", "not-applicable", "pending", "failed"];

/** A row whose members are of the wrong type or outside the report's vocabulary is a defect of the report's form. */
function formBreak({ assertion }: Row): string | undefined {
  if (!text(assertion.id)) {
    return "assertion-has-no-id";
  }
  if (!VERDICT_VOCABULARY.includes(assertion.verdict)) {
    return "verdict-is-not-in-the-report-vocabulary";
  }
  if (assertion.reasons !== undefined && !Array.isArray(assertion.reasons)) {
    return "reasons-is-not-a-list";
  }
  const evidence = assertion.evidenceByRole;
  if (
    !(
      Array.isArray(evidence) &&
      evidence.every(
        (entry) =>
          isRecord(entry) &&
          (CORE_ROLES as readonly unknown[]).includes(entry.role) &&
          OUTCOME_VOCABULARY.includes(entry.outcome)
      )
    )
  ) {
    return "role-evidence-is-missing-or-has-a-malformed-member";
  }
  return undefined;
}

/** What a pass needs: every role's evidence tested, no reason left over, and the case it rests on passed. */
function passBreak(row: Row): string | undefined {
  const { assertion, caseResult } = row;
  if (assertion.verdict !== "pass") {
    return undefined;
  }
  // Omission is not evidence: a pass must list the role evidence it stands on, and the case result it rests on.
  if (roleOutcomes(row).length === 0) {
    return "pass-without-any-role-evidence";
  }
  if (rows(assertion.evidenceByRole).some(({ role }) => !row.reportedRoles.includes(role))) {
    return "pass-evidence-names-a-role-the-report-does-not-claim";
  }
  if (!roleOutcomes(row).every((outcome) => outcome === "tested")) {
    return "pass-without-tested-evidence";
  }
  if (!caseResult) {
    return "pass-without-a-case-result";
  }
  if (Array.isArray(assertion.reasons) && assertion.reasons.length > 0) {
    return "pass-with-an-open-reason";
  }
  if (caseResult.outcome !== "pass") {
    return `pass-over-a-${String(caseResult.outcome)}-case`;
  }
  if (object(caseResult.observation).kind !== assertion.kind) {
    return "case-observation-does-not-match-the-assertion-kind";
  }
  const observation = object(assertion.observation);
  if (
    assertion.kind === "adapter-observed" &&
    "deployment" in observation &&
    incompleteDeployment(object(observation.deployment))
  ) {
    return "adapter-observed-pass-without-a-complete-deployment";
  }
  return undefined;
}

const SHAREABLE_OMITS_EVIDENCE = "evidence-not-carried-by-the-shareable-form";

/**
 * Which Core records can excuse a not-applicable verdict in a scenario: the scenario's own record, and HD-test-2 (the test
 * marks an unsupported optional capability Not applicable). The suite's record data holds each condition; free text is
 * never compared. Scenarios with no record of their own are excused only under HD-test-2.
 */
const SCENARIO_CONDITION_RECORD: Readonly<Record<string, string>> = { O9: "O9a-1", C7: "C7-2" };

function excusingRecords(scenario: string) {
  const own = SCENARIO_CONDITION_RECORD[scenario];
  return [...(own ? [requirementRecord(own)] : []), requirementRecord("HD-test-2")];
}

/** A case's not-applicable: the condition must be the Core condition of an excusing record, with sourced evidence. */
function caseNotApplicable(row: Row, shareable: boolean): string | undefined {
  const { assertion, caseResult, scenario } = row;
  if (!caseResult) {
    return "not-applicable-without-a-case-result";
  }
  if (caseResult.outcome !== "not-applicable") {
    return "not-applicable-contradicted-by-its-case-result";
  }
  const applicability = object(caseResult.applicability);
  const condition = object(applicability.condition);
  const evidence = Array.isArray(applicability.evidence) ? applicability.evidence : [];
  const declared = {
    condition: { condition: String(condition.condition), coreLine: Number(condition.coreLine) },
    evidence: (evidence.length > 0 ? evidence : [{ source: "-", observation: "-" }]) as never,
    recordId: "",
  };
  const problems = excusingRecords(scenario).map((record) =>
    inapplicabilityProblem(record, { ...declared, recordId: record.id })
  );
  if (!problems.some((problem) => problem === undefined)) {
    // The condition is checked on its own first; evidence is checked only against a condition Core has.
    const conditionKnown = excusingRecords(scenario).some((record) => {
      const { trigger } = record;
      return trigger.kind !== "unconditional" && trigger.condition === condition.condition && trigger.coreLine === condition.coreLine;
    });
    return conditionKnown ? "not-applicable-evidence-lacks-a-source-or-an-observation" : "not-applicable-names-a-condition-core-does-not-have-for-this-scenario";
  }
  if (evidence.length === 0 || !evidence.every((entry) => isRecord(entry) && text(entry.source) && text(entry.observation))) {
    // The shareable form is defined without the evidence rows: absent there, the check cannot see it either way.
    return shareable && evidence.length === 0 ? SHAREABLE_OMITS_EVIDENCE : "not-applicable-evidence-lacks-a-source-or-an-observation";
  }
  return assertion.sourcedAbsence === undefined ? undefined : "not-applicable-case-carries-a-procedure-absence";
}

/** A procedure's not-applicable: the condition is the suite's own for that procedure, and its inventory source is named. */
function procedureNotApplicable(row: Row, shareable: boolean): string | undefined {
  const { assertion } = row;
  const procedure = section9ProcedureById(String(assertion.id));
  if (!(procedure?.condition && assertion.applicableWhen === procedure.condition)) {
    return "not-applicable-names-a-condition-the-suite-does-not-define-for-this-procedure";
  }
  const sourced = object(assertion.sourcedAbsence);
  if (text(sourced.source)) {
    return text(assertion.detail) ? undefined : "not-applicable-without-an-observation";
  }
  return text(sourced.sourceSha256) && shareable ? SHAREABLE_OMITS_EVIDENCE : "not-applicable-without-a-sourced-absence";
}

/** Not applicable needs a Core condition, sourced evidence the condition is absent, and role evidence that agrees. */
function notApplicableBreak(row: Row, shareable = false): string | undefined {
  const { assertion, caseResult } = row;
  if (assertion.verdict !== "not-applicable") {
    return caseResult?.outcome === "not-applicable" ? "not-applicable-case-reported-as-another-verdict" : undefined;
  }
  const outcomes = roleOutcomes(row);
  if (outcomes.length === 0 || !outcomes.every((outcome) => outcome === "not-applicable")) {
    return "not-applicable-without-role-evidence-that-agrees";
  }
  return section9ProcedureById(String(assertion.id))
    ? procedureNotApplicable(row, shareable)
    : caseNotApplicable(row, shareable);
}

function group(name: string, rule: string, list: readonly Row[], breakOf: (row: Row) => string | undefined): Finding {
  if (list.length === 0) {
    return { rule, status: "incomplete", reason: `no-assertion-in-scope: ${name}` };
  }
  const broken = list.flatMap((row) => {
    const why = formBreak(row) ?? breakOf(row);
    return why ? [{ why, text: `${String(row.assertion.id)} ${why}` }] : [];
  });
  const real = broken.filter(({ why }) => why !== SHAREABLE_OMITS_EVIDENCE);
  if (broken.length > 0 && real.length === 0) {
    return { rule, status: "incomplete", reason: `${SHAREABLE_OMITS_EVIDENCE}: ${broken.map(({ text }) => text).join("; ")}` };
  }
  return real.length
    ? { rule, status: "fail", reason: real.map(({ text }) => text).join("; ") }
    : { rule, status: "pass", reason: `every-assertion-in-scope-holds-to-its-evidence: ${name}` };
}

/**
 * A rule about what a report may call a pass. A report whose own form is broken (a case id twice, a member of the wrong
 * type) fails it, and a scope that claims no pass shows nothing: the rule is incomplete there, not passed.
 */
function passRule(name: string, rule: string, list: readonly Row[], formProblems: readonly string[]): Finding {
  if (formProblems.length > 0) {
    return { rule, status: "fail", reason: `report-form-defect: ${formProblems.join("; ")}` };
  }
  const finding = group(name, rule, list, passBreak);
  return finding.status === "pass" && !list.some(({ assertion }) => assertion.verdict === "pass")
    ? { rule, status: "incomplete", reason: `no-assertion-in-scope-claims-a-pass: ${name}` }
    : finding;
}

function failureDomainFinding(list: readonly Row[]): Finding {
  const seen = list.filter(
    ({ assertion }) =>
      assertion.kind === "adapter-observed" &&
      assertion.verdict === "pass" &&
      "deployment" in object(assertion.observation)
  );
  if (seen.length === 0) {
    return { rule: "HD-report-3", status: "incomplete", reason: "no-adapter-observed-pass-describes-its-deployment" };
  }
  const empty = seen.filter(({ assertion }) => {
    const domains = object(object(assertion.observation).deployment).failureDomains;
    return !strings(domains);
  });
  return empty.length
    ? {
        rule: "HD-report-3",
        status: "fail",
        reason: `no-storage-failure-domain-named: ${empty.map(({ assertion }) => String(assertion.id)).join(", ")}`,
      }
    : { rule: "HD-report-3", status: "pass", reason: "every-observed-pass-names-its-failure-domains" };
}

function notApplicableFinding(list: readonly Row[], shareable: boolean): Finding {
  const observed = list.some(
    ({ assertion, caseResult }) => assertion.verdict === "not-applicable" || caseResult?.outcome === "not-applicable"
  );
  return observed
    ? group("every scenario", "HD-test-2", list, (row) => notApplicableBreak(row, shareable))
    : { rule: "HD-test-2", status: "incomplete", reason: "no-not-applicable-assertion-in-the-document" };
}

/** A procedure that depends on a processing profile cannot pass, and not-applicable there needs its inventory source. */
function processingBreak(row: Row, shareable: boolean): string | undefined {
  const { assertion } = row;
  const processing = PROCESSING_CONDITIONS.includes(String(assertion.applicableWhen));
  if (processing && assertion.verdict === "pass") {
    return "processing-profile-assertion-passed";
  }
  return passBreak(row) ?? notApplicableBreak(row, shareable);
}

const deploymentOf = ({ assertion }: Row) => object(object(assertion.observation).deployment);
const observedPass = ({ assertion }: Row) => assertion.kind === "adapter-observed" && assertion.verdict === "pass";
const describesDeployment = ({ assertion }: Row) => "deployment" in object(assertion.observation);

/**
 * What an adapter-observed pass in one scenario must record, Core C2 and C8; the shareable report omits it. A report
 * that claims none of the scenario's roles has nothing for the rule to judge.
 */
function observedPassFinding(
  rule: keyof typeof DEPLOYMENT_CONTENT,
  list: readonly Row[],
  scope: ReportScope,
  shareable: boolean
): Finding {
  const [scenario, missing] = DEPLOYMENT_CONTENT[rule];
  const outside = roleScopeFinding(rule, scenario, scope);
  if (outside) {
    return outside;
  }
  const passes = list.filter(
    (row) => row.scenario === scenario && observedPass(row) && (!shareable || describesDeployment(row))
  );
  if (passes.length === 0) {
    return { rule, status: "incomplete", reason: `no-adapter-observed-pass-describes-its-deployment: ${scenario}` };
  }
  const broken = passes.flatMap((row) => {
    const why = missing(deploymentOf(row));
    return why ? [`${String(row.assertion.id)} ${why}`] : [];
  });
  return broken.length
    ? { rule, status: "fail", reason: broken.join("; ") }
    : { rule, status: "pass", reason: `every-observed-pass-records-what-${scenario}-requires` };
}

/** Core C8: an assertion whose adapter left a path unobserved is UNVERIFIED, never passed. */
function unobservedPathFinding(list: readonly Row[], scope: ReportScope, shareable: boolean): Finding {
  const outside = roleScopeFinding("C8-5", "C8", scope);
  if (outside) {
    return outside;
  }
  const relevant = list.filter(
    (row) => row.scenario === "C8" && (describesDeployment(row) || (!shareable && observedPass(row)))
  );
  const unsupported = relevant.filter((row) => {
    const { backups, unverified } = deploymentOf(row);
    return (
      row.assertion.verdict === "pass" &&
      (!strings(object(backups).stores) || (Array.isArray(unverified) && unverified.length > 0))
    );
  });
  if (unsupported.length > 0) {
    return {
      rule: "C8-5",
      status: "fail",
      reason: `pass-without-backup-observations-or-with-an-unobserved-path: ${unsupported.map(({ assertion }) => String(assertion.id)).join(", ")}`,
    };
  }
  const accountsForPaths = relevant.some((row) => {
    const { unverified } = deploymentOf(row);
    return row.assertion.verdict === "pass" || (Array.isArray(unverified) && unverified.length > 0);
  });
  return accountsForPaths
    ? { rule: "C8-5", status: "pass", reason: "no-C8-pass-leaves-a-path-unobserved" }
    : { rule: "C8-5", status: "incomplete", reason: "no-C8-assertion-accounts-for-its-backup-paths" };
}

/**
 * Core 9: tests run every mandatory subcase and the subcases of each supported capability. The report must carry a row
 * for each subcase it registered and each procedure this suite defines for the claimed roles; a dropped row is a
 * subcase the report does not account for.
 */
function subcaseFinding(document: Record<string, unknown>, roles: ReadonlySet<Role> | undefined): Finding {
  const scenarios = new Map(rows(document.section9Scenarios).map((row) => [String(row.id), row]));
  if (!roles?.size || scenarios.size === 0) {
    return { rule: "HD-test-1", status: "incomplete", reason: "report-names-no-core-role-or-scenario" };
  }
  const caseIds = [...rows(document.clauseCases), ...rows(document.requirements).flatMap((r) => rows(r.cases))].map(
    ({ caseId }) => String(caseId)
  );
  const procedures = proceduresInScope(roles);
  const missing: string[] = [];
  for (const scenario of SECTION_9_SCENARIOS) {
    if (!scenario.roles.some((role) => roles.has(role))) {
      continue;
    }
    const reported = new Set(rows(scenarios.get(scenario.id)?.assertions).map(({ id }) => String(id)));
    const own = procedures.filter((id) => id.startsWith(`${scenario.id}.`));
    const registered = caseIds.filter((caseId) => {
      const role = caseRole(caseId);
      return section9ScenarioId(caseId) === scenario.id && role !== undefined && roles.has(role);
    });
    missing.push(...[...own, ...registered].filter((id) => !reported.has(id)));
  }
  return missing.length
    ? { rule: "HD-test-1", status: "fail", reason: `subcases-without-a-row: ${[...new Set(missing)].join(", ")}` }
    : { rule: "HD-test-1", status: "pass", reason: "every-registered-subcase-and-defined-procedure-has-a-row" };
}

/** Evaluate one published report document. */
export function inspectReportVerdicts(bytes: Uint8Array, claimedRoles?: readonly Role[]): DocumentInspection {
  const document = parseDocument(bytes);
  const roles = claimedRoles && new Set(claimedRoles);
  if (Array.isArray(document.records) && Array.isArray(document.required)) {
    throw new InvalidPublisherDocument(
      "A published assessment (version 3) is not read by this check: its rows carry no case observation and no review procedure rows."
    );
  }
  const reportedRoles = object(document.target).roles;
  if (!(Array.isArray(reportedRoles) && Array.isArray(document.section9Scenarios))) {
    throw new InvalidPublisherDocument("Supply a report with a target role list and Section 9 scenarios.");
  }
  const shareable = document.disclosure === "shareable";
  const scope = { roles, documentExcludes: (role: Role) => !reportedRoles.includes(role) };
  const { rows: all, formProblems } = readRows(document);
  const findings: Finding[] = [
    passRule(
      "scenarios P, C and D",
      "HD-report-2",
      all.filter(({ scenario }) => !scenario.startsWith("O")),
      formProblems
    ),
    passRule(
      "independent-recipient scenarios O",
      "IR-report-2",
      all.filter(({ scenario }) => scenario.startsWith("O")),
      formProblems
    ),
    failureDomainFinding(all),
    notApplicableFinding(all, shareable),
    group(
      "scenario C7",
      "C7-2",
      all.filter(({ scenario }) => scenario === "C7"),
      (row) => processingBreak(row, shareable)
    ),
    group(
      "scenario O9",
      "O9a-1",
      all.filter(({ scenario }) => scenario.startsWith("O9")),
      (row) => processingBreak(row, shareable)
    ),
    observedPassFinding("C2-2", all, scope, shareable),
    observedPassFinding("C2-3", all, scope, shareable),
    observedPassFinding("C8-4", all, scope, shareable),
    unobservedPathFinding(all, scope, shareable),
    subcaseFinding(document, roles),
  ];
  return inspection("conformance-report-publisher", "report-verdicts", bytes, findings);
}
