// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
import type { OtherPartyDuty } from "../requirements/other-party.ts";
import type { NotApplicableRecord, RecordResult, SelectedRecord, UncoveredRecord } from "./record-result.ts";
import type { AssessedAssertion, AssessmentReport } from "./result.ts";
import { ACCOUNT_MODEL_LABELS, isScopedPass, statementMismatchText } from "./result.ts";
import { describeTestedExample, SAMPLED_PASS_NOTE } from "./tested-example.ts";
import type { Owner, Reason } from "./verdict.ts";
import { blocksClaim, isUndecidedOutcome, isUndecidedVerdict, keyOf, kindOf, ownerOf } from "./verdict.ts";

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

type Selected = SelectedRecord;
type NotApplicable = NotApplicableRecord;
type Uncovered = UncoveredRecord;

const isRequiredLevel = (level: string) => !(level === "should" || level === "should-not" || level === "may");

/** The state or verdict a record carries, as one word for a reader. */
function recordWord(row: RecordResult): string {
  if (row.state === "selected") {
    return row.verdict;
  }
  return row.state === "not-applicable" && row.basis.code === "role:data-holder" ? "other-party" : row.state;
}

const isDataHolderDuty = (row: RecordResult): boolean =>
  row.state === "not-applicable" && row.basis.code === "role:data-holder";

// Guidance is suite-authored; never concatenate target statements into it.
const FAMILY_ADAPTER_ACTIONS = new Map([
  [
    "families.authorization",
    "Supply an authorization family adapter that stages real disposable owner decisions; see README.md → Run a target.",
  ],
  [
    "families.resources",
    "Supply a resource family adapter with independently seeded disposable records; see README.md → Record operator adapters.",
  ],
  [
    "families.tokens",
    "Supply a token family adapter that issues disposable grants and observes the token endpoint; see README.md → Run a target.",
  ],
]);

const INPUT_ACTIONS = new Map([
  [
    "deployed-account",
    "Deploy the Account change that checks data-access support, then assess the deployed authorization path.",
  ],
  ["implementation-statement", "Review the implementation statement for the assessed revision."],
]);

/** What to do about one reason, by its kind. The developer, the suite or the programme acts, as the owner says. */
export function nextStepFor(code: Reason["code"]): string {
  const key = keyOf(code) ?? "";
  switch (kindOf(code)) {
    case "violation":
      return "Compare the observed detail with the cited Core rule, then rerun this case with --case.";
    case "should-departure":
      return "A recommendation was not followed. It does not block the claim; follow it or record why not.";
    case "pending-errata":
      return "The programme has an erratum pending on this record. No product action is needed.";
    case "rerun":
      return "The exchange was incomplete or inconclusive. Rerun this case; if it recurs, check the target's availability.";
    case "blocked-by":
      return `Settle ${key} first, then rerun this case.`;
    case "control":
      return (
        FAMILY_ADAPTER_ACTIONS.get(key) ??
        `Bind the adapter member ${key} and rerun this case with --case; see README.md → Run a target.`
      );
    case "fixture":
      return "Seed the named fixture on the target, then rerun this case with --case; see README.md → Run a target.";
    case "input":
      return (
        INPUT_ACTIONS.get(key) ?? "Supply the named input using README.md or REVIEW.md, then rerun the assessment."
      );
    case "product-answered":
      return "The product refused a setup step this case needs. Make the product accept it, then rerun this case.";
    case "adapter-error":
      return "The adapter threw while the case ran. Fix the adapter member the reason names, then rerun.";
    case "suite-error":
      return "A suite maintainer must add the missing case or fix the observation; a target change alone cannot decide this.";
    default:
      return "Rerun the assessment.";
  }
}

function reasonView(reason: Reason) {
  return {
    code: assessmentText(reason.code),
    owner: ownerOf(reason.code),
    text: assessmentText(reason.text),
    nextStep: nextStepFor(reason.code),
  };
}

type ReasonView = ReturnType<typeof reasonView>;

const evidenceView = (evidence: readonly { readonly observation: string; readonly source: string }[]) =>
  evidence.map(({ source, observation }) => ({
    source: assessmentText(source),
    observation: assessmentText(observation),
  }));

