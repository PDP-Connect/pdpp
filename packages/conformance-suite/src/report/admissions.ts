// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { createHash, createPublicKey, verify } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { ClauseRole } from "../requirements/catalog.ts";
import { isCoreRole, SPEC_SOURCE } from "../requirements/catalog.ts";
import { inapplicabilityProblem } from "../requirements/declared-outcomes.ts";
import { clauseById } from "../requirements/matrix.ts";
import { sourceDeclarationSlotReason } from "../source/family-statements.ts";
import { registeredFamilyCases } from "../tests/family-registry.ts";
import type { AttestationContext, AttestedStatement } from "./attestation.ts";
import { isStatementResidueOnly, screenAttestations, statementSha256, subjectSha256 } from "./attestation.ts";
import type { AssessmentPlan, PlannedRecord } from "./plan.ts";
import { assessPlan, buildAssessmentPlan } from "./plan.ts";
import { publicAssessmentReport, publicEvidenceForm, withoutSourceCitations, wrongRun } from "./publish.ts";
import type { NotApplicableRecord, RecordResult } from "./record-result.ts";
import type { AssertionEvidence, AssessedAssertion, AssessmentReport } from "./result.ts";
import { isAggregateMember, observedSomething } from "./result.ts";
import { kindOf } from "./verdict.ts";

export type AdmissionRole = "source-declaration" | "client" | "authorization-server" | "resource-server";

/** Facts established by the intake workflow. They must not come from the applicant's report. */
export interface IntakeFacts {
  readonly accessorLegalAttestationAttached?: boolean;
  readonly accountabilityConfirmed?: boolean;
  readonly completeForm?: boolean;
  readonly corporateIdentityAttached?: boolean;
  readonly dco?: boolean;
  readonly programmePlanSha256?: string;
  readonly reportSubjectId?: string;
  /** Digest of the assessed party and exact artifact/config identity, verified by intake. */
  readonly reportSubjectSha256?: string;
  readonly reportSubjectVersion?: string;
  /** SHA-256 of the exact report bytes the reproducer verified, independently of the applicant. */
  readonly reproducedReportSha256?: string;
  readonly reproductionVerified?: boolean;
  readonly roles: readonly AdmissionRole[];
  readonly sourceEndpointsResolved?: boolean;
  readonly sourcePublisherIsDataHolder?: boolean;
  readonly sourceSchemaValidated?: boolean;
  readonly sourceSubmitterAuthorized?: boolean;
  readonly sourceUpdate?: boolean;
  readonly specificationVersion: string;
  readonly suiteRevision?: string;
}

/** The key comes from programme-owned configuration, never the applicant data. */
export interface ProgrammeIntakeProof {
  readonly maintainerKey: string;
  readonly signature: string;
}

const lexical = (left: string, right: string) => (left < right ? -1 : Number(left > right));
const admissionCanonical = (input: unknown) =>
  JSON.stringify(input, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => lexical(left, right)))
      : value
  );
export function admissionIntakePayload(facts: IntakeFacts): Buffer {
  return Buffer.from(`PDPP programme intake v1\n${admissionCanonical(facts)}`);
}
export function admissionPlanSha256(plan: AssessmentPlan): string {
  return createHash("sha256").update(admissionCanonical(plan)).digest("hex");
}

function authenticatedIntake(facts: IntakeFacts, proof?: ProgrammeIntakeProof): boolean {
  if (!proof || typeof proof.signature !== "string" || typeof proof.maintainerKey !== "string") {
    return false;
  }
  try {
    const key = createPublicKey(proof.maintainerKey);
    const signature = Buffer.from(proof.signature, "base64");
    return (
      key.asymmetricKeyType === "ed25519" &&
      signature.length === 64 &&
      signature.toString("base64") === proof.signature &&
      verify(null, admissionIntakePayload(facts), key, signature)
    );
  } catch {
    return false;
  }
}

interface AdmissionBlocker {
  readonly item: "1" | "2" | "3" | "4" | "6a" | "7" | "8" | "8a" | "9" | "10" | "11";
  readonly reason: string;
  readonly requirementIds: readonly string[];
}

export interface AdmissionsOptions {
  /** Actual input-byte digest computed by the trusted file reader, never read from the report. */
  readonly actualReportSha256?: string;
  readonly context?: AttestationContext;
  /** Trusted inventory override for tests or a pinned program's published suite; never from the submitted report. */
  readonly plan?: AssessmentPlan;
  readonly programmeIntake?: ProgrammeIntakeProof;
  readonly statements?: readonly AttestedStatement[];
}

const SHA256 = /^[a-f0-9]{64}$/u;
const FULL_COMMIT = /^[a-f0-9]{40}$/u;
const knownRole = (value: unknown): value is AdmissionRole => isCoreRole(value) || value === "source-declaration";
const key = (assertion: AssessedAssertion) => `${assertion.requirement.id}/${assertion.caseId}`;
const buckets = ["required", "should", "may"] as const;
type AssertionBucket = (typeof buckets)[number];
const bucketFor = (level: PlannedRecord["record"]["level"]): AssertionBucket => {
  if (level === "should" || level === "should-not") {
    return "should";
  }
  return level === "may" ? "may" : "required";
};
const isRequired = (entry: PlannedRecord) => bucketFor(entry.record.level) === "required";

