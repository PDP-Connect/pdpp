// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The per-requirement machine-readable result.
//
// `ConformanceReport` answers "how did each Section 9 item fare". This answers
// the finer question a third party audits: for each normative CLAUSE of
// spec-core.md, what is the evidence. One entry per v0.1 MUST clause, with the
// SHOULD clauses listed separately under their own label so a recommendation
// never lands in a MUST count.
//
// The roll-up from case outcomes to a clause result is `rollUpClauseResult`,
// a pure function. It is deliberately small: the rule a reader needs to
// trust a `pass` is one they can read in a minute.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { profilePublisherCheckId } from "../profile-publisher.ts";
import type { Role } from "../requirements/catalog.ts";
import { isCoreRole, requirementById, SPEC_SOURCE } from "../requirements/catalog.ts";
import type { EvidenceProcedure } from "../requirements/evidence-plans.ts";
import {
  EVIDENCE_DECISIONS,
  EVIDENCE_PROCEDURES,
  evidenceGapNote,
  evidenceProcedureFor,
} from "../requirements/evidence-plans.ts";
import type { ClauseEntry, ClauseRole, ExternalClauseActor, Observable } from "../requirements/matrix.ts";
import { CLAUSE_MATRIX, clauseById, clauseSection } from "../requirements/matrix.ts";
import { makeSpecLocator } from "../requirements/spec-scan.ts";
import { sourceDeclarationCheckId } from "../source/declaration-evidence.ts";
import type { RecordResult, RecordSummary } from "./record-result.ts";
import { summarizeRecord } from "./record-result.ts";
import type { CaseObservation, CaseResult, ConformanceReport } from "./result.ts";
import type { Outcome, RollUp } from "./roll-up.ts";
import { caseViolation, isUndecidedRollUp, sortedReasons, worstRollUp } from "./roll-up.ts";
import type { ReportView } from "./shareable.ts";
import type { SampledPass } from "./tested-example.ts";
import { recordedExample, sampledPass } from "./tested-example.ts";
import type { Reason } from "./verdict.ts";
import { foldFailForLevel, INPUT, kindOf, reason } from "./verdict.ts";

export const REQUIREMENTS_REPORT_VERSION = "3";

/**
 * A clause result reflects the evidence for all of the target's roles that it binds. It is one of the six verdicts,
 * Not applicable, or Uncovered (no case in this suite release decides the clause). A clause that binds only roles the
 * target does not claim is Not applicable with a `role:<role>` basis, as the record for it is in `assessment.json`.
 */
export type ClauseResult = RollUp;

/** One case's outcome as a clause roll-up reads it. */
export interface ClauseCaseOutcome {
  /**
   * Set for a case of a role the target does not claim. It decides nothing here and reads Not applicable, with the
   * role as its basis.
   */
  readonly basis?: `role:${string}`;
  readonly caseId?: string;
  readonly outcome: Outcome;
  /** Why a Warning, Inconclusive, Not run or Error case decided as it did. */
  readonly reason?: Reason;
}

export interface ClauseCaseEntry extends ClauseCaseOutcome {
  readonly caseId: string;
  readonly httpStatuses?: readonly number[];
  readonly observation?: CaseObservation;
}

export interface RequirementEntry extends Partial<SampledPass> {
  readonly applicability: string;
  readonly applicableByRole: readonly RequirementRoleEntry[];
  /**
   * Set when the clause is Not applicable because it binds only roles the target does not claim (or only another
   * party): the role it names, as the record's basis does in `assessment.json`.
   */
  readonly basis?: `role:${string}`;
  readonly cases: readonly ClauseCaseEntry[];
  readonly clauseId: string;
  /** Procedure for obligations outside the Core implementer verdicts, such as publishing profiles. */
  readonly externalActorEvidence?: {
    readonly actors: readonly ExternalClauseActor[];
    readonly evidenceProcedureId: string;
    readonly profilePublisherCheckId?: string;
    readonly sourceCheckId?: string;
  };
  /** What the matrix says this clause's evidence does NOT establish; present even on a pass. */
  readonly gapNote?: string;
  readonly level: "must" | "should";
  readonly observable: Observable;
  /** Why the result is not a Pass: the deciding cases' reasons, or the open evidence slot. Empty for Pass and Not applicable. */
  readonly reasons: readonly Reason[];
  readonly result: ClauseResult;
  readonly role: readonly ClauseRole[];
  /** Section number of spec-core.md ("A" for Appendix A). */
  readonly section: string;
  readonly sectionNineItems: readonly string[];
  readonly specAnchor: string;
  /** 1-indexed line of spec-core.md the clause text starts on. */
  readonly specLine: number;
  readonly text: string;
}

