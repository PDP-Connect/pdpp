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
import type { RecordOutcome } from "./interim-legacy.ts";
import { interimLegacyRecord } from "./interim-legacy.ts";
import type { RecordResult } from "./record-result.ts";
import type { CaseObservation, CaseResult, ConformanceReport, Outcome } from "./result.ts";
import type { ReportView } from "./shareable.ts";
import type { SampledPass } from "./tested-example.ts";
import { recordedExample, sampledPass } from "./tested-example.ts";

export const REQUIREMENTS_REPORT_VERSION = "2";

/** A clause result reflects the evidence for all of the target's roles that it binds. */
/**
 * `out-of-scope` marks a clause that binds only roles the target does not claim. It is listed apart and is
 * never Not applicable: Not applicable needs evidence that a claimed role's condition does not hold.
 */
export type ClauseResult = "pass" | "advisory" | "fail" | "not-applicable" | "not-verified" | "out-of-scope";

/** Only cases for an unclaimed role are marked `not-run`. */
export type ClauseCaseOutcome = Outcome | "not-run";

export interface ClauseCaseEntry {
  readonly caseId: string;
  readonly httpStatuses?: readonly number[];
  readonly observation?: CaseObservation;
  readonly outcome: ClauseCaseOutcome;
}

export interface RequirementEntry extends Partial<SampledPass> {
  readonly applicability: string;
  readonly applicableByRole: readonly RequirementRoleEntry[];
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
  /** Why the result is what it is: the gap note, or the detail of the deciding case. Absent for a plain pass. */
  readonly reason?: string;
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
  "advisory",
  "fail",
  "not-applicable",
  "not-verified",
  "out-of-scope",
];

export interface ClauseRollUp extends Partial<SampledPass> {
  readonly reason?: string;
  readonly result: ClauseResult;
}

/**
 * A failure remains visible even if other evidence is absent. Absent evidence is Not verified,
 * never a pass. A clause whose every case is Not applicable (each shown by evidence) is Not
 * applicable. A gap note describes what the evidence does not establish; it never lowers a pass.
 */
export function rollUpClauseResult(input: {
  readonly caseOutcomes: readonly ClauseCaseOutcome[];
  readonly gapNote?: string;
  readonly level?: ClauseEntry["level"];
  readonly observable: Observable;
}): ClauseRollUp {
  const { caseOutcomes, gapNote, level, observable } = input;
  const gap = gapNote?.trim() || undefined;
  const withReason = (result: ClauseResult, reason?: string): ClauseRollUp =>
    reason ? { result, reason } : { result };

  if (caseOutcomes.includes("fail")) {
    return { result: "fail" };
  }
  const scopedCases = caseOutcomes.filter((outcome) => outcome !== "not-run");
  if (observable === "review-only" || scopedCases.length === 0) {
    return withReason("not-verified", gap);
  }
  if (scopedCases.includes("not-verified")) {
    return { result: "not-verified" };
  }
  if (scopedCases.every((outcome) => outcome === "not-applicable")) {
    return { result: "not-applicable" };
  }
  if (scopedCases.includes("advisory")) {
    if (level === "should") {
      return { result: "advisory" };
    }
    if (!scopedCases.includes("pass")) {
      return withReason(
        "not-verified",
        gap ?? "No passing mandatory assertion was observed; only advisory evidence was recorded."
      );
    }
  }
  return { result: "pass" };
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
  readonly cases: readonly ClauseCaseEntry[];
}

const RESULT_PRECEDENCE: readonly ClauseResult[] = ["fail", "not-verified", "advisory", "pass", "not-applicable"];