const isProof = (row: AssertionEvidence | undefined): boolean =>
  typeof row?.source === "string" &&
  row.source.trim() !== "" &&
  typeof row.observation === "string" &&
  row.observation.trim() !== "";

function hasProof(value: AssessedAssertion): boolean {
  return (
    "evidence" in value && Array.isArray(value.evidence) && value.evidence.length > 0 && value.evidence.every(isProof)
  );
}

function acceptable(value: AssessedAssertion): boolean {
  if (!hasProof(value)) {
    return false;
  }
  if (value.outcome === "pass") {
    return value.requirement.evidenceMethod !== "signed-statement";
  }
  const { trigger } = value.requirement;
  return (
    value.outcome === "not-applicable" &&
    trigger.kind !== "unconditional" &&
    value.condition.coreLine === trigger.coreLine &&
    value.condition.condition === trigger.condition
  );
}

function indexedAssertions(report: AssessmentReport) {
  const byCase = new Map<string, { bucket: AssertionBucket; row: AssessedAssertion }[]>();
  for (const bucket of buckets) {
    for (const row of report[bucket]) {
      const id = key(row);
      byCase.set(id, [...(byCase.get(id) ?? []), { bucket, row }]);
    }
  }
  return byCase;
}

interface RequiredAssessment {
  /**
   * Records the plan lists as stating no duty (requirements/not-tested.ts, the one list), including those the spec
   * maintainers' list holds out. They neither block nor count toward the pass. Each is printed with its exact Core
   * text and its reason, so the exclusion is never hidden.
   */
  readonly excluded: ExcludedRecord[];
  /** Required records that fail, are absent, or are not decided by an acceptable observation. */
  readonly missing: string[];
  /** Missing records a declaration would have settled, each with the case whose observation it cannot stand over. */
  readonly observedUnderDeclaration: (ObservedCase & { readonly id: string })[];
  /** Duties another party holds, from a declaration in the maintainer-bound plan. Outside the subject's verdict. */
  readonly otherParty: string[];
  /** Required records the subject itself passed. A role whose every duty is another party's has none. */
  readonly own: number;
  /** Signed-statement slots with no screened statement yet. The level waits on the signer, not on the suite. */
  readonly pendingStatements: string[];
}

type Standing = "own" | "other-party" | "pending-statement" | "excluded" | "missing";

interface ExcludedRecord {
  readonly id: string;
  /** The Core sentence, verbatim. */
  readonly quote: string;
  /** Why it states no duty, or the link to the maintainers' list that holds it out. */
  readonly reason: string;
}

/** A case that measured an absent path, with the discovery and the refusal that showed it. */
const isMeasuredAbsentPath = (value: AssessedAssertion): boolean =>
  value.outcome === "not-applicable" &&
  value.absentPath !== undefined &&
  isProof(value.absentPath.discovery) &&
  isProof(value.absentPath.refusal);

/**
 * Every planned case was observed once, in the required bucket, for the planned requirement, and either decided the
 * record or measured an absent path. As in the report (result.ts recordFromReading), a measured absent path decides
 * nothing: at least one case must decide the record.
 */
function casesPass(
  id: string,
  cases: readonly { caseId: string; failsOnly?: true; requirement: PlannedRecord["record"] }[],
  byCase: ReturnType<typeof indexedAssertions>
): boolean {
  let decided = false;
  const each = cases.every((planned) => {
    const hits = byCase.get(`${id}/${planned.caseId}`);
    const hit = hits?.[0];
    const value = hit?.row;
    if (planned.failsOnly && !(value && (value.outcome === "fail" || value.outcome === "error"))) {
      // An alongside case that did not fail decides nothing, whether or not the report lists it (AssertionPlanItem.failsOnly).
      return true;
    }
    if (
      !(
        hits?.length === 1 &&
        hit?.bucket === "required" &&
        value !== undefined &&
        isDeepStrictEqual(value.requirement, planned.requirement)
      )
    ) {
      return false;
    }
    if (isMeasuredAbsentPath(value)) {
      return true;
    }
    decided = true;
    return acceptable(value);
  });
  return each && decided;
}

/**
 * A case the clause names (matrix.ts triggerAbsentCaseIds) observed the record's own Core trigger absent, once, with
 * proof, and no case of the record failed. As in the report (result.ts triggerMeasuredAbsent), that decides the record
 * does not apply, whatever its other cases did.
 */
