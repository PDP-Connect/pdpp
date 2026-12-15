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
import { SECTION_9_SCENARIOS, section9ScenarioId } from "../report/section9-scenarios.ts";
import type { Role } from "../requirements/catalog.ts";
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
  readonly scenario: string;
}

function readRows(document: Record<string, unknown>): Row[] {
  const cases = new Map<unknown, Record<string, unknown>>();
  for (const result of [...rows(document.clauseCases), ...rows(document.requirements).flatMap((r) => rows(r.cases))]) {
    cases.set(result.caseId, result);
  }
  return rows(document.section9Scenarios).flatMap((scenario) =>
    rows(scenario.assertions).map((assertion) => ({
      scenario: String(scenario.id),
      assertion,
      caseResult: cases.get(assertion.id),
    }))
  );
}

const roleOutcomes = ({ assertion }: Row) => rows(assertion.evidenceByRole).map(({ outcome }) => outcome);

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

/** Not applicable needs a Core condition and evidence the condition is absent; a pass never stands where it was. */
function notApplicableBreak(row: Row, shareable = false): string | undefined {
  const { assertion, caseResult } = row;
  if (assertion.verdict !== "not-applicable") {
    return caseResult?.outcome === "not-applicable" ? "not-applicable-case-reported-as-another-verdict" : undefined;
  }
  const applicability = object(caseResult?.applicability);
  const sourced = object(assertion.sourcedAbsence);
  // A condition Core names, and evidence the condition is absent: an observation from a named source.
  if (!(text(object(applicability.condition).condition) || text(assertion.applicableWhen))) {
    return "not-applicable-without-a-condition";
  }
  const observed = rows(applicability.evidence).some(({ source, observation }) => text(source) && text(observation));
  if (!(observed || text(sourced.source) || text(sourced.sourceSha256))) {
    // The shareable form is defined without the evidence rows: absent there, the check cannot see it either way.
    return shareable ? SHAREABLE_OMITS_EVIDENCE : "not-applicable-without-evidence-the-condition-is-absent";
  }
  return roleOutcomes(row).every((outcome) => outcome === "not-applicable")
    ? undefined
    : "not-applicable-contradicted-by-role-evidence";
}

function group(name: string, rule: string, list: readonly Row[], breakOf: (row: Row) => string | undefined): Finding {
  if (list.length === 0) {
    return { rule, status: "incomplete", reason: `no-assertion-in-scope: ${name}` };
  }
  const broken = list.flatMap((row) => {
    const why = breakOf(row);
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
  const all = readRows(document);
  const findings: Finding[] = [
    group(
      "scenarios P, C and D",
      "HD-report-2",
      all.filter(({ scenario }) => !scenario.startsWith("O")),
      passBreak
    ),
    group(
      "independent-recipient scenarios O",
      "IR-report-2",
      all.filter(({ scenario }) => scenario.startsWith("O")),
      passBreak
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