type CaseFinding = Pick<
  CaseResult,
  "detail" | "evidence" | "httpStatuses" | "observation" | "outcome" | "testedExample"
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
    return { result: "fail", reason: "A scoped review found this clause unmet." };
  }
  const mixed = evidenceProcedureFor(clause)?.method === "mixed-evidence" && clause.observable !== "review-only";
  // A failed review is an observed failure. It stands even when the executable slot is open or inapplicable.
  if (mixed && review === "fail" && rollUp.result !== "fail") {
    return {
      result: "fail",
      reason: "A scoped review found the part of this clause the cases cannot observe unmet.",
    };
  }
  if (rollUp.result !== "pass" && rollUp.result !== "advisory") {
    return rollUp;
  }
  const partial = clause.partial?.[role];
  if (partial?.scope === "sample" && rollUp.result === "pass") {
    return sampled
      ? { ...rollUp, ...sampled }
      : {
          result: "not-verified",
          reason: "Recorded examples from every passing case are required for this sampled duty.",
        };
  }
  const gap = gapNote?.trim() || partial?.reason;
  if (mixed) {
    return review === "pass" || review === "not-applicable"
      ? rollUp
      : {
          result: "not-verified",
          reason: gap ?? "A scoped review of the part the cases cannot observe is missing.",
        };
  }
  return partial ? { result: "not-verified", reason: gap ?? "The cases exercise only part of this clause." } : rollUp;
}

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
    return {
      caseId,
      outcome: role && !scopedRoles.has(role) ? "not-run" : (result?.outcome ?? "not-verified"),
      ...(result?.httpStatuses ? { httpStatuses: result.httpStatuses } : {}),
      ...(result?.observation ? { observation: result.observation } : {}),
    };
  });
  const applicableByRole = roles.map((role) => {
    const roleCases = cases.filter(({ caseId }) => {
      const caseBinding = caseRole(caseId);
      const finding = results.get(caseId);
      const unresolved = !finding || finding.outcome === "not-verified" || finding.outcome === "fail";
      return caseBinding === role || (caseBinding === undefined && unresolved);
    });
    const executable = rollUpClauseResult({
      caseOutcomes: roleCases.map(({ outcome }) => outcome),
      level: clause.level,
      observable: clause.observable,
      ...(gapNote ? { gapNote } : {}),
    });
    let sampled: SampledPass | undefined;
    if (
      clause.partial?.[role]?.scope === "sample" &&
      executable.result === "pass" &&
      !roleCases.some(({ outcome }) => outcome === "advisory")
    ) {
      const passingCases = roleCases.filter(({ outcome }) => outcome === "pass");
      const examples = passingCases.flatMap(({ caseId }) => recordedExample({ ...results.get(caseId), caseId }) ?? []);
      if (examples.length === passingCases.length) {
        sampled = sampledPass(examples);
      }
    }
    const rollUp = closeSlots(executable, clause, role, reviews.get(`${clause.clauseId}/${role}`), gapNote, sampled);
    const reason = decidingDetail(rollUp.result, roleCases, results) ?? rollUp.reason;
    return { ...rollUp, role, ...(reason ? { reason } : {}) };
  });

  for (const result of RESULT_PRECEDENCE) {
    const match = applicableByRole.find((entry) => entry.result === result);
    if (match) {
      const sample =
        result === "pass" ? sampledPass(applicableByRole.flatMap((entry) => entry.testedOn ?? [])) : undefined;
      return { result, ...(match.reason ? { reason: match.reason } : {}), ...sample, applicableByRole, cases };
    }
  }
  // A Core role the target does not claim puts the clause out of scope. A clause that binds only another
  // party (a publisher, a source declaration) stays Not applicable to the target, with that party's evidence.
  return {
    result: clause.role.some(isCoreRole) ? "out-of-scope" : "not-applicable",
    reason: "The target claims none of the roles this clause binds.",
    applicableByRole,
    cases,
  };
}

function sectionOf(clause: ClauseEntry): string {
  return clauseSection(clause.clauseId);
}

const DECIDING_OUTCOMES: Partial<Record<ClauseResult, readonly ClauseCaseOutcome[]>> = {
  fail: ["fail"],
  advisory: ["advisory"],
  "not-verified": ["not-verified"],
  "not-applicable": ["not-applicable"],
};

/** Point to the case that prevented a complete judgment, even if it produced no result. */
function decidingDetail(
  result: ClauseResult,
  cases: readonly ClauseCaseEntry[],
  results: ReadonlyMap<string, CaseFinding>
): string | undefined {
  const wanted = DECIDING_OUTCOMES[result];
  for (const { caseId, outcome } of cases) {
    if (wanted?.includes(outcome)) {
      const detail = results.get(caseId)?.detail;
      return `${caseId}: ${detail ?? outcome}`;
    }
  }
  return undefined;
}

/** What the clause view reads of an assessed record: its cases and its outcome in the record vocabulary of this report. */
interface RecordFinding {
  readonly caseIds: readonly string[];
  readonly outcome: RecordOutcome;
  readonly record: { readonly id: string };
}

/** A record of a role the subject does not claim was never part of this view. */
const recordFindings = (rows: readonly RecordResult[]): readonly RecordFinding[] =>
  rows.flatMap((row) =>
    row.state === "not-applicable" && row.basis.code !== "role:data-holder" && row.basis.code.startsWith("role:")
      ? []
      : [{ record: row.record, caseIds: row.caseIds, outcome: interimLegacyRecord(row).outcome }]
  );

const FINDING_OUTCOMES: ReadonlySet<string> = new Set(["pass", "fail", "not-verified", "not-applicable"]);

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
  if (!(own && FINDING_OUTCOMES.has(own.outcome))) {
    return results;
  }
  const merged = new Map(results);
  for (const caseId of clause.caseIds) {
    if (!merged.has(caseId) && own.caseIds.some((id) => id.startsWith(`${caseId}@`))) {
      merged.set(caseId, { outcome: own.outcome as CaseFinding["outcome"] });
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
  /** The assessment's per-record outcomes, when the run made them. Without them a family case has no finding here. */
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