export interface RequirementsReport {
  readonly evidenceDecisions: typeof EVIDENCE_DECISIONS;
  /** Procedures for unresolved claimed roles and obligations that bind external actors. */
  readonly evidenceProcedures: readonly EvidenceProcedure[];
  readonly header: {
    readonly disclosure?: "shareable";
    readonly reportVersion: typeof REQUIREMENTS_REPORT_VERSION;
    readonly runAt: string;
    readonly specFile: string;
    readonly specSha256: string;
    readonly specVersion: string;
    readonly suiteVersion: string;
    readonly suiteSha256: string;
    readonly targetId: string;
    readonly targetVersion: string;
    readonly targetBaseUrl: string;
    readonly targetReviewIdentity?: ConformanceReport["target"]["reviewIdentity"];
    readonly targetRoles: ConformanceReport["target"]["roles"];
  };
  /** One entry per v0.1 MUST clause. */
  readonly must: readonly RequirementEntry[];
  /** The same result per record as `assessment.json`, when the run assessed its records. */
  readonly records?: readonly RecordSummary[];
  /** Scoped human findings stay separate from case outcomes. */
  readonly reviewEvidence: ReportView["reviewEvidence"];
  /** One entry per v0.1 SHOULD clause. A SHOULD result never counts toward conformance. */
  readonly should: readonly RequirementEntry[];
  /** MUST clauses and SHOULD clauses counted per result value, kept apart. */
  readonly summary: {
    readonly must: Readonly<Record<ClauseResult, number>>;
    readonly should: Readonly<Record<ClauseResult, number>>;
  };
}

export const CLAUSE_RESULTS: readonly ClauseResult[] = [
  "pass",
  "warning",
  "fail",
  "inconclusive",
  "not-run",
  "error",
  "uncovered",
  "not-applicable",
];

export interface ClauseRollUp extends Partial<SampledPass> {
  /** Why the result is not a Pass: the deciding cases' reasons, or the open evidence slot. Empty for Pass, Not applicable and Uncovered. */
  readonly reasons: readonly Reason[];
  readonly result: ClauseResult;
}

const rolled = (result: ClauseResult, reasons: readonly Reason[] = []): ClauseRollUp => ({ result, reasons });

/** What a case that decided nothing says: its own reason, or the suite's own when it gave none. */
const undecidedReason = (found: ClauseCaseOutcome): Reason =>
  found.reason ?? reason.suiteError(`Case ${found.caseId ?? "(unnamed)"} decided nothing and gave no reason.`);

/**
 * A failure remains visible even if other evidence is absent, except that a SHOULD clause cannot Fail: a departure is a
 * Warning and never blocks a claim. A case that decided nothing keeps the clause undecided, never a pass; a clause with
 * no case is Uncovered. A clause whose every case is Not applicable (each shown by evidence) is Not applicable. A gap
 * note describes what the evidence does not establish; it never lowers a pass.
 */