function triggerMeasuredAbsent(
  id: string,
  cases: readonly { caseId: string; requirement: PlannedRecord["record"] }[],
  byCase: ReturnType<typeof indexedAssertions>
): boolean {
  const named = clauseById(id)?.triggerAbsentCaseIds ?? [];
  const hitsOf = (caseId: string) => byCase.get(`${id}/${caseId}`) ?? [];
  if (named.length === 0 || cases.some(({ caseId }) => hitsOf(caseId).some(({ row }) => row.outcome === "fail"))) {
    return false;
  }
  return cases.some((planned) => {
    const hits = hitsOf(planned.caseId);
    const value = hits[0]?.row;
    return (
      named.some((caseId) => planned.caseId === caseId || planned.caseId === `${caseId}@${id}`) &&
      hits.length === 1 &&
      hits[0]?.bucket === "required" &&
      value !== undefined &&
      isDeepStrictEqual(value.requirement, planned.requirement) &&
      value.outcome === "not-applicable" &&
      value.absentPath === undefined &&
      acceptable(value)
    );
  });
}

/** A service's or a declared-over part that was observed to pass; the other party's part stays outside the verdict. */
function observedPart(entry: PlannedRecord, byCase: ReturnType<typeof indexedAssertions>): Standing {
  const observed = entry.kind === "declared" ? entry.underlying : entry;
  if (entry.kind !== "scoped" && entry.kind !== "declared") {
    return "missing";
  }
  if (observed.kind !== "cases" && observed.kind !== "scoped") {
    return "missing";
  }
  return casesPass(entry.record.id, observed.cases, byCase) ? "own" : "missing";
}

/**
 * The row's condition and evidence are the declaration's: exactly, or, in a public view, as the one public form shows the
 * declaration's evidence (publish.ts). A private row has to equal the declaration exactly; a public row has to equal what
 * the public view makes of it, so a changed claim or source still fails on either view.
 */
function reportedBasisIsDeclared(
  reported: { readonly condition: unknown; readonly evidence: unknown },
  declaration: { readonly condition: unknown; readonly evidence: readonly AssertionEvidence[] },
  report: AssessmentReport
): boolean {
  if (isDeepStrictEqual(reported, { condition: declaration.condition, evidence: declaration.evidence })) {
    return true;
  }
  const form = publicEvidenceForm(report);
  return isDeepStrictEqual(reported, {
    condition: withoutSourceCitations(declaration.condition),
    evidence: declaration.evidence.map((item) => form.basis(item, false)),
  });
}

/** A case of a record that ran and observed something: a pass, a failure, an error or an inconclusive stop. */
interface ObservedCase {
  readonly caseId: string;
  readonly outcome: AssessedAssertion["outcome"];
}

/**
 * The first case of a declared or scoped record that observed anything but Not run or Not applicable. A declaration
 * fills only what no case observed (declared-outcomes.ts), so such a case leaves the record to its cases: a declaration
 * never settles it, and admission counts it missing with this case as the reason.
 */
function observedUnderDeclaration(
  entry: PlannedRecord,
  byCase: ReturnType<typeof indexedAssertions>
): ObservedCase | undefined {
  const planned = entry.kind === "declared" ? entry.underlying : entry;
  const cases = planned.kind === "cases" || planned.kind === "scoped" ? planned.cases : [];
  for (const { caseId } of cases) {
    const hit = (byCase.get(`${entry.record.id}/${caseId}`) ?? []).find(({ row }) => observedSomething(row));
    if (hit) {
      return { caseId, outcome: hit.row.outcome };
    }
  }
  return undefined;
}

/**
 * A record whose target declaration shows its Core condition false. It completes the record as the report's exit code
 * already does, when the declaration cites that record's own Core condition with sourced evidence, the report carries
 * exactly that declaration, and no case of the record observed anything the declaration would stand over.
 */
function declaredInapplicable(
  entry: PlannedRecord,
  row: RecordResult,
  byCase: ReturnType<typeof indexedAssertions>,
  report: AssessmentReport
): boolean {
  if (entry.kind !== "declared" || entry.declaration.kind !== "not-applicable") {
    return false;
  }
  const { declaration, record } = entry;
  const reported = row.state === "not-applicable" && "shownBy" in row.basis ? row.basis : undefined;
  return (
    reported?.shownBy === "declaration" &&
    inapplicabilityProblem(record, { recordId: record.id, ...declaration }) === undefined &&
    reportedBasisIsDeclared({ condition: reported.condition, evidence: reported.evidence }, declaration, report) &&
    observedUnderDeclaration(entry, byCase) === undefined
  );
}

const isStatementSlotRow = (row: RecordResult): boolean =>
  row.state === "selected" &&
  row.evidenceMode === "attested" &&
  row.reasons.some(({ code }) => code === "input:statement-list" || code === "input:statement-trust-root");

/** A Warning from a pending erratum is the programme's open question, not the subject's departure: it never blocks. */
const isErratumWarning = (row: RecordResult): boolean =>
  row.state === "selected" &&
  row.verdict === "warning" &&
  row.reasons.every(({ code }) => kindOf(code) === "pending-errata");

