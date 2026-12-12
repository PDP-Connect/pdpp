// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The conformance page as a conformance report. A run does not claim conformance-report-publisher, so its assessment
// marks every report-publisher record not applicable by role. The programme that publishes the joined page does carry
// that role, so the page join decides those records with the suite's own report checks, run over the joined assessment
// itself. Nothing here judges a report: each verdict is a finding of `inspectReportClassification` or
// `inspectReportVerdicts`, unchanged. A record the suite has no check for (the maintainers' list) stays uncovered.
// A decided row takes the finding's status as its verdict without the level fold (`foldLevel`): every report-publisher
// record is `must` or a normative statement, so the fold would not change one; a `should` or `may` record would need it.

import type { Finding, FindingStatus } from "../publisher/finding.ts";
import { classificationStatus } from "../publisher/finding.ts";
import { PUBLISHER_RECORDS } from "../publisher/records.ts";
import { assessmentRoles, scenarioRoles } from "../publisher/report-scope.ts";
import { inspectReportVerdicts } from "../publisher/report-verdicts.ts";
import { requirementRecord } from "../requirements/records/index.ts";
import { inspectReportClassification } from "./classification.ts";
import type { AssessmentReport, RecordResult } from "./record-result.ts";
import { assessmentExitCode, countRecords } from "./result.ts";
import { reason } from "./verdict.ts";

const ROLE = "conformance-report-publisher";
const CLASSIFICATION_RULE: Readonly<Record<string, string>> = { "9.4-1": "HD-report-1", "9.5-1": "IR-report-1" };

/** The report-publisher records, in catalogue order. */
export const REPORT_PUBLISHER_RECORDS = PUBLISHER_RECORDS.filter(({ id }) => requirementRecord(id).role === ROLE);

/** The suite's report findings on one assessment, by rule. */
export function reportPublisherFindings(report: AssessmentReport): ReadonlyMap<string, Finding> {
  const bytes = new TextEncoder().encode(JSON.stringify(report));
  const findings = new Map<string, Finding>();
  for (const check of inspectReportClassification(bytes).checks) {
    const rule = CLASSIFICATION_RULE[check.clauseId];
    if (rule) {
      const unclassified = check.invalid.length ? `; unclassified: ${check.invalid.join(", ")}` : "";
      findings.set(rule, {
        rule,
        status: classificationStatus(check.status),
        reason: `classification of ${check.scenariosChecked} scenario(s)${unclassified}`,
      });
    }
  }
  for (const finding of inspectReportVerdicts(bytes).findings) {
    findings.set(finding.rule, finding);
  }
  return findings;
}

/**
 * The row as the suite's finding decides it. The verdict is the programme's own check over the report, not an
 * observation of the product, so its mode is `judged:programme` and it cites the deciding check as its case.
 */
function decided(row: RecordResult, finding: Finding, claimed: ReadonlySet<string>, check: string): RecordResult {
  const base = {
    record: row.record,
    caseIds: [check],
    ...(row.declaredAnswer && { declaredAnswer: row.declaredAnswer }),
  };
  switch (finding.status) {
    case "pass":
      return { ...base, state: "selected", verdict: "pass", reasons: [], evidenceMode: "judged:programme" };
    case "fail":
      return {
        ...base,
        state: "selected",
        verdict: "fail",
        reasons: [reason.violation(finding.reason)],
        evidenceMode: "judged:programme",
      };
    case "incomplete":
      return {
        ...base,
        state: "selected",
        verdict: "not-run",
        reasons: [reason.input("report-evidence", finding.reason)],
        evidenceMode: "judged:programme",
      };
    case "not-applicable": {
      // The check finds the rule's scenario names no claimed role; the basis is that role, as for any unclaimed role.
      const role = scenarioRoles(finding.rule.split("-")[0] ?? "").find((name) => !claimed.has(name));
      if (!role) {
        throw new Error(
          `${finding.rule}: the suite found it not applicable, but its scenario names no unclaimed role.`
        );
      }
      const condition = finding.condition && { condition: finding.condition };
      return {
        ...base,
        caseIds: row.caseIds,
        state: "not-applicable",
        basis: { code: `role:${role}`, role, ...condition },
      };
    }
    default:
      throw new Error(`${finding.rule}: unknown finding status ${String(finding.status satisfies never)}.`);
  }
}