export function rollUpClauseResult(input: {
  readonly cases: readonly ClauseCaseOutcome[];
  readonly clauseId: string;
  readonly gapNote?: string;
  readonly level?: ClauseEntry["level"];
  readonly observable: Observable;
}): ClauseRollUp {
  const { cases, clauseId, gapNote, level, observable } = input;
  const gap = gapNote?.trim() || undefined;

  const failed = cases.filter(({ outcome }) => outcome === "fail");
  if (failed.length > 0) {
    const text = failed.map(({ caseId }) => caseViolation(caseId ?? clauseId).text).join(" ");
    const folded = foldFailForLevel(level ?? "must", text);
    return rolled(folded.verdict, [folded.reason]);
  }
  const scoped = cases.filter(({ basis }) => basis === undefined);
  if (observable === "review-only") {
    return rolled("not-run", [reason.input(INPUT.review(clauseId), gap ?? `A review of clause ${clauseId}.`)]);
  }
  if (scoped.length === 0) {
    return rolled("uncovered");
  }
  const undecided = scoped.filter(({ outcome }) => isUndecidedRollUp(outcome));
  if (undecided.length > 0) {
    const worst = worstRollUp(undecided.map(({ outcome }) => outcome));
    return rolled(worst, sortedReasons(undecided.filter(({ outcome }) => outcome === worst).map(undecidedReason)));
  }
  if (scoped.every(({ outcome }) => outcome === "not-applicable")) {
    return rolled("not-applicable");
  }
  const warnings = scoped.filter(({ outcome }) => outcome === "warning");
  if (warnings.length > 0) {
    if (level === "should") {
      return rolled("warning", sortedReasons(warnings.map(undecidedReason)));
    }
    if (!scoped.some(({ outcome }) => outcome === "pass")) {
      return rolled("error", [
        reason.suiteError(
          gap ?? "A pass or fail for this MUST: the cases recorded only a SHOULD-level warning, which cannot decide it."
        ),
      ]);
    }
  }
  return rolled("pass");
}

export interface ClauseRoleRollUp extends ClauseRollUp {
  readonly role: Role;
}

interface RequirementRoleEntry extends ClauseRoleRollUp {
  /** Look up the procedure in the report's evidenceProcedures. The expected behavior is this entry's clause. */
  readonly evidenceProcedureId?: string;
}

interface ClauseAssessment extends ClauseRollUp {
  readonly applicableByRole: readonly ClauseRoleRollUp[];
  readonly basis?: `role:${string}`;
  readonly cases: readonly ClauseCaseEntry[];
}

type CaseFinding = Pick<
  CaseResult,
  "detail" | "evidence" | "httpStatuses" | "observation" | "outcome" | "reason" | "testedExample"
> &
  Partial<Pick<CaseResult, "assertion">>;
export function caseRole(caseId: string): Role | undefined {
  const scope = caseId.split("/")[0] ?? "";
  const roles = clauseById(scope)?.role.filter(isCoreRole);
  return requirementById(scope)?.role ?? (roles?.length === 1 ? roles[0] : undefined);
}

/** Scoped review findings by `<clauseId>/<role>`. A review closes only the slot assigned to review. */
export type ReviewFindings = ReadonlyMap<string, string>;

/**
 * Close the clause's remaining required slots over a passing executable roll-up.
 *
 * A mixed-evidence clause has two slots: the executable observations and a scoped review of
 * what they cannot establish. It passes once both pass.
 * A review-only clause has no executable slot: a failed review fails it, and a passing review is
 * counted as reviewed, not as a tested pass. A sample needs a same-run record
 * of every passing case. A distinct gap still requires its own evidence.
 */
function closeSlots(
  rollUp: ClauseRollUp,
  clause: ClauseEntry,
  role: Role,
  review: string | undefined,
  gapNote: string | undefined,
  sampled: SampledPass | undefined
): ClauseRollUp {
  // A review-only clause has no executable slot. A failed scoped review is an observed failure.
  // A passing review stays "reviewed" in the readiness counts (clauseEvidenceOutcome); it is not a tested pass.
  if (clause.observable === "review-only" && review === "fail" && rollUp.result !== "fail") {
    return rolled("fail", [reason.violation("A scoped review found this clause unmet.")]);
  }
  const mixed = evidenceProcedureFor(clause)?.method === "mixed-evidence" && clause.observable !== "review-only";
  // A failed review is an observed failure. It stands even when the executable slot is open or inapplicable.
  if (mixed && review === "fail" && rollUp.result !== "fail") {
    return rolled("fail", [
      reason.violation("A scoped review found the part of this clause the cases cannot observe unmet."),
    ]);
  }
  if (rollUp.result !== "pass" && rollUp.result !== "warning") {
    return rollUp;
  }
  const partial = clause.partial?.[role];
  if (partial?.scope === "sample" && rollUp.result === "pass") {
    return sampled
      ? { ...rollUp, ...sampled }
      : rolled("error", [
          reason.suiteError("Recorded examples from every passing case are required for this sampled duty."),
        ]);
  }
  const gap = gapNote?.trim() || partial?.reason;
  if (mixed) {
    return review === "pass" || review === "not-applicable"
      ? rollUp
      : rolled("not-run", [
          reason.input(
            INPUT.review(clause.clauseId),
            gap ?? "A scoped review of the part the cases cannot observe is missing."
          ),
        ]);
  }
  if (!partial) {
    return rollUp;
  }
  const text = gap ?? "The cases exercise only part of this clause.";
  // A statement is supplied by its author; a distinct observation needs another suite case.
  return partial.scope === "statement"
    ? rolled("not-run", [reason.input(INPUT.statementList, text)])
    : rolled("error", [reason.suiteError(text)]);
}