/** Where a record that is Not applicable stands: another party's, or a declared inapplicability the plan must support. */
function notApplicableStanding(
  entry: PlannedRecord,
  row: NotApplicableRecord,
  byCase: ReturnType<typeof indexedAssertions>,
  report: AssessmentReport
): Standing | undefined {
  if (row.basis.code === "role:data-holder") {
    return (entry.kind === "declared" || entry.kind === "scoped") && !observedUnderDeclaration(entry, byCase)
      ? "other-party"
      : "missing";
  }
  if ("shownBy" in row.basis && row.basis.shownBy === "declaration") {
    return declaredInapplicable(entry, row, byCase, report) ? "own" : "missing";
  }
  return undefined;
}

/** Whether the record's own cases decided it: a Pass, a pending-erratum Warning, or an inapplicability they observed. */
const decidedByCases = (row: RecordResult): boolean =>
  row.state === "selected"
    ? row.verdict === "pass" || isErratumWarning(row)
    : row.state === "not-applicable" && "shownBy" in row.basis && row.basis.shownBy === "observation";

/**
 * The Section 8 aggregate (Core 1951) stands as its members do: own only when the report did not fail it and every member
 * is the subject's own, another party's or excluded. A member closed by a reviewed statement is own here, through the
 * signing step, and nowhere else; an unsigned statement slot leaves the aggregate pending with it.
 */
function aggregateStanding(
  row: RecordResult,
  members: readonly PlannedRecord[],
  standings: ReadonlyMap<string, Standing>
): Standing {
  const decided = row.state === "selected" && (row.verdict === "pass" || row.verdict === "not-run");
  const of = members.map(({ record }) => standings.get(record.id) ?? "missing");
  if (!decided || of.includes("missing")) {
    return "missing";
  }
  if (of.includes("pending-statement")) {
    return "pending-statement";
  }
  return "own";
}

/**
 * Where a record its own cases decided stands: a Pass, or a Not applicable they observed (decidedByCases). A
 * declaration never decides an observed verdict (declared-outcomes.ts), so a declared record whose own cases observed
 * it Not applicable is judged on that observation, as an undeclared record is. Undefined when no case decided it.
 */
function decidedByCasesStanding(
  entry: PlannedRecord,
  row: RecordResult,
  byCase: ReturnType<typeof indexedAssertions>
): Standing | undefined {
  const { id } = entry.record;
  if (!decidedByCases(row)) {
    return;
  }
  if (entry.kind === "cases") {
    const absent = row.state === "not-applicable" && triggerMeasuredAbsent(id, entry.cases, byCase);
    return absent || casesPass(id, entry.cases, byCase) ? "own" : "missing";
  }
  const cases =
    entry.kind === "declared" && entry.underlying.kind === "cases" && row.state === "not-applicable"
      ? entry.underlying.cases
      : undefined;
  return cases && (triggerMeasuredAbsent(id, cases, byCase) || casesPass(id, cases, byCase) ? "own" : "missing");
}

/**
 * A record its cases observed and passed in the part they can see, and left undecided only for the statement-scoped rest
 * (attestation.ts isStatementResidueOnly, the screen's own rule), closes when a screened, accepted statement covers it:
 * the same slot the screen closes. Every planned case was observed once in the required bucket for the planned
 * requirement; a decided case must be an acceptable pass or a measured absent path. A failed case, an undecided case for
 * any other reason, or no covering statement leaves the record missing.
 */
function statementResidueCloses(
  entry: PlannedRecord,
  row: RecordResult,
  byCase: ReturnType<typeof indexedAssertions>,
  reviewed: ReadonlySet<string>
): boolean {
  const { id } = entry.record;
  if (entry.kind !== "cases" || !reviewed.has(id) || row.state !== "selected" || row.verdict !== "not-run") {
    return false;
  }
  const items: AssessedAssertion[] = [];
  const each = entry.cases.every((planned) => {
    const hits = byCase.get(`${id}/${planned.caseId}`);
    const hit = hits?.[0];
    if (planned.failsOnly && !(hit && (hit.row.outcome === "fail" || hit.row.outcome === "error"))) {
      return true;
    }
    if (
      !(hits?.length === 1 && hit?.bucket === "required" && isDeepStrictEqual(hit.row.requirement, planned.requirement))
    ) {
      return false;
    }
    const value = hit.row;
    items.push(value);
    if (value.outcome === "not-run") {
      return true;
    }
    return isMeasuredAbsentPath(value) || (value.outcome === "pass" && acceptable(value));
  });
  return each && isStatementResidueOnly(items);
}

/** Where one required record stands for admission. */
function standing(
  entry: PlannedRecord,
  row: RecordResult,
  byCase: ReturnType<typeof indexedAssertions>,
  reviewed: ReadonlySet<string>,
  report: AssessmentReport
): Standing {
  const { id } = entry.record;
  if (entry.kind === "not-tested" && row.state === "uncovered" && row.why === "no-duty") {
    return "excluded";
  }
  if (row.state === "not-applicable") {
    const settled = notApplicableStanding(entry, row, byCase, report);
    if (settled) {
      return settled;
    }
  }
  if (entry.kind === "statement-slot" && isStatementSlotRow(row)) {
    return reviewed.has(id) ? "own" : "pending-statement";
  }
  const decided = decidedByCasesStanding(entry, row, byCase);
  if (decided) {
    return decided;
  }
  if (statementResidueCloses(entry, row, byCase, reviewed)) {
    return "own";
  }
  return row.state === "selected" && row.verdict === "pass" ? observedPart(entry, byCase) : "missing";
}