/**
 * The assessment with its report-publisher records decided by the suite's report checks on that same assessment.
 * Only rows that are still not applicable by the report-publisher role change; any other row, field or record is kept.
 * A check the suite does not run leaves its record as it was. Counts and the exit code are recomputed by the suite's
 * own rules.
 */
export function withReportPublisherRecords(report: AssessmentReport): AssessmentReport {
  const findings = reportPublisherFindings(report);
  const claimed = assessmentRoles(report.records as unknown as Record<string, unknown>[]);
  const ending = new Map(REPORT_PUBLISHER_RECORDS.map((entry) => [entry.id, entry]));
  const records = report.records.map((row): RecordResult => {
    const entry = ending.get(row.record.id);
    if (!entry || row.state !== "not-applicable" || row.basis.code !== `role:${ROLE}`) {
      return row;
    }
    if (entry.ending === "maintainers") {
      return {
        record: row.record,
        caseIds: row.caseIds,
        ...(row.declaredAnswer && { declaredAnswer: row.declaredAnswer }),
        state: "uncovered",
        why: "no-case",
        text: entry.basis,
      };
    }
    const finding = findings.get(row.record.id);
    return finding && entry.caseId ? decided(row, finding, claimed, entry.caseId) : row;
  });
  const exitCode = assessmentExitCode(report.subject, records, report.statementMismatch);
  // The page claims the report-publisher role, so a publisher record it could not decide keeps the page incomplete.
  const undecided = REPORT_PUBLISHER_RECORDS.some(({ id }) => {
    const row = records.find((candidate) => candidate.record.id === id);
    return outcomeOf(row) === "not-decided";
  });
  return { ...report, records, counts: countRecords(records), exitCode: exitCode === 0 && undecided ? 2 : exitCode };
}

type PageOutcome = FindingStatus | "maintainers" | "not-decided";

function outcomeOf(row: RecordResult | undefined): PageOutcome {
  if (!row) {
    return "not-decided";
  }
  if (row.state === "uncovered") {
    return "maintainers";
  }
  if (row.state === "not-applicable") {
    return row.basis.code === `role:${ROLE}` ? "not-decided" : "not-applicable";
  }
  if (row.verdict === "pass" || row.verdict === "fail") {
    return row.verdict;
  }
  return "incomplete";
}

function whyOf(row: RecordResult | undefined): string {
  if (!row) {
    return "no row on the page";
  }
  if (row.state === "selected") {
    return row.reasons.map(({ text }) => text).join("; ") || "pass";
  }
  return row.state === "uncovered" ? row.text : row.basis.code;
}

/** One line per report-publisher record (`<id>\t<outcome>\t<the suite's reason>`), then the totals line. */
export function pageJoinLines(report: AssessmentReport): readonly string[] {
  const byId = new Map(report.records.map((row) => [row.record.id, row]));
  const totals = new Map<PageOutcome, number>();
  const lines = REPORT_PUBLISHER_RECORDS.map(({ id }) => {
    const row = byId.get(id);
    const outcome = outcomeOf(row);
    totals.set(outcome, (totals.get(outcome) ?? 0) + 1);
    return `${id}\t${outcome}\t${whyOf(row)}`;
  });
  const order: PageOutcome[] = ["pass", "fail", "not-applicable", "incomplete", "maintainers", "not-decided"];
  const total = order
    .filter((key) => totals.get(key))
    .map((key) => `${key} ${totals.get(key)}`)
    .join(", ");
  return [...lines, `report-publisher records ${REPORT_PUBLISHER_RECORDS.length}: ${total}`];
}