/** The suite holds no result for a case the clause names. */
const noResult = (caseId: string): Reason => reason.suiteError(`The report holds no result for case ${caseId}.`);

export function assessClause(
  clause: ClauseEntry,
  results: ReadonlyMap<string, CaseFinding>,
  scopedRoles: ReadonlySet<Role>,
  reviews: ReviewFindings = new Map()
): ClauseAssessment {
  const roles = clause.role.filter((role): role is Role => isCoreRole(role) && scopedRoles.has(role));
  const gapNote = evidenceGapNote(clause);
  const cases: ClauseCaseEntry[] = clause.caseIds.map((caseId) => {
    const role = caseRole(caseId);
    const result = results.get(caseId);
    const base = {
      caseId,
      ...(result?.httpStatuses ? { httpStatuses: result.httpStatuses } : {}),
      ...(result?.observation ? { observation: result.observation } : {}),
    };
    if (role && !scopedRoles.has(role)) {
      return { ...base, outcome: "not-applicable", basis: `role:${role}` };
    }
    if (!result) {
      return { ...base, outcome: "error", reason: noResult(caseId) };
    }
    return { ...base, outcome: result.outcome, ...(result.reason ? { reason: result.reason } : {}) };
  });
  const applicableByRole = roles.map((role) => {
    const roleCases = cases.filter(({ caseId }) => {
      const caseBinding = caseRole(caseId);
      const finding = results.get(caseId);
      const unresolved = !finding || isUndecidedRollUp(finding.outcome) || finding.outcome === "fail";
      return caseBinding === role || (caseBinding === undefined && unresolved);
    });
    const executable = rollUpClauseResult({
      cases: roleCases,
      clauseId: clause.clauseId,
      level: clause.level,
      observable: clause.observable,
      ...(gapNote ? { gapNote } : {}),
    });
    let sampled: SampledPass | undefined;
    if (
      clause.partial?.[role]?.scope === "sample" &&
      executable.result === "pass" &&
      !roleCases.some(({ outcome }) => outcome === "warning")
    ) {
      const passingCases = roleCases.filter(({ outcome }) => outcome === "pass");
      const examples = passingCases.flatMap(({ caseId }) => recordedExample({ ...results.get(caseId), caseId }) ?? []);
      if (examples.length === passingCases.length) {
        sampled = sampledPass(examples);
      }
    }
    // A case that measured the clause's trigger absent decides the record does not apply; a failure still stands.
    const triggerAbsent =
      executable.result !== "fail" &&
      clause.triggerAbsentCaseIds?.some((caseId) => results.get(caseId)?.outcome === "not-applicable") === true;
    return {
      ...(triggerAbsent
        ? rolled("not-applicable")
        : closeSlots(executable, clause, role, reviews.get(`${clause.clauseId}/${role}`), gapNote, sampled)),
      role,
    };
  });

  const worst = worstRollUp(
    applicableByRole.map(({ result }) => result),
    "not-applicable"
  );
  const match = applicableByRole.find((entry) => entry.result === worst);
  if (match) {
    const sample =
      worst === "pass" ? sampledPass(applicableByRole.flatMap((entry) => entry.testedOn ?? [])) : undefined;
    const reasons = sortedReasons(
      applicableByRole.filter((entry) => entry.result === worst).flatMap((entry) => entry.reasons)
    );
    return { result: worst, reasons, ...sample, applicableByRole, cases };
  }
  // A Core role the target does not claim leaves the clause Not applicable to the target, with that role as its basis. So
  // does a clause that binds only another party (a publisher, a source declaration), with that party's evidence.
  const [actor] = clause.role;
  return {
    ...rolled("not-applicable"),
    ...(actor && { basis: `role:${actor}` as const }),
    applicableByRole,
    cases,
  };
}

