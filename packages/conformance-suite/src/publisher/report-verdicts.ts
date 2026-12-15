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
import { ALL_CASES } from "../suite.ts";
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

/** What the suite's own tables say an assertion is: the scenario it belongs to, its kind, its roles, and whether a review decides it. */
interface Defined {
  /** The condition under which a procedure applies (the suite's text), if it has one. */
  readonly condition?: string;
  readonly kinds: ReadonlySet<string>;
  readonly review: boolean;
  readonly roles: readonly Role[];
  readonly scenario: string;
}

const DEFINED: ReadonlyMap<string, Defined> = (() => {
  const table = new Map<string, Defined>();
  for (const scenario of SECTION_9_SCENARIOS) {
    for (const [suffix, kind, , roles = scenario.roles, condition] of scenario.procedures) {
      table.set(`${scenario.id}.${suffix}`, {
        scenario: scenario.id,
        kinds: new Set([kind]),
        roles,
        review: true,
        ...(condition ? { condition } : {}),
      });
    }
  }
  // A registered case becomes an assertion only when it has one Core role (buildSection9ScenarioEvidence); the kind is the
  // observation the registered case declares. A case id registered twice (a legacy and a family case) may carry both.
  for (const { caseId, observation } of ALL_CASES) {
    const scenario = section9ScenarioId(caseId);
    const role = caseRole(caseId);
    if (!(scenario && role)) {
      continue;
    }
    const kinds = new Set<string>(table.get(caseId)?.kinds ?? []);
    kinds.add(observation?.kind ?? "protocol-visible");
    table.set(caseId, { scenario, kinds, roles: [role], review: false });
  }
  return table;
})();

const SCENARIO_IDS: ReadonlySet<string> = new Set(SECTION_9_SCENARIOS.map(({ id }) => id));

/** The scenario an assertion id belongs to by the suite's tables; the scenario's own id names its summary row. */
const scenarioOf = (id: string): string | undefined => DEFINED.get(id)?.scenario ?? (SCENARIO_IDS.has(id) ? id : undefined);

interface ReadReport {
  /** Problems with the report's own form: a case id twice, a member of the wrong type. A form problem fails the report. */
  readonly formProblems: readonly string[];
  readonly rows: Row[];
}

/** Equal as JSON values, whatever the order of members; an absent value equals only an absent one. */
function sameJson(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((item, i) => sameJson(item, right[i]));
  }
  if (isRecord(left) && isRecord(right)) {
    const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
    return [...keys].every((key) => sameJson(left[key], right[key]));
  }
  return left === right;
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

function readRows(document: Record<string, unknown>, runRoles: ReadonlySet<Role> | undefined): ReadReport {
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
  if (document.disclosure !== undefined && document.disclosure !== "shareable") {
    formProblems.push("disclosure-is-not-a-form-the-suite-defines");
  }
  // The report's own role list: each a Core role, and none the run did not claim when the run's roles are supplied.
  for (const role of reportedRoles) {
    if (!(CORE_ROLES as readonly unknown[]).includes(role)) {
      formProblems.push(`target-names-a-role-that-is-not-a-core-role: ${String(role)}`);
    } else if (runRoles && !runRoles.has(role as Role)) {
      formProblems.push(`target-claims-a-role-the-run-does-not: ${String(role)}`);
    }
  }
  const scenarios = strictList(document.section9Scenarios, "section9Scenarios", formProblems);
  const scenarioIds = new Set<unknown>();
  const assertionIds = new Set<unknown>();
  const read = scenarios.flatMap((scenario) => {
    if (scenarioIds.has(scenario.id)) {
      formProblems.push(`scenario-id-appears-twice: ${String(scenario.id)}`);
    }
    scenarioIds.add(scenario.id);
    if (!SCENARIO_IDS.has(String(scenario.id))) {
      formProblems.push(`scenario-is-not-one-the-suite-defines: ${String(scenario.id)}`);
    }
    return strictList(scenario.assertions, "assertions", formProblems).map((assertion) => {
      if (assertionIds.has(assertion.id)) {
        formProblems.push(`assertion-id-appears-twice: ${String(assertion.id)}`);
      }
      assertionIds.add(assertion.id);
      // The suite's tables put each assertion in one scenario; the container the report chose is not evidence of it.
      const own = scenarioOf(String(assertion.id));
      if (own !== undefined && own !== String(scenario.id)) {
        formProblems.push(`assertion-filed-under-another-scenario: ${String(assertion.id)} (in ${String(scenario.id)}, belongs to ${own})`);
      }
      return { scenario: String(scenario.id), assertion, caseResult: cases.get(assertion.id), reportedRoles };
    });
  });
  return { formProblems: [...new Set(formProblems)], rows: read };
}

