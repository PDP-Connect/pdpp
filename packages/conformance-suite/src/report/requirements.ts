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
import { requirementById, SPEC_SOURCE } from "../requirements/catalog.ts";
import { CLAUSE_MATRIX, clauseById, type ClauseEntry, type ClauseRole, type Observable } from "../requirements/matrix.ts";
import { clauseFragments, makeSpecLocator } from "../requirements/spec-scan.ts";
import type { CaseObservation, CaseResult, ConformanceReport, Outcome } from "./result.ts";
import type { ReportView } from "./shareable.ts";

export const REQUIREMENTS_REPORT_VERSION = "2";

/** A clause result reflects the evidence for all of the target's roles that it binds. */
export type ClauseResult =
  | "pass"
  | "advisory"
  | "partial"
  | "fail"
  | "not-applicable"
  | "untestable"
  | "skip"
  | "not-tested";

/** Only cases for an unclaimed role are marked `not-run`. */
export type ClauseCaseOutcome = Outcome | "not-run";

export interface ClauseCaseEntry {
  readonly caseId: string;
  readonly httpStatuses?: readonly number[];
  readonly observation?: CaseObservation;
  readonly outcome: ClauseCaseOutcome;
}

export interface RequirementEntry {
  readonly applicability: string;
  readonly applicableByRole: readonly ClauseRoleRollUp[];
  readonly cases: readonly ClauseCaseEntry[];
  readonly clauseId: string;
  /** What the matrix says this clause's evidence does NOT establish; present even on a pass. */
  readonly gapNote?: string;
  readonly level: "must" | "should";
  /** Why the result is what it is: the gap note, or the detail of the deciding case. Absent for a plain pass. */
  readonly reason?: string;
  readonly result: ClauseResult;
  readonly role: readonly ClauseRole[];
  readonly observable: Observable;
  readonly specAnchor: string;
  /** Section number of spec-core.md ("A" for Appendix A). */
  readonly section: string;
  readonly sectionNineItems: readonly string[];
  /** 1-indexed line of spec-core.md the clause text starts on. */
  readonly specLine: number;
  readonly text: string;
}

export interface RequirementsReport {
  readonly header: {
    readonly disclosure?: "shareable";
    readonly reportVersion: typeof REQUIREMENTS_REPORT_VERSION;
    readonly runAt: string;
    readonly specFile: string;
    readonly specSha256: string;
    readonly specVersion: string;
    readonly suiteVersion: string;
    readonly targetId: string;
    readonly targetVersion: string;
    readonly targetBaseUrl: string;
    readonly targetRoles: ConformanceReport["target"]["roles"];
  };
  /** MUST clauses and SHOULD clauses counted per result value, kept apart. */
  readonly summary: {
    readonly must: Readonly<Record<ClauseResult, number>>;
    readonly should: Readonly<Record<ClauseResult, number>>;
  };
  /** Scoped human findings stay separate from case outcomes. */
  readonly reviewEvidence: ReportView["reviewEvidence"];
  /** One entry per v0.1 MUST clause. */
  readonly must: readonly RequirementEntry[];
  /** One entry per v0.1 SHOULD clause. A SHOULD result never counts toward conformance. */
  readonly should: readonly RequirementEntry[];
}

export const CLAUSE_RESULTS: readonly ClauseResult[] = [
  "pass",
  "advisory",
  "partial",
  "fail",
  "not-applicable",
  "untestable",
  "skip",
  "not-tested",
];

export interface ClauseRollUp {
  readonly reason?: string;
  readonly result: ClauseResult;
}

/** A failure remains visible even if other evidence is absent. */
export function rollUpClauseResult(input: {
  readonly caseOutcomes: readonly ClauseCaseOutcome[];
  readonly conditional?: boolean;
  readonly gapNote?: string;
  readonly level?: ClauseEntry["level"];
  readonly observable: Observable;
  readonly partial?: boolean;
}): ClauseRollUp {
  const { caseOutcomes, conditional, gapNote, level, observable, partial } = input;
  const gap = gapNote?.trim() || undefined;
  const withReason = (result: ClauseResult, reason?: string): ClauseRollUp =>
    reason ? { result, reason } : { result };

  if (caseOutcomes.includes("fail")) {
    return { result: "fail" };
  }
  if (observable === "review-only") {
    return withReason("untestable", gap);
  }
  const scopedCases = caseOutcomes.filter((outcome) => outcome !== "not-run");
  if (scopedCases.length === 0 || scopedCases.includes("not-tested")) {
    return withReason("not-tested", gap);
  }
  if (conditional && !partial && scopedCases.every((outcome) => outcome === "unsupported")) {
    return { result: "not-applicable" };
  }
  if (scopedCases.some((outcome) => outcome !== "pass" && outcome !== "advisory")) {
    return { result: "skip" };
  }
  if (partial) {
    return withReason("partial", gap ?? "The cases exercise only part of this clause.");
  }
  return { result: level === "should" && scopedCases.includes("advisory") ? "advisory" : "pass" };
}

export interface ClauseRoleRollUp extends ClauseRollUp {
  readonly role: ClauseRole;
}

