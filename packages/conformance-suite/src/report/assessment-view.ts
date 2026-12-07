// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import type { AssessedAssertion, AssessmentReport, RecordAssessment } from "./result.ts";

// View values are safe as HTML text, and cannot inject terminal control sequences.
export function assessmentText(value: string): string {
  return (
    value
      // biome-ignore lint/suspicious/noControlCharactersInRegex: this sanitizer exists to strip control characters.
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu, " ")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
  );
}

/** Check the record/assertion join before accepting a successful imported report. */
function hasCompleteCoverage(report: AssessmentReport, required: readonly RecordAssessment[]): boolean {
  if (!(report.subject.id.trim() && report.subject.version.trim() && required.length && report.required.length)) {
    return false;
  }
  const remaining = new Map(report.required.map((assertion) => [assertion.caseId, assertion]));
  if (
    remaining.size !== report.required.length ||
    new Set(required.map(({ record }) => record.id)).size !== required.length
  ) {
    return false;
  }
  for (const { record, basis, caseIds, outcome } of required) {
    if (basis !== "cases" || caseIds.length === 0) {
      return false;
    }
    let passed = false;
    for (const caseId of caseIds) {
      const assertion = remaining.get(caseId);
      if (
        !assertion ||
        assertion.requirement.id !== record.id ||
        assertion.requirement.role !== record.role ||
        assertion.requirement.level !== record.level ||
        assertion.requirement.coreLine !== record.coreLine ||
        (assertion.outcome !== "pass" && assertion.outcome !== "not-applicable") ||
        !assertion.evidence.some(({ source, observation }) => source.trim() && observation.trim())
      ) {
        return false;
      }
      passed ||= assertion.outcome === "pass";
      remaining.delete(caseId);
    }
    if (outcome !== (passed ? "pass" : "not-applicable")) {
      return false;
    }
  }
  return remaining.size === 0;
}

function verdictText(implied: 0 | 1 | 2, unverified: number, suiteSide: number, notTested: number): string {
  if (implied === 0) {
    return "every required assertion passed or is not applicable with evidence";
  }
  if (implied === 1) {
    return "at least one required assertion failed";
  }
  if (unverified === 0 && notTested > 0) {
    return `assessment incomplete (${notTested} required records are not tested directly; each states its reason)`;
  }
  if (unverified === 0) {
    return "assessment incomplete (required records, assertion evidence or subject identity are missing or inconsistent)";
  }
  return `assessment incomplete (${unverified} Not verified: ${suiteSide} need a suite case, ${unverified - suiteSide} need an input from the target)`;
}

function signedStatementLabel(screened: boolean, kind: string): string {
  if (!screened) {
    return "Not screened, not counted";
  }
  return kind === "reviewed" ? "Attested — reviewed" : "Attested, not reviewed";
}

function assertionView(assertion: AssessedAssertion) {
  const common = {
    caseId: assessmentText(assertion.caseId),
    requirementId: assessmentText(assertion.requirement.id),
    role: assessmentText(assertion.requirement.role),
    coreLine: assertion.requirement.coreLine,
    coreText: assessmentText(assertion.requirement.text),
    outcome: assertion.outcome,
  };
  // biome-ignore lint/style/useDefaultSwitchClause: exhaustive over the outcome union; a default would hide a newly added outcome from the compiler.
  switch (assertion.outcome) {
    case "not-verified":
      return { ...common, missingInput: assessmentText(assertion.missingInput) };
    case "not-applicable":
      return {
        ...common,
        condition: { coreLine: assertion.condition.coreLine, condition: assessmentText(assertion.condition.condition) },
        evidence: assertion.evidence.map(({ source, observation }) => ({
          source: assessmentText(source),
          observation: assessmentText(observation),
        })),
      };
    case "fail":
      return {
        ...common,
        detail: assessmentText(assertion.detail),
        evidence: assertion.evidence.map(({ source, observation }) => ({
          source: assessmentText(source),
          observation: assessmentText(observation),
        })),
      };
    case "pass":
      return {
        ...common,
        evidence: assertion.evidence.map(({ source, observation }) => ({
          source: assessmentText(source),
          observation: assessmentText(observation),
        })),
      };
  }
}

const isRequiredLevel = (level: string) => !(level === "should" || level === "should-not" || level === "may");

/** A Core record that states no duty: its reason stands in for a verdict. */
function notTestedView({ record, reason }: RecordAssessment) {
  return {
    requirementId: assessmentText(record.id),
    coreLine: record.coreLine,
    coreText: assessmentText(record.text),
    reason: assessmentText(reason ?? ""),
  };
}

/** A MAY record no case judged: a permission, listed so it is shown and never counted as a gap. */
function optionalView({ record }: RecordAssessment) {
  return {
    requirementId: assessmentText(record.id),
    role: assessmentText(record.role),
    coreLine: record.coreLine,
    coreText: assessmentText(record.text),
  };
}