/**
 * Governance §5.2: Registered needs the role's suite "passed". The report's own exit code already puts another
 * party's duty outside the subject's verdict (it neither fails nor completes it); admission follows it. Such a row
 * neither blocks nor counts toward the pass, and it is listed so the committee sees what was left to others. Only a
 * declaration inside the maintainer-bound plan can make a row another party's: a rebuilt summary without that
 * declaration does not match the report, and the summary check blocks it.
 */
function assessRequired(
  entries: readonly PlannedRecord[],
  byCase: ReturnType<typeof indexedAssertions>,
  report: AssessmentReport,
  reviewed: ReadonlySet<string>
): RequiredAssessment {
  const grouped: Record<Standing, string[]> = {
    own: [],
    "other-party": [],
    "pending-statement": [],
    excluded: [],
    missing: [],
  };
  const excluded: ExcludedRecord[] = [];
  const overDeclaration: (ObservedCase & { readonly id: string })[] = [];
  const standings = new Map<string, Standing>();
  const required = entries.filter(isRequired);
  // The Section 8 aggregate stands on its members' own standings, so it is placed after them.
  for (const entry of [
    ...required.filter(({ kind }) => kind !== "aggregate"),
    ...required.filter(({ kind }) => kind === "aggregate"),
  ]) {
    const { id } = entry.record;
    const matches = report.records.filter((value) => value.record.id === id);
    const [row] = matches;
    const sound =
      matches.length === 1 &&
      row &&
      isDeepStrictEqual(row.record, entry.record) &&
      !(row.state === "selected" && row.verdict === "fail");
    let where: Standing = "missing";
    if (sound) {
      where =
        entry.kind === "aggregate"
          ? aggregateStanding(row, entries.filter(isAggregateMember), standings)
          : standing(entry, row, byCase, reviewed, report);
    }
    standings.set(id, where);
    grouped[where].push(id);
    const observed = where === "missing" && entry.kind === "declared" && observedUnderDeclaration(entry, byCase);
    if (observed) {
      overDeclaration.push({ id, ...observed });
    }
    if (where === "excluded" && entry.kind === "not-tested") {
      excluded.push({ id, quote: entry.record.text, reason: entry.reason });
    }
  }
  return {
    excluded,
    missing: grouped.missing,
    observedUnderDeclaration: overDeclaration,
    otherParty: grouped["other-party"],
    pendingStatements: grouped["pending-statement"],
    own: grouped.own.length,
  };
}

const blocker = (
  item: AdmissionBlocker["item"],
  reason: string,
  requirementIds: readonly string[] = []
): AdmissionBlocker => ({ item, reason, requirementIds });

function intakeBlockers(report: AssessmentReport, intake: IntakeFacts, actualReportSha256: string): AdmissionBlocker[] {
  const common: AdmissionBlocker[] = [];
  if (intake.completeForm !== true) {
    common.push(blocker("1", "Participation form has not been confirmed complete."));
  }
  if (typeof intake.specificationVersion !== "string" || !intake.specificationVersion.trim()) {
    common.push(blocker("2", "Submission does not name a specification version."));
  } else if (
    (intake.specificationVersion !== SPEC_SOURCE.revision && intake.specificationVersion !== SPEC_SOURCE.version) ||
    report.spec.sha256 !== SPEC_SOURCE.sha256
  ) {
    common.push(blocker("6a", "This pinned evaluator cannot reproduce evidence for that named specification version."));
  }
  if (intake.reportSubjectId !== report.subject.id || intake.reportSubjectVersion !== report.subject.version) {
    common.push(blocker("3", "Intake did not verify the report's exact subject and version."));
  }
  if (intake.accountabilityConfirmed !== true) {
    common.push(blocker("3", "Accountable party and contact have not been confirmed."));
  }
  if (intake.dco !== true) {
    common.push(blocker("4", "Submission DCO sign-off has not been confirmed."));
  }
  if (
    typeof intake.reproducedReportSha256 !== "string" ||
    !SHA256.test(intake.reproducedReportSha256) ||
    intake.reproducedReportSha256 !== actualReportSha256
  ) {
    common.push(blocker("6a", "The assessed report does not match the reproducer’s verified report digest."));
  }
  const { suite } = report;
  if (
    intake.reproductionVerified !== true ||
    !suite?.version?.trim() ||
    suite.dirty !== false ||
    !suite.revision ||
    !FULL_COMMIT.test(suite.revision) ||
    suite.revision !== intake.suiteRevision
  ) {
    common.push(blocker("6a", "A reproducible result from the named clean and pinned suite has not been verified."));
  }
  return common;
}