/** A declared Not applicable stands only with the record's own Core condition and sourced evidence. */
function declaredInapplicabilityHolds({ record, basis }: NotApplicable): boolean {
  const { trigger } = record;
  return (
    "evidence" in basis &&
    basis.shownBy === "declaration" &&
    trigger.kind !== "unconditional" &&
    basis.condition.coreLine === trigger.coreLine &&
    basis.condition.condition === trigger.condition &&
    basis.evidence.some(({ source, observation }) => source.trim() && observation.trim())
  );
}

function assertionMatchesRecord(
  assertion: AssessedAssertion | undefined,
  record: RecordResult["record"],
  assessedPart: string | undefined
): assertion is AssessedAssertion & { readonly outcome: "pass" | "not-applicable" } {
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

/** A record that claims Pass, or Not applicable by observation, must be backed by exactly its own cases. */
function backedByCases(row: Selected | NotApplicable, remaining: Map<string, AssessedAssertion>): boolean {
  const assessedPart = row.state === "selected" ? row.scope?.assessedPart : undefined;
  if (row.caseIds.length === 0) {
    return false;
  }
  let passed = false;
  for (const caseId of row.caseIds) {
    const assertion = remaining.get(caseId);
    if (!assertionMatchesRecord(assertion, row.record, assessedPart)) {
      return false;
    }
    passed ||= assertion.outcome === "pass";
    remaining.delete(caseId);
  }
  return row.state === "selected" ? passed : !passed;
}

/** A Warning rests on a failed case of its own: the SHOULD departure or the pending erratum is the case's Fail. */
function warningBackedByFailure(row: Selected, remaining: Map<string, AssessedAssertion>): boolean {
  const own = row.caseIds.flatMap((caseId) => remaining.get(caseId) ?? []);
  for (const { caseId } of own) {
    remaining.delete(caseId);
  }
  return own.some(({ outcome }) => outcome === "fail");
}

function verifiedRecord(row: RecordResult, remaining: Map<string, AssessedAssertion>): boolean {
  switch (row.state) {
    case "uncovered":
      return true;
    case "not-applicable":
      if (!("shownBy" in row.basis)) {
        return true;
      }
      return row.basis.shownBy === "declaration" ? declaredInapplicabilityHolds(row) : backedByCases(row, remaining);
    case "selected":
      if (row.verdict === "pass") {
        return backedByCases(row, remaining);
      }
      return row.verdict === "warning" && warningBackedByFailure(row, remaining);
    default:
      return false;
  }
}

/** Check the record/assertion join before accepting a successful imported report. */
function hasCompleteCoverage(report: AssessmentReport): boolean {
  const selected = report.records.filter((row) => row.state === "selected");
  if (
    !(report.subject.id.trim() && report.subject.version.trim() && selected.length) ||
    report.records.some(({ declaredAnswer }) => declaredAnswer !== undefined)
  ) {
    return false;
  }
  const all = [...report.required, ...report.should, ...report.may];
  // A case under a record that is another party's, or one a declaration settled, is shown with that record.
  const settledApart = new Set(
    report.records.flatMap((row) =>
      row.state === "not-applicable" &&
      (isDataHolderDuty(row) || ("shownBy" in row.basis && row.basis.shownBy === "declaration"))
        ? row.caseIds
        : []
    )
  );
  const remaining = new Map(all.filter(({ caseId }) => !settledApart.has(caseId)).map((a) => [a.caseId, a]));
  if (new Set(report.records.map(({ record }) => record.id)).size !== report.records.length) {
    return false;
  }
  for (const row of report.records) {
    if (!verifiedRecord(row, remaining)) {
      return false;
    }
  }
  return remaining.size === 0;
}

function verdictText(
  implied: 0 | 1 | 2,
  undecided: readonly Selected[],
  requiredScopedPass: number,
  otherParty: number,
  subject: string
): string {
  if (implied === 0) {
    return `every selected record passed or carries only a warning${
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
    return "at least one selected record failed";
  }
  if (undecided.length === 0) {
    return "assessment incomplete (selected records, assertion evidence or subject identity are missing or inconsistent)";
  }
  const byOwner = (owner: Owner) =>
    undecided.filter((row) => row.reasons[0] !== undefined && ownerOf(row.reasons[0].code) === owner).length;
  return `assessment incomplete (${undecided.length} undecided: ${byOwner("developer")} need an action from the developer, ${byOwner("suite")} need the suite, ${byOwner("programme")} need the programme)`;
}

function signedStatementLabel(screened: boolean, kind: string, signature: unknown): string {
  if (typeof signature !== "string" || !signature.trim()) {
    return "Drafted, unsigned (not counted)";
  }
  if (!screened) {
    return "Unverified (not screened, not counted)";
  }
  return kind === "reviewed" ? "Attested — reviewed" : "Attested, not reviewed";
}

function assertionView(assertion: AssessedAssertion, row: RecordResult | undefined, attestation?: string) {
  const { accountModel, wireTraceSource, configurationDigest, provenanceNote } = assertion;
  const duty = row?.state === "selected" && row.scope?.assessedPart ? row.scope.remainder.duty : undefined;
  const remainingDuty = duty && `Duty of ${assessmentText(duty.dataHolder)}: ${assessmentText(duty.basis)}`;
  const modelMode = accountModel === undefined ? undefined : ACCOUNT_MODEL_LABELS[accountModel];
  const stale =
    row?.state === "selected" ? row.reasons.find(({ code }) => code === "input:implementation-statement") : undefined;
  const common = {
    caseId: assessmentText(assertion.caseId),
    requirementId: assessmentText(assertion.requirement.id),
    role: assessmentText(assertion.requirement.role),
    coreLine: assertion.requirement.coreLine,
    coreText: assessmentText(assertion.requirement.text),
    outcome: assertion.outcome,
    // The record's own outcome, so a row never reads as the record's verdict when the record is settled otherwise.
    recordOutcome: row && recordWord(row),
    accountModel,
    modelMode,
    remainingDuty,
    staleStatement: stale === undefined ? undefined : assessmentText(stale.text),
    wireTraceSource,
    configurationDigest,
    provenanceNote,
  };
  // biome-ignore lint/style/useDefaultSwitchClause: exhaustive over the outcome union; a default would hide a newly added outcome from the compiler.
  switch (assertion.outcome) {
    case "inconclusive":
    case "not-run":
    case "error":
      return {
        ...common,
        reason: reasonView(assertion.reason),
        // The part the case observed and passed stays visible as measured; an attested statement covers the rest
        // and is listed apart. Neither changes this row's outcome.
        ...("observedPass" in assertion && assertion.observedPass && { observedPass: true as const }),
        ...("evidence" in assertion &&
          assertion.evidence &&
          assertion.outcome === "not-run" &&
          "observedPass" in assertion && { observedEvidence: evidenceView(assertion.evidence) }),
        ...(attestation && { attestation }),
        ...("violation" in assertion && {
          violation: {
            recordId: assessmentText(assertion.violation.recordId),
            detail: assessmentText(assertion.violation.detail),
            evidence: evidenceView(assertion.violation.evidence),
          },
        }),
        ...(assertion.outcome === "inconclusive" &&
          assertion.evidence && { evidence: evidenceView(assertion.evidence) }),
      };
    case "not-applicable":
      return {
        ...common,
        condition: { coreLine: assertion.condition.coreLine, condition: assessmentText(assertion.condition.condition) },
        evidence: evidenceView(assertion.evidence),
      };
    case "fail":
      return { ...common, detail: assessmentText(assertion.detail), evidence: evidenceView(assertion.evidence) };
    case "pass":
      return {
        ...common,
        ...(assertion.testedOn?.length && {
          sampleNote: SAMPLED_PASS_NOTE,
          testedOn: assertion.testedOn.map((example) => assessmentText(describeTestedExample(example))),
        }),
        evidence: evidenceView(assertion.evidence),
      };
  }
}

/** A Core record that states no duty: its reason stands in for a verdict. */
function notTestedView({ record, text }: Uncovered) {
  return {
    requirementId: assessmentText(record.id),
    coreLine: record.coreLine,
    coreText: assessmentText(record.text),
    reason: assessmentText(text),
  };
}

/** A MAY record no case judged: a permission, listed so it is shown and never counted as a gap. */
function optionalView({ record }: Uncovered) {
  return {
    requirementId: assessmentText(record.id),
    role: assessmentText(record.role),
    coreLine: record.coreLine,
    coreText: assessmentText(record.text),
  };
}

/** A duty that falls on another party in this deployment: whose it is, the Core lines that say so, and the declaration. */
function otherPartyView(
  record: RecordResult["record"],
  duty: OtherPartyDuty | undefined,
  cases: readonly ReturnType<typeof assertionView>[] = []
) {
  return {
    cases,
    requirementId: assessmentText(record.id),
    role: assessmentText(record.role),
    coreLine: record.coreLine,
    coreText: assessmentText(record.text),
    dataHolder: assessmentText(duty?.dataHolder ?? ""),
    coreLines: (duty?.coreLines ?? []).map(assessmentText),
    basis: assessmentText(duty?.basis ?? ""),
    declaration: assessmentText(duty?.declarationSource ?? ""),
  };
}

/** A Core condition the target's declaration shows false, with its sourced evidence. */
function declaredInapplicableView({ record, basis }: NotApplicable) {
  const declared = "evidence" in basis ? basis : undefined;
  return {
    requirementId: assessmentText(record.id),
    coreLine: record.coreLine,
    coreText: assessmentText(record.text),
    condition: {
      coreLine: declared?.condition.coreLine ?? record.coreLine,
      condition: assessmentText(declared?.condition.condition ?? ""),
    },
    evidence: evidenceView(declared?.evidence ?? []),
    ...(basis.declaredDeployment && { deployment: basis.declaredDeployment }),
  };
}

/** A planned duty no case settled: the record names what it still needs, who acts, and what to do. */
function gapView(row: Selected | Uncovered, attestation?: string) {
  const { record } = row;
  const base = {
    requirementId: assessmentText(record.id),
    coreLine: record.coreLine,
    coreText: assessmentText(record.text),
  };
  if (row.state === "uncovered") {
    return {
      ...base,
      state: "uncovered" as const,
      verdict: undefined,
      evidenceMode: undefined,
      reasons: [] as ReasonView[],
      uncovered: { why: row.why, text: assessmentText(row.text) },
      statementSlot: undefined,
      blockedBy: [] as string[],
    };
  }
  const statement = row.reasons.find(
    ({ code }) => code === "input:statement-list" || code === "input:statement-trust-root"
  );
  return {
    ...base,
    state: "selected" as const,
    verdict: row.verdict,
    evidenceMode: row.evidenceMode,
    reasons: row.reasons.map(reasonView),
    uncovered: undefined,
    statementSlot:
      statement && row.evidenceMode === "attested"
        ? {
            label:
              row.declaredAnswer?.status === "meets"
                ? "Attested (product answer, not signed or reviewed)"
                : (attestation ?? "Needs the implementer's signed statement"),
          }
        : undefined,
    blockedBy: row.reasons.flatMap(({ code }) =>
      kindOf(code) === "blocked-by" ? [assessmentText(keyOf(code) ?? "")] : []
    ),
  };
}

type GapView = ReturnType<typeof gapView>;

/** Whether a record's reasons say more than the rows of its own cases do, so the record is listed on its own. */
function needsRecordRow(row: Selected, byCaseId: ReadonlyMap<string, AssessedAssertion>): boolean {
  if (!isUndecidedVerdict(row.verdict)) {
    return false;
  }
  const caseReasons = new Set(
    row.caseIds.flatMap((caseId) => {
      const assertion = byCaseId.get(caseId);
      return assertion && isUndecidedOutcome(assertion)
        ? [`${assertion.reason.code}\u0000${assertion.reason.text}`]
        : [];
    })
  );
  return row.caseIds.length === 0 || row.reasons.some(({ code, text }) => !caseReasons.has(`${code}\u0000${text}`));
}

export function assessmentView(report: AssessmentReport) {
  const byCaseId = new Map([...report.required, ...report.should, ...report.may].map((a) => [a.caseId, a] as const));
  const selectedRows = report.records.flatMap((row): Selected[] => (row.state === "selected" ? [row] : []));
  const required = report.records.filter(({ record }) => isRequiredLevel(record.level));
  const byCase = new Map(report.records.flatMap((row) => row.caseIds.map((id) => [id, row] as const)));
  const attestedSlots = new Map(
    (report.slots ?? [])
      .filter(({ caseId }) => caseId.startsWith("statement-slot:"))
      .map(({ requirementId, label }) => [requirementId, label])
  );
  const gap = (row: Selected | Uncovered): GapView => gapView(row, attestedSlots.get(row.record.id));
  const slotLabels = new Map(
    (report.slots ?? []).map(({ requirementId, caseId, label }) => [`${requirementId}/${caseId}`, label] as const)
  );
  const finding = (assertion: AssessedAssertion) =>
    assertionView(
      assertion,
      byCase.get(assertion.caseId),
      slotLabels.get(`${assertion.requirement.id}/${assertion.caseId}`)
    );
  // A case under a record that is another party's is shown with that record, never among the subject's own rows.
  const isSettledApart = ({ caseId }: AssessedAssertion) => {
    const row = byCase.get(caseId);
    return row !== undefined && isDataHolderDuty(row);
  };
  const ownRows = (list: readonly AssessedAssertion[]) => list.filter((assertion) => !isSettledApart(assertion));
  const settledApartCases = (row: RecordResult) =>
    [...report.required, ...report.should, ...report.may]
      .filter((assertion) => row.caseIds.includes(assertion.caseId))
      .map(finding);
  const gapsOf = (rows: readonly RecordResult[]): GapView[] =>
    rows.flatMap((row) => {
      if (row.state === "uncovered") {
        return row.why === "no-case" ? [gap(row)] : [];
      }
      return row.state === "selected" && needsRecordRow(row, byCaseId) ? [gap(row)] : [];
    });
  const tally = (rows: readonly RecordResult[]) => {
    const verdict = (wanted: string) => rows.filter((row) => row.state === "selected" && row.verdict === wanted).length;
    const scopedPass = rows.filter(isScopedPass).length;
    return {
      pass: verdict("pass") - scopedPass,
      scopedPass,
      warning: verdict("warning"),
      fail: verdict("fail"),
      inconclusive: verdict("inconclusive"),
      notRun: verdict("not-run"),
      error: verdict("error"),
      notApplicable: rows.filter((row) => row.state === "not-applicable" && !isDataHolderDuty(row)).length,
      otherParty: rows.filter(isDataHolderDuty).length,
      uncovered: rows.filter((row) => row.state === "uncovered").length,
    };
  };
  const roles = [...new Set(required.map(({ record }) => record.role))].map((role) => {
    const records = required.filter((entry) => entry.record.role === role);
    const ids = new Set(records.map(({ record }) => record.id));
    return {
      role: assessmentText(role),
      counts: {
        ...tally(records),
        // Screened signatures and explicit unsigned product answers share the count, never the Pass count.
        attested: new Set([
          ...(report.slots ?? [])
            .filter(({ requirementId }) => ids.has(requirementId))
            .map(({ requirementId }) => requirementId),
          ...records.filter(({ declaredAnswer }) => declaredAnswer?.status === "meets").map(({ record }) => record.id),
        ]).size,
      },
      assertions: ownRows(report.required.filter(({ requirement }) => requirement.role === role)).map(finding),
      gaps: gapsOf(records),
      notTested: records.flatMap((row) =>
        row.state === "uncovered" && row.why === "no-duty" ? [notTestedView(row)] : []
      ),
      otherParty: report.records
        .filter((row): row is NotApplicable => row.record.role === role && isDataHolderDuty(row))
        .map((row) =>
          otherPartyView(row.record, "duty" in row.basis ? row.basis.duty : undefined, settledApartCases(row))
        ),
      declaredInapplicable: records.flatMap((row) =>
        row.state === "not-applicable" && "evidence" in row.basis && row.basis.shownBy === "declaration"
          ? [declaredInapplicableView(row)]
          : []
      ),
    };
  });
  const undecided = selectedRows.filter(({ verdict }) => isUndecidedVerdict(verdict));
  // A failure at either level beats incomplete evidence, even if the stored exit code says otherwise.
  const failed =
    selectedRows.some(({ verdict }) => verdict === "fail") ||
    report.required.some(({ outcome, accountModel, caseId }) => {
      if (outcome !== "fail") {
        return false;
      }
      const row = byCase.get(caseId);
      // A Fail the level fold turned into a Warning or an Error is that record's verdict, not a required failure.
      const folded = row?.state === "selected" && (row.verdict === "warning" || row.verdict === "error");
      const modelled = row?.state === "selected" && row.reasons.some(({ code }) => code === "input:deployed-account");
      return !(folded || (accountModel && modelled));
    });
  let implied: 0 | 1 | 2 = 2;
  if (failed) {
    implied = 1;
  } else if (
    undecided.length === 0 &&
    selectedRows.every(({ verdict }) => !blocksClaim(verdict)) &&
    !report.statementMismatch &&
    hasCompleteCoverage(report)
  ) {
    implied = 0;
  }
  const exitCodeDisagrees = implied !== report.exitCode;
  const otherParty = report.records.filter(isDataHolderDuty).length;
  const requiredScopedPass = required.filter(isScopedPass).length;
  const headline = verdictText(implied, undecided, requiredScopedPass, otherParty, assessmentText(report.subject.id));
  const headlineVerdict = exitCodeDisagrees
    ? `${headline}; the report's exit code ${report.exitCode} disagrees with its records (expected ${implied})`
    : headline;
  const scopedPass = report.records.filter(isScopedPass).length;
  const subjectRevision = report.statementMismatch?.assessedRevision ?? report.implementationStatement?.revision;
  const isShould = (level: string) => level === "should" || level === "should-not";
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
        evidence: evidenceView(evidence),
      })),
    },
    sharedDuties: selectedRows.flatMap((row) =>
      row.scope
        ? [
            {
              ...otherPartyView(row.record, row.scope.remainder.duty),
              assessedPart: assessmentText(row.scope.assessedPart),
              outcome: row.verdict,
              reasons: row.reasons.map(reasonView),
            },
          ]
        : []
    ),
    declaredRoleScope: report.records.flatMap((row) => {
      if (row.state !== "not-applicable" || !("role" in row.basis) || !row.basis.declaredDeployment) {
        return [];
      }
      const { file, payloadSha256, runCheck } = row.basis.declaredDeployment;
      return [
        {
          id: assessmentText(row.record.id),
          role: assessmentText(row.basis.role),
          file: assessmentText(file),
          digest: assessmentText(payloadSha256),
          otherParty: isDataHolderDuty(row),
          noCheck: runCheck === "none-possible",
        },
      ];
    }),
    declarationFailures: selectedRows.flatMap(({ record, declaredContradiction }) =>
      declaredContradiction
        ? [
            {
              id: assessmentText(record.id),
              detail: assessmentText(declaredContradiction.detail),
              evidence: evidenceView(declaredContradiction.evidence),
            },
          ]
        : []
    ),
    productStatementAnswers: report.records.flatMap(({ record, declaredAnswer }) =>
      declaredAnswer
        ? [
            {
              recordId: assessmentText(record.id),
              answer:
                declaredAnswer.status === "meets"
                  ? "Attested (product answer, not signed or reviewed)"
                  : declaredAnswer.status === "not-applicable"
                    ? "Declared Not applicable"
                    : isShould(record.level)
                      ? "Declared Warning"
                      : "Declared Fail",
              reason: declaredAnswer.reason === undefined ? undefined : assessmentText(declaredAnswer.reason),
            },
          ]
        : []
    ),
    scope: {
      records: report.counts.records,
      selected: report.counts.selected,
      notApplicable: report.counts.notApplicable,
      uncovered: report.counts.uncovered,
      otherParty,
      pass: selectedRows.filter(({ verdict }) => verdict === "pass").length - scopedPass,
      scopedPass,
      // A SHOULD departure is a Warning: a missed recommendation, not a required failure.
      requiredFail: selectedRows.filter(({ verdict }) => verdict === "fail").length,
      recommendedWarning: selectedRows.filter(({ verdict, record }) => verdict === "warning" && isShould(record.level))
        .length,
    },
    exitCode: report.exitCode,
    exitCodeDisagrees,
    impliedExitCode: implied,
    verdict: headlineVerdict,
    requiredScopedPass,
    roles,
    should: ownRows(report.should).map(finding),
    shouldGaps: gapsOf(report.records.filter(({ record }) => isShould(record.level))),
    may: ownRows(report.may).map(finding),
    mayGaps: gapsOf(report.records.filter(({ record }) => record.level === "may")),
    optional: report.records.flatMap((row) =>
      row.state === "uncovered" && row.why === "permission" ? [optionalView(row)] : []
    ),
    screened: report.slots !== undefined,
    signedStatements: report.signedStatements.map((s) => ({
      label: signedStatementLabel(report.slots !== undefined, s.kind, s.signature),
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
