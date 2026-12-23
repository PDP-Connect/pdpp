// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ClauseGuide } from "./data.ts";

const HASH = /^[a-f0-9]{64}$/u;
const REPORT_VERSION = /^\d{1,3}$/u;
// The six verdicts of the suite's report format 3, and Not applicable.
const OUTCOMES = ["pass", "warning", "fail", "inconclusive", "not-run", "error", "not-applicable"] as const;
type Outcome = (typeof OUTCOMES)[number];
// What a MUST clause that did not pass reads as when no case failed it: a verdict, or Uncovered.
const PENDING = ["warning", "inconclusive", "not-run", "error", "uncovered"] as const;
type Pending = (typeof PENDING)[number];
type ReportPlans = Record<string, { cases: Record<string, string>; clauses: Record<string, ClauseGuide> }>;

export class CoreReportVersionMismatch extends Error {}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("This file is missing a required report field.");
  }
  return value as Record<string, unknown>;
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error("This file is missing a required report list.");
  }
  return value;
}

function readClauseResults(summary: Record<string, unknown>, known: ReadonlyMap<string, ClauseGuide>) {
  const seen = new Set<string>();
  function row(clauseId: unknown, outcome: "fail" | Pending) {
    const clause = typeof clauseId === "string" ? known.get(clauseId) : undefined;
    if (typeof clauseId !== "string" || !clause || seen.has(clauseId)) {
      throw new Error("This report lists a repeated MUST clause or a MUST clause outside its declared plan.");
    }
    seen.add(clauseId);
    return { ...clause, id: clauseId, outcome };
  }
  return [
    ...array(summary.failedMustClauses).map((id) => row(id, "fail")),
    ...array(summary.incompleteMustClauses).map((entry) => {
      const { clauseId, result } = object(entry);
      if (!PENDING.includes(result as Pending)) {
        throw new Error("This report has an invalid verdict for incomplete MUST evidence.");
      }
      return row(clauseId, result as Pending);
    }),
  ];
}

function readReadiness(value: unknown, roles: readonly string[], plans: ReportPlans) {
  const seen = new Set<string>();
  const knownRoles = new Set(roles);
  const invalid = () => new Error("This report gives an invalid evidence readiness count or scope.");
  const readiness = array(value).map((entry) => {
    const { role, tested, reviewed, pending, failed, notApplicable } = object(entry);
    const counts = [tested, reviewed, pending, failed, notApplicable];
    if (
      typeof role !== "string" ||
      !knownRoles.has(role) ||
      seen.has(role) ||
      !counts.every((count): count is number => typeof count === "number" && Number.isSafeInteger(count) && count >= 0)
    ) {
      throw invalid();
    }
    const plan = plans[role];
    if (!plan || counts.reduce((left, right) => left + right, 0) !== Object.keys(plan.clauses).length) {
      throw invalid();
    }
    seen.add(role);
    return {
      role,
      tested: tested as number,
      reviewed: reviewed as number,
      pending: pending as number,
      failed: failed as number,
      notApplicable: notApplicable as number,
    };
  });
  if (seen.size !== roles.length) {
    throw invalid();
  }
  return readiness;
}

function validateClauseCounts(
  openClauses: ReturnType<typeof readClauseResults>,
  readiness: ReturnType<typeof readReadiness>,
  plans: ReportPlans
) {
  const includes = (role: string, id: string) => Object.hasOwn(plans[role]?.clauses ?? {}, id);
  const failedClauses = openClauses.filter(({ outcome }) => outcome === "fail");
  // Review can add role failures, and several roles can share a clause.
  if (
    failedClauses.length > readiness.reduce((total, role) => total + role.failed, 0) ||
    failedClauses.some(({ id }) => !readiness.some(({ role, failed }) => failed > 0 && includes(role, id))) ||
    readiness.some(({ role, pending }) => pending > openClauses.filter(({ id }) => includes(role, id)).length)
  ) {
    throw new Error("The reported readiness counts contradict the listed Core clauses.");
  }
}

function checkReportVersion(report: Record<string, unknown>, suiteSha: string, specSha: string) {
  if (report.disclosure !== "shareable") {
    throw new Error("Choose the shareable report written by --json. Private diagnostics stay in your terminal.");
  }
  if (report.reportVersion !== "3") {
    if (typeof report.reportVersion === "string" && REPORT_VERSION.test(report.reportVersion)) {
      throw new CoreReportVersionMismatch(
        `This report uses report format ${report.reportVersion}. This page opens format 3.`
      );
    }
    throw new Error("This report is missing a valid format version.");
  }
  const reportSuite = object(report.suite).sha256;
  const reportSpec = object(report.spec).sha256;
  if (
    typeof reportSuite !== "string" ||
    !HASH.test(reportSuite) ||
    typeof reportSpec !== "string" ||
    !HASH.test(reportSpec)
  ) {
    throw new Error("This report is missing a valid suite or Core digest.");
  }
  if (reportSuite !== suiteSha && reportSpec !== specSha) {
    throw new CoreReportVersionMismatch("This report uses different suite and Core revisions.");
  }
  if (reportSuite !== suiteSha) {
    throw new CoreReportVersionMismatch("This report uses a different suite revision.");
  }
  if (reportSpec !== specSha) {
    throw new CoreReportVersionMismatch("This report uses a different Core revision.");
  }
}