function screenedSlots(report: AssessmentReport, intake: IntakeFacts, options: AdmissionsOptions) {
  const { context, statements } = options;
  if (
    !(context && statements) ||
    intake.reportSubjectSha256 !== subjectSha256(context.subject) ||
    context.subject.party.id !== report.subject.id ||
    // As the in-run screen refuses them (publish.ts screenAssessment): a run that recorded no subject digest, or another
    // subject's, takes no statement, whatever the intake says.
    wrongRun(report, context.subject) !== undefined
  ) {
    return {
      covered: new Set<string>(),
      attested: [],
      exactSet: !(report.signedStatements?.length || statements?.length),
    };
  }
  try {
    const checked = screenAttestations(report, statements, { ...context, maxAgeDays: context.maxAgeDays ?? 365 });
    // Registered coverage is a self-attestation: each accepted statement's signer
    // principal must be the accountable party for this subject, not merely a
    // trusted signer. The CLI trust root names principals by signer name, so
    // there the signer must equal the subject party id.
    const accountable = checked.accepted.every(({ statement }) => {
      const identity = context.verifier.identify({ party: statement.signer, role: "signer" });
      return identity ? identity.principal === context.subject.party.id : statement.signer === context.subject.party.id;
    });
    if (!accountable) {
      return { covered: new Set<string>(), attested: [], exactSet: false };
    }
    const attested = checked.accepted.flatMap(({ statement, label, closes }) =>
      closes.map((requirementId) => ({ requirementId, label, statementSha256: statementSha256(statement) }))
    );
    const inputMatchesAttached =
      statements.length === checked.accepted.length &&
      checked.refused.length === 0 &&
      checked.accepted.every(({ refusedSlots }) => refusedSlots.length === 0) &&
      new Set(statements.map(statementSha256)).size === statements.length &&
      isDeepStrictEqual(
        checked.report.signedStatements.map(admissionCanonical).sort(lexical),
        report.signedStatements.map(admissionCanonical).sort(lexical)
      );
    return {
      covered: new Set(attested.map(({ requirementId }) => requirementId)),
      attested,
      exactSet: inputMatchesAttached,
    };
  } catch {
    return { covered: new Set<string>(), attested: [], exactSet: false };
  }
}

function roleBlockers(role: AdmissionRole, report: AssessmentReport, intake: IntakeFacts): AdmissionBlocker[] {
  const result: AdmissionBlocker[] = [];
  if (role === "source-declaration") {
    if (intake.sourceSchemaValidated !== true) {
      result.push(blocker("7", "Source schema validation is not confirmed."));
    }
    if (intake.sourceEndpointsResolved !== true) {
      result.push(blocker("8", "Declared endpoint resolution is not confirmed."));
    }
    if (
      typeof intake.sourceUpdate !== "boolean" ||
      (intake.sourceUpdate && intake.sourceSubmitterAuthorized !== true)
    ) {
      result.push(blocker("8a", "The submission has not established that it is new or an authorized source update."));
    }
  }
  if (
    (role === "authorization-server" || role === "resource-server") &&
    // A record Not applicable by an unclaimed role says the report did not assess this one.
    !report.records.some(
      (row) => row.record.role === role && !(row.state === "not-applicable" && row.basis.code === `role:${role}`)
    )
  ) {
    result.push(blocker("11", "Operator results do not state this claimed Core role."));
  }
  return result;
}

function verifiedBlockers(role: AdmissionRole, intake: IntakeFacts): AdmissionBlocker[] {
  const result: AdmissionBlocker[] = [];
  if (intake.corporateIdentityAttached !== true) {
    result.push(blocker("9", "Required corporate identity proof is not attached."));
  }
  if (role === "source-declaration" && intake.sourcePublisherIsDataHolder !== true) {
    result.push(blocker("9", "Verified Source publisher identity as the data holder is not confirmed (§5.5)."));
  }
  if (role === "client" && intake.accessorLegalAttestationAttached !== true) {
    result.push(blocker("10", "Required accessor legal attestation with named liable entity is not attached."));
  }
  return result;
}

const plainObject = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
const recordRow = (value: unknown): boolean => typeof plainObject(plainObject(value)?.record)?.id === "string";
const evidenceRow = (value: unknown): boolean => {
  const row = plainObject(value);
  return typeof row?.source === "string" && typeof row.observation === "string";
};
const assertionRow = (value: unknown): boolean => {
  const row = plainObject(value);
  const condition = plainObject(row?.condition);
  return (
    typeof row?.caseId === "string" &&
    typeof plainObject(row.requirement)?.id === "string" &&
    (row.evidence === undefined || (Array.isArray(row.evidence) && row.evidence.every(evidenceRow))) &&
    (row.outcome !== "not-applicable" ||
      (typeof condition?.coreLine === "number" && typeof condition.condition === "string"))
  );
};
const suiteShape = (value: unknown): boolean => {
  if (value === undefined) {
    return true;
  }
  const suite = plainObject(value);
  return (
    typeof suite?.version === "string" &&
    (suite.revision === null || typeof suite.revision === "string") &&
    (suite.dirty === null || typeof suite.dirty === "boolean")
  );
};

