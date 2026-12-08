// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import type { AssessedAssertion, AssessmentReport, RecordAssessment } from "./result.ts";
import { isScopedPass, statementMismatchText } from "./result.ts";
import { describeTestedExample, SAMPLED_PASS_NOTE } from "./tested-example.ts";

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

function settledApartCount(report: AssessmentReport, settledApart: ReadonlySet<string>): number {
  return report.required.filter(({ caseId }) => settledApart.has(caseId)).length;
}

/** A declared Not applicable stands only with the record's own Core condition and sourced evidence. */
function declaredInapplicabilityHolds({ record, declaredInapplicability }: RecordAssessment): boolean {
  const { trigger } = record;
  return (
    declaredInapplicability !== undefined &&
    trigger.kind === "core-condition" &&
    declaredInapplicability.condition.coreLine === trigger.coreLine &&
    declaredInapplicability.condition.condition === trigger.condition &&
    declaredInapplicability.evidence.some(({ source, observation }) => source.trim() && observation.trim())
  );
}

function assertionMatchesRecord(
  assertion: AssessedAssertion | undefined,
  entry: RecordAssessment
): assertion is AssessedAssertion {
  const { record, assessedPart } = entry;
  return (
    assertion !== undefined &&
    assertion.assessedPart === assessedPart &&
    assertion.requirement.id === record.id &&
    assertion.requirement.role === record.role &&
    assertion.requirement.level === record.level &&
    assertion.requirement.coreLine === record.coreLine &&
    (assertion.outcome === "pass" || assertion.outcome === "not-applicable") &&
    assertion.evidence.some(({ source, observation }) => source.trim() && observation.trim())
  );
}

function verifiedRecord(entry: RecordAssessment, remaining: Map<string, AssessedAssertion>): boolean {
  const { basis, caseIds, outcome } = entry;
  if (basis === "declared-inapplicable") {
    return declaredInapplicabilityHolds(entry);
  }
  if (basis !== "cases" || caseIds.length === 0) {
    return false;
  }
  let passed = false;
  for (const caseId of caseIds) {
    const assertion = remaining.get(caseId);
    if (!assertionMatchesRecord(assertion, entry)) {
      return false;
    }
    passed ||= assertion.outcome === "pass";
    remaining.delete(caseId);
  }
  return outcome === (passed ? "pass" : "not-applicable");
}

/** Check the record/assertion join before accepting a successful imported report. */
function hasCompleteCoverage(report: AssessmentReport, required: readonly RecordAssessment[]): boolean {
  if (!(report.subject.id.trim() && report.subject.version.trim() && required.length && report.required.length)) {
    return false;
  }
  const settledApart = new Set(
    report.records.flatMap(({ basis, caseIds }) =>
      basis === "other-party" || basis === "declared-inapplicable" ? caseIds : []
    )
  );
  const remaining = new Map(
    report.required.filter(({ caseId }) => !settledApart.has(caseId)).map((assertion) => [assertion.caseId, assertion])
  );
  if (
    remaining.size !== report.required.length - settledApartCount(report, settledApart) ||
    new Set(required.map(({ record }) => record.id)).size !== required.length
  ) {
    return false;
  }
  for (const entry of required) {
    if (!verifiedRecord(entry, remaining)) {
      return false;
    }
  }
  return remaining.size === 0;
}