export function parseReport(value: unknown, suiteSha: string, specSha: string, plans: ReportPlans) {
  const report = object(value);
  checkReportVersion(report, suiteSha, specSha);
  const target = object(report.target);
  const run = object(report.run);
  if (typeof target.id !== "string" || !target.id.startsWith("sha256:") || !HASH.test(target.id.slice(7))) {
    throw new Error("This report is missing the shareable target identifier.");
  }
  const targetVersion = target.version;
  if (typeof targetVersion !== "string" || !targetVersion.startsWith("sha256:") || !HASH.test(targetVersion.slice(7))) {
    throw new Error("This report is missing a valid reported target version digest.");
  }
  let reviewIdentity: { deploymentSha256: string; adapterFixtureSha256: string } | undefined;
  if (target.reviewIdentity !== undefined) {
    const { deploymentSha256, adapterFixtureSha256 } = object(target.reviewIdentity);
    if (
      typeof deploymentSha256 !== "string" ||
      !HASH.test(deploymentSha256) ||
      typeof adapterFixtureSha256 !== "string" ||
      !HASH.test(adapterFixtureSha256)
    ) {
      throw new Error("This report is missing valid reported deployment and adapter fixture digests.");
    }
    reviewIdentity = { deploymentSha256, adapterFixtureSha256 };
  }
  const roles = array(target.roles);
  if (roles.length === 0 || roles.some((role) => typeof role !== "string" || !Object.hasOwn(plans, role))) {
    throw new Error("This report names an unknown Core role.");
  }
  if (new Set(roles).size !== roles.length) {
    throw new Error("This report lists a duplicate Core role.");
  }
  const typedRoles = roles as string[];
  const known = new Map(typedRoles.flatMap((role) => Object.entries(plans[role]?.cases ?? {})));
  const rows = array(report.requirements).flatMap((item) => array(object(item).cases));
  rows.push(...array(report.clauseCases));
  if (rows.length === 0) {
    throw new Error("This report contains no case results. Run a Core case or role and import its shareable JSON.");
  }
  const seen = new Set<string>();
  const counts: Record<Outcome, number> = {
    pass: 0,
    warning: 0,
    fail: 0,
    inconclusive: 0,
    "not-run": 0,
    error: 0,
    "not-applicable": 0,
  };
  const cases = rows.map((item) => {
    const { caseId, outcome, httpStatuses } = object(item);
    if (
      typeof caseId !== "string" ||
      !known.has(caseId) ||
      seen.has(caseId) ||
      !OUTCOMES.includes(outcome as Outcome)
    ) {
      throw new Error("This report contains a case or verdict outside its declared plan.");
    }
    seen.add(caseId);
    counts[outcome as Outcome] += 1;
    const statuses = Array.isArray(httpStatuses)
      ? httpStatuses.filter((code): code is number => Number.isInteger(code) && code >= 100 && code <= 599)
      : [];
    return { id: caseId, assertion: known.get(caseId), outcome: outcome as Outcome, statuses };
  });
  const selected = run.selectedCaseId;
  if (selected !== undefined && (typeof selected !== "string" || cases.length !== 1 || cases[0]?.id !== selected)) {
    throw new Error("The report’s selected case does not match its observations.");
  }
  const knownClauses = new Map(typedRoles.flatMap((role) => Object.entries(plans[role]?.clauses ?? {})));
  const openClauses = readClauseResults(object(report.summary), knownClauses);
  const readiness = readReadiness(report.evidenceReadiness, typedRoles, plans);
  validateClauseCounts(openClauses, readiness, plans);
  return {
    target: target.id,
    targetVersion,
    ...(reviewIdentity ? { reviewIdentity } : {}),
    roles: typedRoles,
    cases,
    caseCounts: {
      passed: counts.pass,
      failed: counts.fail,
      warning: counts.warning,
      inconclusive: counts.inconclusive,
      notRun: counts["not-run"],
      error: counts.error,
      notApplicable: counts["not-applicable"],
    },
    missing: known.size - seen.size,
    selected,
    openClauses,
    readiness,
  };
}
