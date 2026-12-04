// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import type { AssessedAssertion, AssessmentReport } from "./result.ts";

// View values are safe as HTML text, and cannot inject terminal control sequences.
export function assessmentText(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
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

export function assessmentView(report: AssessmentReport) {
  const roles = [...new Set(report.required.map(({ requirement }) => requirement.role))].map((role) => {
    const assertions = report.required.filter(({ requirement }) => requirement.role === role);
    const ids = new Set(assertions.map(({ requirement }) => requirement.id));
    const count = (outcome: AssessedAssertion["outcome"]) => assertions.filter((a) => a.outcome === outcome).length;
    return {
      role: assessmentText(role),
      counts: {
        pass: count("pass"),
        fail: count("fail"),
        notApplicable: count("not-applicable"),
        notVerified: count("not-verified"),
        attested: report.signedStatements.filter((s) => s.requirementIds.some((id) => ids.has(id))).length,
      },
      assertions: assertions.map(assertionView),
    };
  });
  const unverified = report.required.filter((a) => a.outcome === "not-verified").length;
  const verdict =
    report.exitCode === 0
      ? "every required assertion passed or is not applicable with evidence"
      : report.exitCode === 1
        ? "at least one required assertion failed"
        : `assessment incomplete (${unverified} Not verified)`;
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
    exitCode: report.exitCode,
    verdict,
    roles,
    should: report.should.map(assertionView),
    may: report.may.map(assertionView),
    signedStatements: report.signedStatements.map((s) => ({
      label: s.kind === "reviewed" ? "Attested — reviewed" : "Attested, not reviewed",
      signer: assessmentText(s.signer),
      reviewer: s.kind === "reviewed" ? assessmentText(s.reviewer) : undefined,
      requirementIds: s.requirementIds.map(assessmentText),
      statement: assessmentText(s.statement),
    })),
  };
}