interface ClauseAssessment extends ClauseRollUp {
  readonly applicableByRole: readonly ClauseRoleRollUp[];
  readonly cases: readonly ClauseCaseEntry[];
}

const RESULT_PRECEDENCE: readonly ClauseResult[] = [
  "fail", "skip", "not-tested", "untestable", "partial", "advisory", "pass", "not-applicable",
];

type CaseFinding = Pick<CaseResult, "detail" | "httpStatuses" | "observation" | "outcome">;

function caseRole(caseId: string): ClauseRole | undefined {
  const scope = caseId.split("/")[0] ?? "";
  return requirementById(scope)?.role ?? clauseById(scope)?.role[0];
}

export function assessClause(
  clause: ClauseEntry,
  results: ReadonlyMap<string, CaseFinding>,
  scopedRoles: ReadonlySet<ClauseRole>,
): ClauseAssessment {
  const roles = clause.role.filter((role) => scopedRoles.has(role));
  const cases: ClauseCaseEntry[] = clause.caseIds.map((caseId) => {
    const role = caseRole(caseId);
    const result = results.get(caseId);
    return {
      caseId,
      outcome: role && !scopedRoles.has(role) ? "not-run" : result?.outcome ?? "not-tested",
      ...(result?.httpStatuses ? { httpStatuses: result.httpStatuses } : {}),
      ...(result?.observation ? { observation: result.observation } : {}),
    };
  });
  const applicableByRole = roles.map((role) => {
    const roleCases = cases.filter(({ caseId }) => caseRole(caseId) === role);
    const rollUp = rollUpClauseResult({
      caseOutcomes: roleCases.map(({ outcome }) => outcome),
      conditional: clause.applicability !== "always",
      level: clause.level,
      observable: clause.observable,
      ...(clause.gapNote ? { gapNote: clause.gapNote } : {}),
      ...(clause.partial ? { partial: true } : {}),
    });
    const reason = decidingDetail(rollUp.result, roleCases, results) ?? rollUp.reason;
    return { role, result: rollUp.result, ...(reason ? { reason } : {}) };
  });

  for (const result of RESULT_PRECEDENCE) {
    const match = applicableByRole.find((entry) => entry.result === result);
    if (match) {
      return { result, ...(match.reason ? { reason: match.reason } : {}), applicableByRole, cases };
    }
  }
  return {
    result: "not-applicable",
    reason: "The target claims none of the roles this clause binds.",
    applicableByRole,
    cases,
  };
}

function sectionOf(clause: ClauseEntry): string {
  return clause.clauseId.split(".")[0] ?? "";
}

const DECIDING_OUTCOMES: Partial<Record<ClauseResult, readonly ClauseCaseOutcome[]>> = {
  fail: ["fail"],
  advisory: ["advisory"],
  skip: ["skip", "unsupported"],
  "not-applicable": ["unsupported"],
  "not-tested": ["not-tested"],
};

/** Point to the case that prevented a complete judgment, even if it produced no result. */
function decidingDetail(
  result: ClauseResult,
  cases: readonly ClauseCaseEntry[],
  results: ReadonlyMap<string, CaseFinding>,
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

function entryFor(
  clause: ClauseEntry,
  locate: ReturnType<typeof makeSpecLocator>,
  results: ReadonlyMap<string, CaseFinding>,
  scopedRoles: ReadonlySet<ClauseRole>,
): RequirementEntry {
  const first = clauseFragments(clause.text)[0] ?? clause.text;
  const section = sectionOf(clause);
  const specLine = locate(first, section);
  if (specLine === undefined) {
    throw new Error(`Clause ${clause.clauseId} text is not found in the spec. Check the matrix against the spec.`);
  }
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
    ...assessClause(clause, results, scopedRoles),
    ...(clause.gapNote ? { gapNote: clause.gapNote } : {}),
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
  clauses: readonly ClauseEntry[] = CLAUSE_MATRIX
): RequirementsReport {
  const specSha256 = createHash("sha256").update(specText).digest("hex");
  if (report.spec.sha256 !== specSha256) {
    throw new Error("The requirements report requires the same Core snapshot as the run.");
  }
  const locate = makeSpecLocator(specText);
  const cases = [...report.requirements.flatMap((requirement) => requirement.cases), ...report.clauseCases];
  const results = new Map(cases.map((c) => [c.caseId, c]));
  const scopedRoles = new Set<ClauseRole>(report.target.roles);
  const must = clauses.filter((c) => c.level === "must").map((c) => entryFor(c, locate, results, scopedRoles));
  const should = clauses.filter((c) => c.level === "should").map((c) => entryFor(c, locate, results, scopedRoles));
  return {
    header: {
      ...("disclosure" in report ? { disclosure: report.disclosure } : {}),
      reportVersion: REQUIREMENTS_REPORT_VERSION,
      specFile: SPEC_SOURCE.path,
      specSha256,
      specVersion: report.specVersion,
      suiteVersion: report.suite.version,
      targetId: report.target.id,
      targetVersion: report.target.version,
      targetBaseUrl: report.target.baseUrl,
      targetRoles: report.target.roles,
      runAt: report.run.startedAt,
    },
    reviewEvidence: report.reviewEvidence,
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