/** A planned duty no case judged: it has no assertion to list, so the record names what is missing. */
function gapView({ record, basis, cause, missingInputs, blockedBy }: RecordAssessment) {
  return {
    requirementId: assessmentText(record.id),
    coreLine: record.coreLine,
    coreText: assessmentText(record.text),
    basis,
    cause: cause ?? "target",
    missingInputs: missingInputs.map(assessmentText),
    blockedBy: (blockedBy ?? []).map(assessmentText),
  };
}

export function assessmentView(report: AssessmentReport) {
  const required = report.records.filter(({ record }) => isRequiredLevel(record.level));
  const roles = [...new Set(required.map(({ record }) => record.role))].map((role) => {
    const records = required.filter((entry) => entry.record.role === role);
    const ids = new Set(records.map(({ record }) => record.id));
    const count = (outcome: RecordAssessment["outcome"]) => records.filter((r) => r.outcome === outcome).length;
    return {
      role: assessmentText(role),
      counts: {
        pass: count("pass"),
        fail: count("fail"),
        notApplicable: count("not-applicable"),
        notVerified: count("not-verified"),
        notTested: count("not-tested"),
        // Only a statement that passed the screen closes a slot. An unscreened report counts none.
        attested: new Set(
          (report.slots ?? [])
            .filter(({ requirementId }) => ids.has(requirementId))
            .map(({ requirementId }) => requirementId)
        ).size,
      },
      assertions: report.required.filter(({ requirement }) => requirement.role === role).map(assertionView),
      gaps: records.filter(({ basis, outcome }) => basis !== "cases" && outcome === "not-verified").map(gapView),
      notTested: records.filter(({ outcome }) => outcome === "not-tested").map(notTestedView),
    };
  });
  const unverified = required.filter((entry) => entry.outcome === "not-verified");
  const suiteSide = unverified.filter(({ cause }) => cause === "suite").length;
  // A failure at either level beats incomplete evidence, even if the stored exit code says otherwise.
  const failed =
    required.some(({ outcome }) => outcome === "fail") || report.required.some(({ outcome }) => outcome === "fail");
  let implied: 0 | 1 | 2 = 2;
  if (failed) {
    implied = 1;
  } else if (unverified.length === 0 && hasCompleteCoverage(report, required)) {
    implied = 0;
  }
  const exitCodeDisagrees = implied !== report.exitCode;
  const notTested = required.filter((entry) => entry.outcome === "not-tested").length;
  const headline = verdictText(implied, unverified.length, suiteSide, notTested);
  const verdict = exitCodeDisagrees
    ? `${headline}; the report's exit code ${report.exitCode} disagrees with its records (expected ${implied})`
    : headline;
  return {
    subject: {
      id: assessmentText(report.subject.id),
      version: assessmentText(report.subject.version),
      limits: report.subject.limits.map(assessmentText),
    },
    spec: {
      document: assessmentText(report.spec.document),
      version: assessmentText(report.spec.version),
      revision: assessmentText(report.spec.revision),
    },
    suite: report.suite && {
      name: assessmentText(report.suite.name),
      version: assessmentText(report.suite.version),
      revision: report.suite.revision === null ? null : assessmentText(report.suite.revision),
      dirty: report.suite.dirty,
    },
    scope: { inScope: report.counts.inScope, outOfScope: report.counts.outOfScope },
    exitCode: report.exitCode,
    exitCodeDisagrees,
    impliedExitCode: implied,
    verdict,
    roles,
    should: report.should.map(assertionView),
    shouldGaps: report.records
      .filter(
        ({ record, basis, outcome }) =>
          (record.level === "should" || record.level === "should-not") &&
          basis !== "cases" &&
          outcome === "not-verified"
      )
      .map(gapView),
    may: report.may.map(assertionView),
    mayGaps: report.records
      .filter(({ record, basis, outcome }) => record.level === "may" && basis !== "cases" && outcome === "not-verified")
      .map(gapView),
    optional: report.records.filter(({ outcome }) => outcome === "optional").map(optionalView),
    screened: report.slots !== undefined,
    signedStatements: report.signedStatements.map((s) => ({
      label: signedStatementLabel(report.slots !== undefined, s.kind),
      signer: assessmentText(s.signer),
      reviewer: s.kind === "reviewed" ? assessmentText(s.reviewer) : undefined,
      requirementIds: s.requirementIds.map(assessmentText),
      statement: assessmentText(s.statement),
    })),
    refused: (report.refused ?? []).map(({ statement, refusals }) => ({
      signer: assessmentText(statement.signer),
      requirementIds: statement.requirementIds.map(assessmentText),
      refusals: refusals.map(({ reason, detail, requirementId }) => ({
        reason,
        detail: assessmentText(detail),
        requirementId: requirementId === undefined ? undefined : assessmentText(requirementId),
      })),
    })),
  };
}