export function malformedAdmissionInput(reason: string) {
  return {
    authorization: "eligibility-only" as const,
    subject: null,
    attestedSlots: [],
    roles: [],
    inputBlockers: [blocker("6a", reason)],
  };
}

function scopeBlockers(report: AssessmentReport, plan: AssessmentPlan, byCase: ReturnType<typeof indexedAssertions>) {
  const expected = new Map(
    plan.cases.map(({ caseId, requirement }) => [`${requirement.id}/${caseId}`, bucketFor(requirement.level)])
  );
  const knownIds = new Set([...plan.entries.map(({ record }) => record.id), ...plan.outOfScope.map(({ id }) => id)]);
  const invalidAssertionIds = new Set<string>();
  let invalidAssertionCount = 0;
  for (const [id, rows] of byCase) {
    if (rows.length !== 1 || rows[0]?.bucket !== expected.get(id)) {
      invalidAssertionCount += rows.length;
      for (const { row } of rows) {
        if (knownIds.has(row.requirement.id)) {
          invalidAssertionIds.add(row.requirement.id);
        }
      }
    }
  }
  const seenIds = new Set<string>();
  const invalidRecordIds = new Set<string>();
  let invalidRecordCount = 0;
  for (const { record } of report.records) {
    if (!knownIds.has(record.id) || seenIds.has(record.id)) {
      invalidRecordCount += 1;
      if (knownIds.has(record.id)) {
        invalidRecordIds.add(record.id);
      }
    }
    seenIds.add(record.id);
  }
  // An alongside row (AssertionPlanItem.failsOnly) decides nothing unless it fails, so a report that omits one could hide the
  // failure. A full plan therefore requires it. A run restricted to selected tests (suite.ts restrictToGroup) has no such item
  // in its plan, so nothing is required of it there.
  const omittedAlongside = plan.entries.flatMap((entry) =>
    entry.kind === "cases"
      ? entry.cases.filter(({ failsOnly, caseId }) => failsOnly && !byCase.has(`${entry.record.id}/${caseId}`))
          .map(({ caseId }) => `${entry.record.id}/${caseId}`)
      : []
  );
  return [
    ...(omittedAlongside.length
      ? [
          blocker(
            "6a",
            `The report omits ${omittedAlongside.length} planned alongside rows, which can only fail a record: ${omittedAlongside.join(", ")}.`,
            [...new Set(omittedAlongside.map((id) => id.slice(0, id.indexOf("/"))))]
          ),
        ]
      : []),
    ...(invalidAssertionCount
      ? [
          blocker(
            "6a",
            `${invalidAssertionCount} assertion rows are unplanned, repeated or in the wrong outcome section.`,
            [...invalidAssertionIds]
          ),
        ]
      : []),
    ...(invalidRecordCount
      ? [
          blocker("6a", `The report contains ${invalidRecordCount} unplanned or repeated record rows.`, [
            ...invalidRecordIds,
          ]),
        ]
      : []),
  ];
}

function verifyReportSummary(report: AssessmentReport, plan: AssessmentPlan): boolean {
  try {
    const rebuilt = assessPlan({
      subject: report.subject,
      plan,
      results: [...report.required, ...report.should, ...report.may],
      signedStatements: report.signedStatements,
      ...(report.suite && { suite: report.suite }),
    });
    // A private report's records equal the rebuilt ones. A public report's records equal what the one public view makes of
    // them (publish.ts), so the check rebuilds from the plan and projects the same way; it accepts no other difference.
    const publicRecords = () =>
      publicAssessmentReport({
        ...rebuilt,
        ...(report.implementationStatement && { implementationStatement: report.implementationStatement }),
      }).records;
    return (
      (isDeepStrictEqual(rebuilt.records, report.records) || isDeepStrictEqual(publicRecords(), report.records)) &&
      rebuilt.assessmentVersion === report.assessmentVersion &&
      isDeepStrictEqual(rebuilt.counts, report.counts) &&
      rebuilt.exitCode === report.exitCode
    );
  } catch {
    return false;
  }
}