function sectionOf(clause: ClauseEntry): string {
  return clauseSection(clause.clauseId);
}

/**
 * What the clause view reads of an assessed record: its cases and its outcome in the record vocabulary of this report.
 * A record the clause view never saw (a role the subject does not claim, another party's duty, a pending erratum, a
 * record no case covers) is not here.
 */
interface RecordFinding {
  readonly caseIds: readonly string[];
  readonly outcome: Outcome;
  readonly reason?: Reason;
  readonly record: { readonly id: string };
}

const recordFindings = (rows: readonly RecordResult[]): readonly RecordFinding[] =>
  rows.flatMap((row): RecordFinding[] => {
    const base = { record: row.record, caseIds: row.caseIds };
    if (row.state === "not-applicable") {
      return row.basis.code.startsWith("capability:") ? [{ ...base, outcome: "not-applicable" }] : [];
    }
    if (row.state !== "selected") {
      return [];
    }
    const [first] = row.reasons;
    if (row.verdict === "warning" && row.reasons.some(({ code }) => kindOf(code) === "pending-errata")) {
      return [];
    }
    return [{ ...base, outcome: row.verdict, ...(first && { reason: first }) }];
  });

/**
 * A clause linked to a family case that judges several records takes the outcome of its own record, never the case's joined
 * verdict. The clause view runs only the legacy cases, so the family case has no finding of its own; the assessment holds the
 * per-record outcomes, and the record that shares the clause's id is the one the clause states.
 */
function withRecordFindings(
  clause: ClauseEntry,
  results: ReadonlyMap<string, CaseFinding>,
  records: ReadonlyMap<string, RecordFinding>
): ReadonlyMap<string, CaseFinding> {
  const own = records.get(clause.clauseId);
  if (!own) {
    return results;
  }
  const merged = new Map(results);
  for (const caseId of clause.caseIds) {
    if (!merged.has(caseId) && own.caseIds.some((id) => id.startsWith(`${caseId}@`))) {
      merged.set(caseId, { outcome: own.outcome, ...(own.reason && { reason: own.reason }) });
    }
  }
  return merged;
}

function entryFor(
  clause: ClauseEntry,
  locate: ReturnType<typeof makeSpecLocator>,
  allResults: ReadonlyMap<string, CaseFinding>,
  scopedRoles: ReadonlySet<Role>,
  reviews: ReviewFindings,
  records: ReadonlyMap<string, RecordFinding>
): RequirementEntry {
  const results = withRecordFindings(clause, allResults, records);
  const section = sectionOf(clause);
  const specLine = locate(clause.text, section, clause.specAnchor);
  if (specLine === undefined) {
    throw new Error(`Clause ${clause.clauseId} text is not found in the spec. Check the matrix against the spec.`);
  }
  const assessment = assessClause(clause, results, scopedRoles, reviews);
  const procedure = evidenceProcedureFor(clause);
  const externalActors = clause.role.filter((role): role is ExternalClauseActor => !isCoreRole(role));
  const sourceCheckId = externalActors.includes("source-declaration")
    ? sourceDeclarationCheckId(clause.clauseId)
    : undefined;
  const publisherCheckId = externalActors.includes("profile-publisher")
    ? profilePublisherCheckId(clause.clauseId)
    : undefined;
  const gapNote = evidenceGapNote(clause);
  return {
    clauseId: clause.clauseId,
    level: clause.level as "must" | "should",
    role: clause.role,
    applicability: clause.applicability,
    observable: clause.observable,
    specAnchor: clause.specAnchor,
    section,
    specLine,
    text: clause.text,
    sectionNineItems: clause.requirementIds,
    ...assessment,
    ...(procedure && externalActors.length > 0
      ? {
          externalActorEvidence: {
            actors: externalActors,
            evidenceProcedureId: procedure.id,
            ...(publisherCheckId && { profilePublisherCheckId: publisherCheckId }),
            ...(sourceCheckId && { sourceCheckId }),
          },
        }
      : {}),
    applicableByRole: assessment.applicableByRole.map((entry) =>
      procedure && entry.result !== "pass" && entry.result !== "fail"
        ? { ...entry, evidenceProcedureId: procedure.id }
        : entry
    ),
    ...(gapNote ? { gapNote } : {}),
  };
}