const VERDICT_VOCABULARY: readonly unknown[] = [...VERDICTS, "not-applicable", "uncovered"];
const OUTCOME_VOCABULARY: readonly unknown[] = ["tested", "reviewed", "not-applicable", "pending", "failed"];
/** The two kinds of observation the report form defines for an assertion (`Kind` in the Section 9 scenario table). */
const KIND_VOCABULARY: readonly unknown[] = ["protocol-visible", "adapter-observed"];

/** A row whose members are of the wrong type or outside the report's vocabulary is a defect of the report's form. */
function formBreak({ assertion }: Row): string | undefined {
  if (!text(assertion.id)) {
    return "assertion-has-no-id";
  }
  if (!VERDICT_VOCABULARY.includes(assertion.verdict)) {
    return "verdict-is-not-in-the-report-vocabulary";
  }
  if (!KIND_VOCABULARY.includes(assertion.kind)) {
    return "kind-is-not-in-the-report-vocabulary";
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

type Claim = "pass" | "not-applicable";

/**
 * THE evidence check. A pass and a not-applicable both rest on role evidence and on the report's own case result, and
 * both are held to the same things here, so a rule added for one cannot be forgotten for the other. Everything the report
 * says about an assertion is checked against what the suite's tables say that assertion is:
 *  - the assertion is one the suite defines (a procedure or a registered single-role case); any other id is never credited;
 *  - evidence is listed, only for roles the report claims and the assertion binds, with the outcome the claim needs
 *    (tested for a pass, not-applicable for a not-applicable);
 *  - the assertion binds at least one claimed role (a claim about roles the report does not hold is out of role for it,
 *    never a pass), and every such role has evidence;
 *  - the assertion's kind is the kind the suite's table gives it, and equals the kind of the case observation it rests on;
 *  - a case result exists and agrees (outcome, kind), except for a review procedure, which has no case.
 * What only one claim needs (an open reason, a complete deployment, a Core condition and sourced absence) stays with it.
 */
function evidenceBreak(row: Row, claim: Claim): string | undefined {
  const { assertion, caseResult } = row;
  const defined = DEFINED.get(String(assertion.id));
  if (!defined) {
    return `${claim}-names-an-assertion-the-suite-does-not-define`;
  }
  const evidence = rows(assertion.evidenceByRole);
  if (evidence.length === 0) {
    return `${claim}-without-any-role-evidence`;
  }
  if (evidence.some(({ role }) => !row.reportedRoles.includes(role))) {
    return `${claim}-evidence-names-a-role-the-report-does-not-claim`;
  }
  if (new Set(evidence.map(({ role }) => role)).size !== evidence.length) {
    return `${claim}-evidence-names-a-role-twice`;
  }
  if (evidence.some(({ role }) => !(defined.roles as readonly unknown[]).includes(role))) {
    return `${claim}-evidence-names-a-role-the-assertion-does-not-bind`;
  }
  const bound = defined.roles.filter((role) => row.reportedRoles.includes(role));
  if (bound.length === 0) {
    return `${claim}-on-an-assertion-whose-roles-the-report-does-not-claim`;
  }
  const covered = new Set(evidence.map(({ role }) => role));
  const uncovered = bound.filter((role) => !covered.has(role));
  if (uncovered.length > 0) {
    return `${claim}-has-no-evidence-for-a-claimed-role-it-binds: ${uncovered.join(", ")}`;
  }
  const outcome = claim === "pass" ? "tested" : "not-applicable";
  if (!evidence.every((entry) => entry.outcome === outcome)) {
    return claim === "pass" ? "pass-without-tested-evidence" : "not-applicable-without-role-evidence-that-agrees";
  }
  if (!defined.kinds.has(String(assertion.kind))) {
    return "kind-differs-from-the-suites-table";
  }
  if (!caseResult) {
    return defined.review ? undefined : `${claim}-without-a-case-result`;
  }
  if (caseResult.outcome !== (claim === "pass" ? "pass" : "not-applicable")) {
    return claim === "pass"
      ? `pass-over-a-${String(caseResult.outcome)}-case`
      : "not-applicable-contradicted-by-its-case-result";
  }
  return object(caseResult.observation).kind === assertion.kind ? undefined : "case-observation-does-not-match-the-assertion-kind";
}

/**
 * What only a pass needs, beyond the shared evidence: nothing the suite's table forbids a pass for, no reason left over,
 * an observation that is the case's own, and a complete deployment where the kind is adapter-observed.
 */
function passBreak(row: Row, shareable = false): string | undefined {
  const { assertion, caseResult } = row;
  if (assertion.verdict !== "pass") {
    return undefined;
  }
  const defined = DEFINED.get(String(assertion.id));
  if (defined?.condition && PROCESSING_CONDITIONS.includes(defined.condition)) {
    return "processing-profile-assertion-passed";
  }
  if (defined?.review) {
    // A review procedure is decided by a recorded review, and the suite's own reading of it is never a pass.
    return "pass-over-a-review-procedure-the-suite-never-passes";
  }
  const shared = evidenceBreak(row, "pass");
  if (shared) {
    return shared;
  }
  if (Array.isArray(assertion.reasons) && assertion.reasons.length > 0) {
    return "pass-with-an-open-reason";
  }
  if (shareable ? assertion.observation !== undefined : !sameJson(assertion.observation, caseResult?.observation)) {
    // The full report carries the case's own observation on its assertion; the shareable form carries none.
    return shareable ? "shareable-assertion-carries-an-observation-the-form-omits" : "assertion-observation-differs-from-its-case-result";
  }
  const observation = object(assertion.observation);
  if (assertion.kind === "adapter-observed" && !shareable) {
    // The full report carries the deployment for an adapter-observed pass; one that is missing or incomplete is not a pass.
    if (!isRecord(observation.deployment)) {
      return "adapter-observed-pass-without-a-deployment";
    }
    if (incompleteDeployment(observation.deployment)) {
      return "adapter-observed-pass-without-a-complete-deployment";
    }
  }
  return undefined;
}

const SHAREABLE_OMITS_EVIDENCE = "evidence-not-carried-by-the-shareable-form";

/**
 * Which Core record's condition can excuse a not-applicable case in a scenario. A scenario with a record of its own is
 * excused only by that record's condition: O9 by O9a-1, C7 by C7-2. The generic HD-test-2 condition ("an unsupported
 * optional capability") excuses only a scenario that has no record of its own; it is never added to one that has, so it
 * cannot be copied onto a record it does not belong to. The suite's record data holds each condition; free text is never
 * compared.
 */
const SCENARIO_CONDITION_RECORD: Readonly<Record<string, string>> = { O9: "O9a-1", O9a: "O9a-1", C7: "C7-2" };

function excusingRecords(scenario: string) {
  const own = SCENARIO_CONDITION_RECORD[scenario];
  return [requirementRecord(own ?? "HD-test-2")];
}

/** A case's not-applicable: the condition must be the Core condition of an excusing record, with sourced evidence. */
function caseNotApplicable(row: Row, shareable: boolean): string | undefined {
  const { assertion, caseResult, scenario } = row;
  if (!caseResult) {
    return "not-applicable-without-a-case-result";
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
  // The suite writes the detail of a procedure from its own step text; the full form names the inventory source in it.
  const detailIs = (source: string | undefined) =>
    assertion.detail === (source === undefined ? procedure.steps : `The adapter declares an empty profile inventory (${source}). ${procedure.steps}`);
  if (text(sourced.source)) {
    if (!text(assertion.detail)) {
      return "not-applicable-without-an-observation";
    }
    return detailIs(sourced.source) ? undefined : "not-applicable-detail-is-not-the-suites-procedure-text-with-its-source";
  }
  if (text(sourced.sourceSha256) && shareable) {
    return detailIs(undefined) ? SHAREABLE_OMITS_EVIDENCE : "not-applicable-detail-is-not-the-suites-procedure-text";
  }
  return "not-applicable-without-a-sourced-absence";
}

/** Not applicable needs a Core condition, sourced evidence the condition is absent, and role evidence that agrees. */
function notApplicableBreak(row: Row, shareable = false): string | undefined {
  const { assertion, caseResult } = row;
  if (assertion.verdict !== "not-applicable") {
    return caseResult?.outcome === "not-applicable" ? "not-applicable-case-reported-as-another-verdict" : undefined;
  }
  const shared = evidenceBreak(row, "not-applicable");
  if (shared) {
    return shared;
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
function passRule(name: string, rule: string, list: readonly Row[], formProblems: readonly string[], shareable: boolean): Finding {
  if (formProblems.length > 0) {
    return { rule, status: "fail", reason: `report-form-defect: ${formProblems.join("; ")}` };
  }
  const finding = group(name, rule, list, (row) => passBreak(row, shareable));
  return finding.status === "pass" && !list.some(({ assertion }) => assertion.verdict === "pass")
    ? { rule, status: "incomplete", reason: `no-assertion-in-scope-claims-a-pass: ${name}` }
    : finding;
}

/** A report whose own form is broken (an id twice, a member of the wrong type) fails every rule that reads its rows. */
function ruledByForm(finding: Finding, formProblems: readonly string[]): Finding {
  return formProblems.length > 0
    ? { rule: finding.rule, status: "fail", reason: `report-form-defect: ${formProblems.join("; ")}` }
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

/** A scenario's rule judges every claim in it: a pass (which a processing-profile assertion may never be) and a not-applicable. */
function processingBreak(row: Row, shareable: boolean): string | undefined {
  return passBreak(row, shareable) ?? notApplicableBreak(row, shareable);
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
  const procedures = proceduresInScope(roles);
  const missing: string[] = [];
  for (const scenario of SECTION_9_SCENARIOS) {
    if (!scenario.roles.some((role) => roles.has(role))) {
      continue;
    }
    const reported = new Set(rows(scenarios.get(scenario.id)?.assertions).map(({ id }) => String(id)));
    const own = procedures.filter((id) => id.startsWith(`${scenario.id}.`));
    // The expected cases come from the suite's own registered cases, never from the report's own list: a report that
    // drops a case together with its row must still be seen to lack it.
    const registered = [...DEFINED]
      .filter(([, defined]) => !defined.review && defined.scenario === scenario.id && defined.roles.some((role) => roles.has(role)))
      .map(([id]) => id);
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
  const { rows: all, formProblems } = readRows(document, roles);
  const ruled = (finding: Finding): Finding => ruledByForm(finding, formProblems);
  const findings: Finding[] = [
    passRule(
      "scenarios P, C and D",
      "HD-report-2",
      all.filter(({ scenario }) => !scenario.startsWith("O")),
      formProblems,
      shareable
    ),
    passRule(
      "independent-recipient scenarios O",
      "IR-report-2",
      all.filter(({ scenario }) => scenario.startsWith("O")),
      formProblems,
      shareable
    ),
    ruled(failureDomainFinding(all)),
    ruled(notApplicableFinding(all, shareable)),
    ruled(
      group(
        "scenario C7",
        "C7-2",
        all.filter(({ scenario }) => scenario === "C7"),
        (row) => processingBreak(row, shareable)
      )
    ),
    ruled(
      group(
        "scenario O9",
        "O9a-1",
        all.filter(({ scenario }) => scenario.startsWith("O9")),
        (row) => processingBreak(row, shareable)
      )
    ),
    ruled(observedPassFinding("C2-2", all, scope, shareable)),
    ruled(observedPassFinding("C2-3", all, scope, shareable)),
    ruled(observedPassFinding("C8-4", all, scope, shareable)),
    ruled(unobservedPathFinding(all, scope, shareable)),
    ruled(subcaseFinding(document, roles)),
  ];
  return inspection("conformance-report-publisher", "report-verdicts", bytes, findings);
}