/** Evaluate eligibility only. Verified still needs the public committee recommendation under §5.1. */
export function assessAdmissions(
  report: AssessmentReport | null | undefined,
  intake: IntakeFacts | null | undefined,
  options: AdmissionsOptions = {}
) {
  const submitted = report as Partial<AssessmentReport> | null | undefined;
  if (
    !(Array.isArray(intake?.roles) && intake.roles.length && intake.roles.every(knownRole)) ||
    new Set(intake.roles).size !== intake.roles.length
  ) {
    return {
      authorization: "eligibility-only" as const,
      subject: null,
      attestedSlots: [],
      roles: [],
      inputBlockers: [blocker("1", "Intake must state explicit, distinct supported roles.")],
    };
  }
  if (
    !(
      Array.isArray(report?.records) &&
      Array.isArray(report.required) &&
      Array.isArray(report.should) &&
      Array.isArray(report.may) &&
      Array.isArray(report.signedStatements) &&
      submitted?.assessmentVersion === "3"
    ) ||
    typeof submitted.subject?.id !== "string" ||
    !report.subject.id.trim() ||
    typeof submitted.subject.version !== "string" ||
    !report.subject.version.trim() ||
    typeof submitted.spec?.sha256 !== "string" ||
    !suiteShape(submitted.suite) ||
    report.records.some((row) => !recordRow(row)) ||
    [...report.required, ...report.should, ...report.may].some((row) => !assertionRow(row))
  ) {
    return malformedAdmissionInput("Assessment shape is not usable as reproducible suite evidence.");
  }
  const roles: readonly ClauseRole[] = intake.roles;
  const plan =
    options.plan ??
    buildAssessmentPlan({
      roles,
      artifacts: roles.includes("source-declaration") ? ["source-declaration"] : [],
      // A confirmation-only case is in the plan when the report carries a result for it.
      cases: registeredFamilyCases(
        new Set([...report.required, ...report.should, ...report.may].map(({ caseId }) => caseId))
      ),
    });
  const byCase = indexedAssertions(report);
  const screened = screenedSlots(report, intake, options);
  const actualReportSha256 =
    options.actualReportSha256 ?? createHash("sha256").update(JSON.stringify(report)).digest("hex");
  const common = [...intakeBlockers(report, intake, actualReportSha256), ...scopeBlockers(report, plan, byCase)];
  if (!authenticatedIntake(intake, options.programmeIntake)) {
    common.push(blocker("6a", "Intake facts need a signature from the configured programme maintainer."));
  }
  if (options.plan && intake.programmePlanSha256 !== admissionPlanSha256(options.plan)) {
    common.push(blocker("6a", "The programme maintainer receipt does not bind the explicit plan override."));
  }
  if (!screened.exactSet) {
    common.push(blocker("6a", "Attached statements are not exactly the independently screened statement set."));
  }
  const offered = (report.absenceProbes?.findings ?? []).filter(({ state }) => state === "failed");
  if (offered.length > 0) {
    common.push(
      blocker(
        "6a",
        "An absence probe shows the product offers a feature its declaration says is not offered.",
        offered.flatMap(({ rules }) => rules)
      )
    );
  }
  if (!verifyReportSummary(report, plan)) {
    common.push(blocker("6a", "Record outcomes, counts, or exit code do not match the trusted plan and assertions."));
  }
  return {
    authorization: "eligibility-only" as const,
    subject:
      intake.reportSubjectId === report.subject.id && intake.reportSubjectVersion === report.subject.version
        ? { id: intake.reportSubjectId, version: intake.reportSubjectVersion }
        : null,
    inputBlockers: [],
    attestedSlots: screened.exactSet ? screened.attested : [],
    roles: intake.roles.map((role) => {
      const registered = [...common];
      const entries = plan.entries.filter(({ record }) => record.role === role);
      const required = assessRequired(entries, byCase, report, screened.covered);
      if (
        !entries.some(isRequired) ||
        required.missing.length ||
        (required.own === 0 && !required.pendingStatements.length)
      ) {
        registered.push(
          blocker(
            "6a",
            `Required executable or eligible residual evidence for ${role} is absent or does not pass.`,
            required.missing
          )
        );
      }
      for (const { id, caseId, outcome } of required.observedUnderDeclaration) {
        registered.push(
          blocker(
            "6a",
            `${id} is missing: a declaration settles only what no case observed, and case ${caseId} observed ${outcome}.`,
            [id]
          )
        );
      }
      if (required.pendingStatements.length) {
        registered.push(
          blocker(
            "6a",
            `Pending, not failed: ${required.pendingStatements.length} signed statements for ${role} are not supplied or not screened.`,
            required.pendingStatements
          )
        );
      }
      // Advisory slots can remain open without becoming Registered prerequisites.
      const advisoryPending = entries.flatMap((entry) => {
        const { id } = entry.record;
        if (entry.kind !== "statement-slot" || isRequired(entry) || sourceDeclarationSlotReason(id) === undefined) {
          return [];
        }
        const row = report.records.find(({ record }) => record.id === id);
        return row && standing(entry, row, byCase, screened.covered, report) === "pending-statement" ? [id] : [];
      });
      const pendingStatements = [...required.pendingStatements, ...advisoryPending];
      registered.push(...roleBlockers(role, report, intake));
      const verified = [...registered, ...verifiedBlockers(role, intake)];
      const eligibleForRecommendation = verified.length === 0;
      verified.push(
        blocker("11", "A machine-verified full committee recommendation is not supported by this admission path.")
      );
      return {
        role,
        otherPartyRecords: required.otherParty,
        excluded: { count: required.excluded.length, records: required.excluded },
        ...(role === "source-declaration" && pendingStatements.length > 0 && { pendingStatements }),
        registered: { eligible: registered.length === 0, blockers: registered },
        verified: {
          eligible: false,
          eligibleForRecommendation,
          blockers: verified,
          committeeRecommendationRequired: true,
        },
      };
    }),
  };
}