function countResults(entries: readonly RequirementEntry[]): Record<ClauseResult, number> {
  const counts = Object.fromEntries(CLAUSE_RESULTS.map((r) => [r, 0])) as Record<ClauseResult, number>;
  for (const e of entries) {
    counts[e.result] += 1;
  }
  return counts;
}

/** Builds the per-requirement result from a finished run and the spec text it was judged against. */
export function buildRequirementsReport(
  report: ReportView,
  specText: string,
  clauses: readonly ClauseEntry[] = CLAUSE_MATRIX,
  /**
   * The assessment's per-record results, when the run made them. The report carries them as they stand, so the file reads
   * the same as `assessment.json`; without them a family case has no finding here.
   */
  assessedRecords: readonly RecordResult[] = []
): RequirementsReport {
  const records = new Map(recordFindings(assessedRecords).map((assessed) => [assessed.record.id, assessed] as const));
  const specSha256 = createHash("sha256").update(specText).digest("hex");
  if (report.spec.sha256 !== specSha256) {
    throw new Error("The requirements report requires the same Core snapshot as the run.");
  }
  const locate = makeSpecLocator(specText);
  const cases = [...report.requirements.flatMap((requirement) => requirement.cases), ...report.clauseCases];
  const results = new Map<string, CaseFinding>();
  for (const found of cases) {
    // A failure stands whichever copy of the case comes last.
    if (results.get(found.caseId)?.outcome !== "fail") {
      results.set(found.caseId, found);
    }
  }
  const scopedRoles = new Set(report.target.roles);
  const reviews = new Map<string, string>();
  for (const { clauseId, role, outcome } of report.reviewEvidence) {
    const key = `${clauseId}/${role}`;
    if (clauseId !== undefined && reviews.get(key) !== "fail") {
      reviews.set(key, outcome);
    }
  }
  const must = clauses
    .filter((c) => c.level === "must")
    .map((c) => entryFor(c, locate, results, scopedRoles, reviews, records));
  const should = clauses
    .filter((c) => c.level === "should")
    .map((c) => entryFor(c, locate, results, scopedRoles, reviews, records));
  const evidenceProcedureIds = new Set(
    must.flatMap(({ applicableByRole, externalActorEvidence }) => [
      ...applicableByRole.map(({ evidenceProcedureId }) => evidenceProcedureId),
      externalActorEvidence?.evidenceProcedureId,
    ])
  );
  return {
    header: {
      ...("disclosure" in report ? { disclosure: report.disclosure } : {}),
      reportVersion: REQUIREMENTS_REPORT_VERSION,
      specFile: SPEC_SOURCE.path,
      specSha256,
      specVersion: report.specVersion,
      suiteVersion: report.suite.version,
      suiteSha256: report.suite.sha256,
      targetId: report.target.id,
      targetVersion: report.target.version,
      targetBaseUrl: report.target.baseUrl,
      ...(report.target.reviewIdentity && { targetReviewIdentity: report.target.reviewIdentity }),
      targetRoles: report.target.roles,
      runAt: report.run.startedAt,
    },
    reviewEvidence: report.reviewEvidence,
    evidenceDecisions: EVIDENCE_DECISIONS,
    evidenceProcedures: EVIDENCE_PROCEDURES.filter(({ id }) => evidenceProcedureIds.has(id)),
    ...(assessedRecords.length > 0 && { records: assessedRecords.map(summarizeRecord) }),
    summary: { must: countResults(must), should: countResults(should) },
    must,
    should,
  };
}

/** Reads spec-core.md from the repository this package lives in. */
export function readSpecText(): string {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
  const text = readFileSync(join(repoRoot, SPEC_SOURCE.path), "utf8");
  if (createHash("sha256").update(text).digest("hex") !== SPEC_SOURCE.sha256) {
    throw new Error("Core fixture differs from the locked specification digest.");
  }
  return text;
}
