// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Core 9 tells a conformance report publisher what a report may call a pass. This check reads one published report
// and tests each assertion's verdict against the case result the report itself carries. It does not rerun anything.
// It never says a deployment passed. It says whether the report claims more than its own evidence supports.

import type { DocumentInspection, Finding } from "./finding.ts";
import { inspection, object, parseDocument, rows, text } from "./finding.ts";

export const REPORT_VERDICT_RULES = [
  "HD-report-2",
  "IR-report-2",
  "HD-report-3",
  "HD-test-2",
  "C7-2",
  "O9a-1",
] as const;

const PROCESSING_CONDITIONS = [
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
  if (!roleOutcomes(row).every((outcome) => outcome === "tested")) {
    return "pass-without-tested-evidence";
  }
  if (Array.isArray(assertion.reasons) && assertion.reasons.length > 0) {
    return "pass-with-an-open-reason";
  }
  if (caseResult && caseResult.outcome !== "pass") {
    return `pass-over-a-${String(caseResult.outcome)}-case`;
  }
  const deployment = object(object(assertion.observation).deployment);
  if (assertion.kind === "adapter-observed" && "deployment" in object(assertion.observation)) {
    const surfaces = [deployment.operationSurfaces, deployment.storageSurfaces];
    const unverified = Array.isArray(deployment.unverified) && deployment.unverified.length > 0;
    if (!text(deployment.adapterId) || surfaces.some((list) => !(Array.isArray(list) && list.length)) || unverified) {
      return "adapter-observed-pass-without-a-complete-deployment";
    }
  }
  return undefined;
}

/** Not applicable needs a Core condition and evidence the condition is absent; a pass never stands where it was. */
function notApplicableBreak(row: Row): string | undefined {
  const { assertion, caseResult } = row;
  if (assertion.verdict !== "not-applicable") {
    return caseResult?.outcome === "not-applicable" ? "not-applicable-case-reported-as-another-verdict" : undefined;
  }
  const condition = object(object(caseResult?.applicability).condition);
  const sourced = object(assertion.sourcedAbsence);
  if (!(text(condition.condition) || sourced.source || sourced.sourceSha256)) {
    return "not-applicable-without-a-condition-or-evidence";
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
    return why ? [`${String(row.assertion.id)} ${why}`] : [];
  });
  return broken.length
    ? { rule, status: "fail", reason: broken.join("; ") }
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
    return !(Array.isArray(domains) && domains.length > 0);
  });
  return empty.length
    ? {
        rule: "HD-report-3",
        status: "fail",
        reason: `no-storage-failure-domain-named: ${empty.map(({ assertion }) => String(assertion.id)).join(", ")}`,
      }
    : { rule: "HD-report-3", status: "pass", reason: "every-observed-pass-names-its-failure-domains" };
}

function notApplicableFinding(list: readonly Row[]): Finding {
  const observed = list.some(
    ({ assertion, caseResult }) => assertion.verdict === "not-applicable" || caseResult?.outcome === "not-applicable"
  );
  return observed
    ? group("every scenario", "HD-test-2", list, notApplicableBreak)
    : { rule: "HD-test-2", status: "incomplete", reason: "no-not-applicable-assertion-in-the-document" };
}

/** A procedure that depends on a processing profile cannot pass, and not-applicable there needs its inventory source. */
function processingBreak(row: Row): string | undefined {
  const { assertion } = row;
  const processing = PROCESSING_CONDITIONS.includes(String(assertion.applicableWhen));
  if (processing && assertion.verdict === "pass") {
    return "processing-profile-assertion-passed";
  }
  return passBreak(row) ?? notApplicableBreak(row);
}

/** Evaluate one published report document. */
export function inspectReportVerdicts(bytes: Uint8Array): DocumentInspection {
  const all = readRows(parseDocument(bytes));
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
    notApplicableFinding(all),
    group(
      "scenario C7",
      "C7-2",
      all.filter(({ scenario }) => scenario === "C7"),
      processingBreak
    ),
    group(
      "scenario O9",
      "O9a-1",
      all.filter(({ scenario }) => scenario.startsWith("O9")),
      processingBreak
    ),
  ];
  return inspection("conformance-report-publisher", "report-verdicts", bytes, findings);
}