function verdictText(
  implied: 0 | 1 | 2,
  unverified: number,
  suiteSide: number,
  notTested: number,
  otherParty: number,
  requiredScopedPass: number,
  subject: string
): string {
  if (implied === 0) {
    return `every required assertion passed or is not applicable with evidence${
      requiredScopedPass > 0
        ? `; ${requiredScopedPass} of those passes ${requiredScopedPass === 1 ? "covers" : "cover"} only ${subject}'s part, and the app owns the rest of each duty`
        : ""
    }${
      otherParty > 0
        ? `; ${otherParty} duties belong to another party in this deployment and are counted apart, not as passes`
        : ""
    }`;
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

const accountModelLabels = {
  "current-account": "current Account behaviour (metadata HEAD only)",
  "account-data-access-check": "Account with data-access check (as in unity-surfaces PR #3102, unmerged)",
};

function assertionView(assertion: AssessedAssertion, row: RecordAssessment | undefined) {
  const { accountModel, wireTraceSource } = assertion;
  const duty = row?.assessedPart && row.otherParty;
  const remainingDuty = duty && `Duty of ${assessmentText(duty.dataHolder)}: ${assessmentText(duty.basis)}`;
  const modelMode = accountModel === undefined ? undefined : accountModelLabels[accountModel];
  const staleStatement = row?.basis === "stale-declaration" ? row.missingInputs[0] : undefined;
  const common = {
    caseId: assessmentText(assertion.caseId),
    requirementId: assessmentText(assertion.requirement.id),
    role: assessmentText(assertion.requirement.role),
    coreLine: assertion.requirement.coreLine,
    coreText: assessmentText(assertion.requirement.text),
    outcome: assertion.outcome,
    // The record's own outcome, so a row never reads as the record's verdict when the record is settled otherwise.
    recordOutcome: row?.outcome,
    accountModel,
    modelMode,
    remainingDuty,
    staleStatement: staleStatement === undefined ? undefined : assessmentText(staleStatement),
    wireTraceSource,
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
        ...(assertion.testedOn?.length && {
          sampleNote: SAMPLED_PASS_NOTE,
          testedOn: assertion.testedOn.map((example) => assessmentText(describeTestedExample(example))),
        }),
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

/** A duty that falls on another party in this deployment: whose it is, the Core lines that say so, and the declaration. */
function otherPartyView(
  { record, otherParty }: RecordAssessment,
  cases: readonly ReturnType<typeof assertionView>[] = []
) {
  return {
    cases,
    requirementId: assessmentText(record.id),
    role: assessmentText(record.role),
    coreLine: record.coreLine,
    coreText: assessmentText(record.text),
    dataHolder: assessmentText(otherParty?.dataHolder ?? ""),
    coreLines: (otherParty?.coreLines ?? []).map(assessmentText),
    basis: assessmentText(otherParty?.basis ?? ""),
    declaration: assessmentText(otherParty?.declarationSource ?? ""),
  };
}

/** A Core condition the target's declaration shows false, with its sourced evidence. */
function declaredInapplicableView({ record, declaredInapplicability }: RecordAssessment) {
  return {
    requirementId: assessmentText(record.id),
    coreLine: record.coreLine,
    coreText: assessmentText(record.text),
    condition: {
      coreLine: declaredInapplicability?.condition.coreLine ?? record.coreLine,
      condition: assessmentText(declaredInapplicability?.condition.condition ?? ""),
    },
    evidence: (declaredInapplicability?.evidence ?? []).map(({ source, observation }) => ({
      source: assessmentText(source),
      observation: assessmentText(observation),
    })),
  };
}

/** A planned duty no case judged: it has no assertion to list, so the record names what is missing. */
function gapView(
  { record, basis, cause, missingInputs, blockedBy, requiredStatement, reason }: RecordAssessment,
  attestation?: string
) {
  return {
    ...(basis === "signed-statement" &&
      reason !== undefined && {
        statementSlot: {
          reason: assessmentText(reason),
          label: attestation ?? "Needs the implementer's signed statement",
        },
      }),
    requiredStatement: requiredStatement === undefined ? undefined : assessmentText(requiredStatement),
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
  const byCase = new Map(report.records.flatMap((row) => row.caseIds.map((id) => [id, row] as const)));
  const attestedSlots = new Map(
    (report.slots ?? [])
      .filter(({ caseId }) => caseId.startsWith("statement-slot:"))
      .map(({ requirementId, label }) => [requirementId, label])
  );
  const gap = (row: RecordAssessment) => gapView(row, attestedSlots.get(row.record.id));
  const finding = (assertion: AssessedAssertion) => assertionView(assertion, byCase.get(assertion.caseId));
  // A case under a record that is another party's is shown with that record, never among the subject's own rows.
  const isSettledApart = ({ caseId }: AssessedAssertion) => byCase.get(caseId)?.outcome === "other-party";
  const ownRows = (list: readonly AssessedAssertion[]) => list.filter((assertion) => !isSettledApart(assertion));
  const settledApartCases = (row: RecordAssessment) =>
    [...report.required, ...report.should, ...report.may]
      .filter((assertion) => row.caseIds.includes(assertion.caseId))
      .map(finding);
  const roles = [...new Set(required.map(({ record }) => record.role))].map((role) => {
    const records = required.filter((entry) => entry.record.role === role);
    const ids = new Set(records.map(({ record }) => record.id));
    const count = (outcome: RecordAssessment["outcome"]) => records.filter((r) => r.outcome === outcome).length;
    const scopedPass = records.filter(isScopedPass).length;
    return {
      role: assessmentText(role),
      counts: {
        pass: count("pass") - scopedPass,
        scopedPass,
        fail: count("fail"),
        notApplicable: count("not-applicable"),
        notVerified: count("not-verified"),
        notTested: count("not-tested"),
        otherParty: count("other-party"),
        // Only a statement that passed the screen closes a slot. An unscreened report counts none.
        attested: new Set(
          (report.slots ?? [])
            .filter(({ requirementId }) => ids.has(requirementId))
            .map(({ requirementId }) => requirementId)
        ).size,
      },
      assertions: ownRows(report.required.filter(({ requirement }) => requirement.role === role)).map(finding),
      gaps: records.filter(({ basis, outcome }) => basis !== "cases" && outcome === "not-verified").map(gap),
      notTested: records.filter(({ outcome }) => outcome === "not-tested").map(notTestedView),
      otherParty: report.records
        .filter(({ outcome, record }) => record.role === role && outcome === "other-party")
        .map((row) => otherPartyView(row, settledApartCases(row))),
      declaredInapplicable: records
        .filter(({ basis }) => basis === "declared-inapplicable")
        .map(declaredInapplicableView),
    };
  });
  const unverified = required.filter((entry) => entry.outcome === "not-verified");
  const suiteSide = unverified.filter(({ cause }) => cause === "suite").length;
  // A failure at either level beats incomplete evidence, even if the stored exit code says otherwise.
  const failed =
    required.some(({ outcome }) => outcome === "fail") ||
    report.required.some(
      ({ outcome, accountModel, caseId }) =>
        outcome === "fail" && !(accountModel && byCase.get(caseId)?.basis === "account-model")
    );
  let implied: 0 | 1 | 2 = 2;
  if (failed) {
    implied = 1;
  } else if (
    unverified.length === 0 &&
    hasCompleteCoverage(
      report,
      required.filter(({ outcome }) => outcome !== "other-party")
    )
  ) {
    implied = 0;
  }
  const exitCodeDisagrees = implied !== report.exitCode;
  const notTested = required.filter((entry) => entry.outcome === "not-tested").length;
  const otherParty = required.filter((entry) => entry.outcome === "other-party").length;
  const requiredScopedPass = required.filter(isScopedPass).length;
  const headline = verdictText(
    implied,
    unverified.length,
    suiteSide,
    notTested,
    otherParty,
    requiredScopedPass,
    assessmentText(report.subject.id)
  );
  const verdict = exitCodeDisagrees
    ? `${headline}; the report's exit code ${report.exitCode} disagrees with its records (expected ${implied})`
    : headline;
  const scopedPass = report.records.filter(isScopedPass).length;
  const subjectRevision = report.statementMismatch?.assessedRevision ?? report.implementationStatement?.revision;
  return {
    statementMismatch: report.statementMismatch && assessmentText(statementMismatchText(report.statementMismatch)),
    subject: {
      id: assessmentText(report.subject.id),
      version: assessmentText(report.subject.version),
      revision: subjectRevision === undefined ? undefined : assessmentText(subjectRevision),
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
    implementationStatement: report.implementationStatement && {
      schemaVersion: report.implementationStatement.schemaVersion,
      implementation: assessmentText(report.implementationStatement.implementation),
      revision: assessmentText(report.implementationStatement.revision),
      facts: Object.entries(report.implementationStatement.facts).map(([name, evidence]) => ({
        name: assessmentText(name),
        evidence: evidence.map(({ source, observation }) => ({
          source: assessmentText(source),
          observation: assessmentText(observation),
        })),
      })),
    },
    sharedDuties: report.records.flatMap((entry) =>
      entry.assessedPart && entry.otherParty
        ? [
            {
              ...otherPartyView(entry),
              assessedPart: assessmentText(entry.assessedPart),
              outcome: assessmentText(entry.outcome),
              missingInputs: entry.missingInputs.map(assessmentText),
            },
          ]
        : []
    ),
    scope: {
      inScope: report.counts.inScope,
      outOfScope: report.counts.outOfScope,
      otherParty: report.counts.otherParty,
      pass: report.records.filter(({ outcome }) => outcome === "pass").length - scopedPass,
      scopedPass,
      // A SHOULD Fail is a missed recommendation, not a required failure: the two are counted apart.
      requiredFail: report.records.filter(({ outcome, record }) => outcome === "fail" && isRequiredLevel(record.level))
        .length,
      recommendedFail: report.records.filter(
        ({ outcome, record }) => outcome === "fail" && !isRequiredLevel(record.level)
      ).length,
    },
    exitCode: report.exitCode,
    exitCodeDisagrees,
    impliedExitCode: implied,
    verdict,
    requiredScopedPass,
    roles,
    should: ownRows(report.should).map(finding),
    shouldGaps: report.records
      .filter(
        ({ record, basis, outcome }) =>
          (record.level === "should" || record.level === "should-not") &&
          basis !== "cases" &&
          outcome === "not-verified"
      )
      .map(gap),
    may: ownRows(report.may).map(finding),
    mayGaps: report.records
      .filter(({ record, basis, outcome }) => record.level === "may" && basis !== "cases" && outcome === "not-verified")
      .map(gap),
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
