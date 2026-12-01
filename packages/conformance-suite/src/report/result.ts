// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The result model and the machine-readable report.
//
// The central design constraint: a partial pass must never read as "conformant".
// Three separate mechanisms enforce that, because any one alone can be defeated
// by a reader skimming a summary line.
//
//  1. Five outcomes, not two. `pass`/`fail` are the only judgments; `skip`,
//     `unsupported` and `not-tested` record an ABSENCE of evidence. They are
//     never folded into a numerator.
//  2. The denominator is the requirement catalogue, not the executed tests. A
//     requirement with no case at all appears as `not-tested`. Coverage is
//     stated as tested/applicable, so a suite that exercises six of sixteen RS
//     requirements reports 37.5% coverage rather than "all tests passed".
//  3. No `certified` field exists, at any level. The report states what was
//     observed. Conferring status is the technical committee's act under
//     GOVERNANCE.md Section 5, and no output of this suite substitutes for it.

import { profileClaimReceipt } from "./profile-scope.ts";
import { SUITE_SHA256 } from "../suite-identity.ts";
import {
	REQUIREMENTS,
	isCoreRole,
	type Requirement,
	type Role,
	SPEC_SOURCE,
	requirementById,
} from "../requirements/catalog.ts";
import { evidenceGapNote, evidenceProcedureFor } from "../requirements/evidence-plans.ts";
import {
	CLAUSE_MATRIX,
	clauseById,
	clausesForRequirement,
	DEFAULT_SPEC_VERSION,
	type SpecVersion,
} from "../requirements/matrix.ts";
import { assessGovernanceReview, type GovernanceReview } from "./governance-review.ts";
import { assessClause, type ClauseResult } from "./requirements.ts";
import { type ReviewEvidence, type ReviewEvidenceInput, validateReviewEvidence } from "./review-evidence.ts";
import {
  buildSection9ScenarioEvidence,
  section9ScenarioId,
  type PlannedSection9Assertion,
  type ProcessingSupportEvidence,
  type Section9ScenarioEvidence,
} from "./section9-scenarios.ts";

/**
 * The outcome of a single conformance case.
 *
 * - `pass`: the target demonstrated the required behaviour.
 * - `fail`: the case observed a violation. The report records its normative level and detail.
 * - `advisory`: the target met every MUST the case checks, but did not follow a
 *   SHOULD-level recommendation the case also observed. NOT a conformance
 *   failure and never counted as one. It exists because collapsing a SHOULD into
 *   `fail` overstates the finding — a reader acting on it would report a
 *   conforming implementation as non-conformant — while collapsing it into
 *   `pass` discards a real observation. RFC 2119 separates the two levels, and
 *   so does this report.
 * - `unsupported`: the target declares the underlying optional capability
 *   absent, so the requirement does not apply. Not a defect, not a pass.
 * - `skip`: the case could not run for an environmental reason (a precondition
 *   could not be arranged). Evidence of nothing; distinct from `unsupported`
 *   because it signals an incomplete run rather than a target choice.
 * - `not-tested`: no case exists in this suite version for the requirement.
 *   Generated from the catalogue, never written by a test.
 */
export type Outcome =
	| "pass"
	| "fail"
	| "advisory"
	| "unsupported"
	| "skip"
	| "not-tested";

/**
 * A captured HTTP exchange backing a result where the case observed a wire response.
 */
export type Evidence = {
	readonly request: {
		readonly method: string;
		readonly url: string;
		/** Authorization values are redacted before capture. */
		readonly headers: Readonly<Record<string, string>>;
	};
	readonly response: {
		readonly status: number;
		readonly headers: Readonly<Record<string, string>>;
		/** Truncated to keep reports reviewable; see EVIDENCE_BODY_LIMIT. */
		readonly body: string;
	};
};

/** Declared probe coverage. Reports carry labels only, never target captures. */
export type DeploymentObservation = {
  readonly adapterId: string;
  readonly operationSurfaces: readonly string[];
  readonly storageSurfaces: readonly string[];
  readonly failureDomains: readonly string[];
  readonly unverified?: readonly string[];
};

export type CaseObservation = {
  readonly kind: "protocol-visible" | "adapter-observed";
  readonly deployment?: DeploymentObservation;
};

export type CaseScope =
  | { readonly requirementId: string; readonly clauseId?: never }
  | { readonly requirementId?: never; readonly clauseId: string };

export type CaseResult = CaseScope & {
	/** Stable case identifier, e.g. "RS-2/stream-not-in-grant". */
	readonly caseId: string;
	readonly outcome: Outcome;
	/** What the case asserted, in one line. */
	readonly assertion: string;
	/** Why the outcome is what it is. Required for fail/skip/unsupported. */
	readonly detail?: string;
	readonly evidence?: readonly Evidence[];
	/** The shareable projection retains HTTP statuses without retaining any HTTP text. */
	readonly httpStatuses?: readonly number[];
	readonly durationMs?: number;
	readonly observation?: CaseObservation;
};

/**
 * A MUST-level clause under a requirement that no case exercises.
 *
 * Carried in the report so a reader of a PASSING requirement sees what that pass
 * does NOT establish. A requirement rolls up to `pass` on the strength of its
 * cases; if those cases reach three of the seven clauses the item summarizes,
 * the other four are absence of evidence hiding inside a green result. Listing
 * them is the clause-level analogue of reporting `not-tested` requirements.
 */
export type UncoveredClause = {
	readonly clauseId: string;
	/** The missing hook, fixture, or capability. Never empty for a MUST. */
	readonly gapNote: string;
};

/** Per-requirement roll-up: the worst outcome across its cases. */
export type RequirementResult = {
	readonly requirement: Requirement;
	readonly outcome: Outcome;
	readonly reason?: string;
	readonly cases: readonly CaseResult[];
	/**
	 * Every clause in sections 4-8/10 this requirement summarizes, in matrix
	 * order. Added, never replacing anything: the JSON report's existing fields
	 * keep their shape and meaning.
	 */
	readonly clauseIds: readonly string[];
	/** The subset of `clauseIds` that are MUST-level with no case. */
	readonly uncoveredMustClauses: readonly UncoveredClause[];
};

export type RoleCoverage = {
	readonly role: Role;
	/** Requirements defined for the role in the catalogue. */
	readonly total: number;
	/** Requirements that apply to this target (total minus `unsupported`). */
	readonly applicable: number;
	/** Applicable requirements rolled up to pass, advisory, or fail. */
	readonly tested: number;
	readonly passed: number;
	readonly failed: number;
	readonly skipped: number;
	readonly unsupported: number;
	readonly notTested: number;
	/** Requirements whose MUSTs passed but that carry a SHOULD-level observation. */
	readonly advisory: number;
};

/**
 * Clause counts at the revision the run reported against.
 *
 * Separate from `RoleCoverage` because the two answer different questions and
 * conflating them is the overclaim this suite exists to prevent. Role coverage
 * counts Section 9 ITEMS, which are one-line precis; this counts the normative
 * CLAUSES behind them. A run can test every applicable item and still have
 * reached a minority of the clauses those items summarize, and only this number
 * says so.
 *
 * It is stated with the report because a coverage count is meaningful only when its
 * spec revision is named.
 */
export type ClauseCoverage = {
	readonly specVersion: SpecVersion;
	/** Clauses in force at this revision, after supersession. */
	readonly total: number;
	readonly mustTotal: number;
	/**
	 * MUST-level clauses with at least one registered case. A "has a case"
	 * count: it says the suite reaches the clause, NOT that the clause passed
	 * (a partial or skipped clause counts here).
	 */
	readonly mustWithCase: number;
	/** MUST-level clauses with no case at all. */
	readonly mustWithoutCase: number;
	/** MUST-level clauses whose roll-up is `pass` across all in-scope roles they bind. */
	readonly mustClausesPassed: number;
};

export type ConformanceReport = {
	readonly reportVersion: "2";
	readonly processingProfileClaim: ReturnType<typeof profileClaimReceipt>;
  readonly suite: { readonly name: string; readonly version: string; readonly sha256: string };
	readonly spec: typeof SPEC_SOURCE;
	/**
	 * The spec revision this report’s clause inventory was selected at.
	 */
	readonly specVersion: SpecVersion;
	/** Clause-level counts at `specVersion`. */
	readonly clauseCoverage: ClauseCoverage;
	/**
	 * MUST-level clauses with no case that ALSO roll up to no Section 9 item, so
	 * no `RequirementResult` lists them.
	 *
	 * Without this field those clauses count in `clauseCoverage.mustUncovered`
	 * and then appear nowhere: the reader sees the denominator grow and cannot
	 * find out which obligations moved it, and the `gapNote` naming the missing
	 * hook is unreachable. The report lists them so the clause denominator always has an auditable source.
	 */
	readonly unmappedMustClauses: readonly UncoveredClause[];
	readonly target: {
		readonly id: string;
		readonly version: string;
		readonly baseUrl: string;
		readonly roles: readonly Role[];
	};
	readonly run: {
		readonly startedAt: string;
		readonly finishedAt: string;
		/** Whether SOURCE_DATE_EPOCH fixed the run timestamps. */
		readonly timestampsFixed: boolean;
	};
	readonly coverage: readonly RoleCoverage[];
	readonly requirements: readonly RequirementResult[];
	/** Cases for clauses with no Section 9 item. */
	readonly clauseCases: readonly CaseResult[];
  readonly section9Scenarios: readonly Section9ScenarioEvidence[];
	/** Human-review evidence, kept separate from executable case results. */
	readonly reviewEvidence: readonly ReviewEvidence[];
  /** Combined clause evidence by claimed role. Human findings never change executable coverage. */
  readonly evidenceReadiness: readonly RoleEvidenceReadiness[];
  readonly governanceReview: GovernanceReview;
	/**
	 * The one-line honest summary. Deliberately NOT a boolean: a caller asking
	 * "did it pass" must confront coverage, because a run with zero failures and
	 * 30% coverage is not the same claim as a complete run.
	 */
	readonly summary: {
		readonly failedRequirements: readonly string[];
		readonly failedShouldRequirements: readonly string[];
		/** Requirements conformant on every MUST but carrying a SHOULD observation. */
		readonly advisoryRequirements: readonly string[];
		readonly notTestedRequirements: readonly string[];
    /** True only when every applicable Section 9 MUST and MUST clause passed executable cases. */
    readonly allApplicableMustsTestedAndPassed: boolean;
    /** MUST clauses with observed failures, including those absent from Section 9. */
    readonly failedMustClauses: readonly string[];
    /** Known gaps in executable proof. Review evidence is reported separately. */
    readonly incompleteMustClauses: readonly { readonly clauseId: string; readonly result: ClauseResult }[];
    /** Applicable MUST clauses no black-box run can execute (review-only). */
    readonly untestableMustClauses: readonly string[];

	};
};

export interface RoleEvidenceReadiness {
  readonly role: Role;
  readonly tested: number;
  readonly reviewed: number;
  readonly notApplicable: number;
  readonly pending: number;
  readonly failed: number;
}

export const EVIDENCE_BODY_LIMIT = 4096;

/**
 * Roll a requirement's cases up to one outcome, worst-first.
 *
 * Order matters and encodes the honesty rule: a single `fail` dominates any
 * number of passes, and an untested-but-applicable requirement outranks a pass
 * so that a half-exercised requirement cannot read as satisfied.
 */
const OUTCOME_SEVERITY: Record<Outcome, number> = {
	fail: 6,
	"not-tested": 5,
	skip: 4,
	// Above `pass` so a requirement with one advisory case does not read as a clean
	// pass, but below `skip` because the MUSTs were actually exercised and met.
	advisory: 3,
	pass: 2,
	unsupported: 1,
};

export function rollUpOutcome(cases: readonly CaseResult[]): Outcome {
	if (cases.length === 0) {
		return "not-tested";
	}
	let worst: Outcome = "unsupported";
	for (const c of cases) {
		if (OUTCOME_SEVERITY[c.outcome] > OUTCOME_SEVERITY[worst]) {
			worst = c.outcome;
		}
	}
	return worst;
}

function coverageForRole(
	role: Role,
	results: readonly RequirementResult[],
): RoleCoverage {
	const forRole = results.filter((r) => r.requirement.role === role);
	const count = (o: Outcome) => forRole.filter((r) => r.outcome === o).length;
	const unsupported = count("unsupported");
	const notTested = count("not-tested");
	const skipped = count("skip");
	const applicable = forRole.length - unsupported;
	return {
		role,
		total: forRole.length,
		applicable,
		tested: applicable - notTested - skipped,
		// An advisory requirement met its MUSTs, so it counts as passed for
		// conformance purposes and is additionally surfaced under `advisory`.
		passed: count("pass") + count("advisory"),
		failed: count("fail"),
		advisory: count("advisory"),
		skipped,
		unsupported,
		notTested,
	};
}

/**
 * Build the report from the cases a run produced.
 *
 * Requirements absent from `cases` are materialised as `not-tested` here rather
 * than omitted: that is mechanism (2) above, and it is why the denominator
 * cannot drift when someone deletes a test.
 */
export function buildReport(input: {
	readonly suite: { readonly name: string; readonly version: string };
	readonly target: ConformanceReport["target"];
	readonly run: ConformanceReport["run"];
	readonly cases: readonly CaseResult[];
	readonly reviewEvidence?: ReviewEvidenceInput;
  readonly processingSupport?: ProcessingSupportEvidence;
  readonly plannedSection9Assertions?: readonly PlannedSection9Assertion[];
  /** The complete registered case catalogue, independent of the cases selected for execution. */
  readonly registeredCases?: readonly { readonly caseId: string; readonly observation?: CaseObservation }[];
	/** Defaults to the adopted revision, so an existing caller is unaffected. */
	readonly specVersion?: SpecVersion;
}): ConformanceReport {
	const specVersion = input.specVersion ?? DEFAULT_SPEC_VERSION;
  const scopedRoles = new Set(validateTargetRoles(input.target.roles));
  validateTargetIdentity(input.target);
  const reviewEvidence = input.reviewEvidence
    ? validateReviewEvidence(input.reviewEvidence, input.target, SPEC_SOURCE.sha256)
    : [];
  const byRequirement = new Map<string, CaseResult[]>();
  const casesById = new Map<string, CaseResult>();
  const clauseCases: CaseResult[] = [];
  for (const c of input.cases) {
    const role = assertCaseScope(c);
    if (!scopedRoles.has(role)) {
      continue;
    }
    if (casesById.has(c.caseId)) {
      throw new Error(`Duplicate case ID "${c.caseId}".`);
    }
    if (!Object.hasOwn(OUTCOME_SEVERITY, c.outcome)) {
      throw new Error(`Case "${c.caseId}" has an unrecognized outcome.`);
    }
    casesById.set(c.caseId, c);
    if (c.requirementId === undefined) {
      clauseCases.push(c);
      continue;
    }
    const list = byRequirement.get(c.requirementId) ?? [];
    list.push(c);
    byRequirement.set(c.requirementId, list);
  }

	const requirements: RequirementResult[] = REQUIREMENTS.filter((r) =>
		scopedRoles.has(r.role),
	).map((requirement) => {
		const cases = byRequirement.get(requirement.id) ?? [];
		const clauses = clausesForRequirement(requirement.id);
		return {
			requirement,
      outcome: requirementOutcome(requirement, cases),
      ...(requirement.retired ? { reason: requirement.statement } : {}),
			cases,
			clauseIds: clauses.map((c) => c.clauseId),
			uncoveredMustClauses: clauses
				.filter((c) => c.level === "must" && c.caseIds.length === 0)
				.map((c) => ({ clauseId: c.clauseId, gapNote: evidenceGapNote(c) ?? "" })),
		};
	});

  const plannedAssertions = input.registeredCases?.flatMap(({ caseId, observation }) =>
    section9ScenarioId(caseId) ? [{ caseId, kind: observation?.kind ?? "protocol-visible" as const }] : []
  ) ?? input.plannedSection9Assertions;
  const section9Scenarios = buildSection9ScenarioEvidence(
    [...casesById.values()], scopedRoles, input.processingSupport, plannedAssertions, reviewEvidence
  );
	const coverage = [...scopedRoles].map((role) =>
		coverageForRole(role, requirements),
	);

	const failed = requirements.filter((r) => r.outcome === "fail");
	const notTested = requirements.filter(
		(r) => r.outcome === "not-tested" || r.outcome === "skip",
	);
	const applicableMusts = requirements.filter(
		(r) => r.requirement.level === "must" && r.outcome !== "unsupported",
	);
	// Collected from CASES, not from requirement roll-ups: a requirement with one
	// advisory case and one passing case rolls up to `pass`, and the observation
	// would otherwise vanish from the summary entirely.
	const advisoryCases = [...casesById.values()].filter((c) => c.outcome === "advisory");

	// Counted over the whole revision, not over the roles in scope: the question
	// "how much of the spec does this suite reach" is about the suite, and
	// scoping it to the target's roles would let a single-role run report a
	// flattering clause number that says nothing about the suite's reach.
	const clausesInForce = CLAUSE_MATRIX;
	const mustClauses = clausesInForce.filter((c) => c.level === "must");
	const mustWithCase = mustClauses.filter((c) => c.caseIds.length > 0).length;

  const assessments = mustClauses.map((clause) => ({ clause, ...assessClause(clause, casesById, scopedRoles) }));
  const mustClausesPassed = assessments.filter(({ result }) => result === "pass").length;
  const failedMustClauses = assessments.filter(({ result }) => result === "fail").map(({ clause }) => clause.clauseId);
  const incompleteMustClauses = assessments
    .filter(({ result }) => result === "partial" || result === "skip" || result === "not-tested" || result === "untestable")
    .map(({ clause, result }) => ({ clauseId: clause.clauseId, result }));
  const untestableMustClauses = assessments
    .filter(({ applicableByRole }) => applicableByRole.some(({ result }) => result === "untestable"))
    .map(({ clause }) => clause.clauseId);
  const reviewByScope = new Map(reviewEvidence.filter((packet) => packet.clauseId !== undefined)
    .map((packet) => [`${packet.clauseId}/${packet.role}`, packet.outcome]));
  const evidenceReadiness = [...scopedRoles].map((role) => {
    const counts = { role, tested: 0, reviewed: 0, notApplicable: 0, pending: 0, failed: 0 };
    for (const { clause, applicableByRole } of assessments) {
      const assessed = applicableByRole.find((entry) => entry.role === role);
      if (!assessed) {
        continue;
      }
      const review = reviewByScope.get(`${clause.clauseId}/${role}`);
      const requiresExecution = evidenceProcedureFor(clause)?.method === "executable-coverage";
      if (assessed.result === "fail" || review === "fail") {
        counts.failed += 1;
      } else if (assessed.result === "pass") {
        counts.tested += 1;
      } else if (review === "pass" && !requiresExecution) {
        counts.reviewed += 1;
      } else if (assessed.result === "not-applicable" || (review === "not-applicable" && !requiresExecution)) {
        counts.notApplicable += 1;
      } else {
        counts.pending += 1;
      }
    }
    return counts;
  });

  const governanceReview = assessGovernanceReview(
    evidenceReadiness, requirements, section9Scenarios, input.registeredCases, casesById
  );

	// Uncovered MUSTs that no requirement roll-up will list, because they
	// summarize to no Section 9 item. Reported here so a growing denominator is
	// always traceable to named clauses carrying their own gap notes.
	const unmappedMustClauses = mustClauses
		.filter((c) => c.caseIds.length === 0 && c.requirementIds.length === 0)
		.map((c) => ({ clauseId: c.clauseId, gapNote: evidenceGapNote(c) ?? "" }));

	return {
		reportVersion: "2",
		suite: { ...input.suite, sha256: SUITE_SHA256 },
    processingProfileClaim: profileClaimReceipt(input.processingSupport),
		spec: SPEC_SOURCE,
		specVersion,
		clauseCoverage: {
			specVersion,
			total: clausesInForce.length,
			mustTotal: mustClauses.length,
			mustWithCase,
			mustWithoutCase: mustClauses.length - mustWithCase,
			mustClausesPassed,
		},
		unmappedMustClauses,
		target: { ...input.target, roles: [...scopedRoles] },
		run: input.run,
		coverage,
		requirements,
		clauseCases,
    section9Scenarios,
		reviewEvidence,
    evidenceReadiness,
    governanceReview,
		summary: {
			failedRequirements: failed
				.filter((r) => r.requirement.level === "must")
				.map((r) => r.requirement.id),
			failedShouldRequirements: failed
				.filter((r) => r.requirement.level === "should")
				.map((r) => r.requirement.id),
			advisoryRequirements: [...new Set(advisoryCases.flatMap((c) => c.requirementId ?? []))],
			notTestedRequirements: notTested.map((r) => r.requirement.id),
			allApplicableMustsTestedAndPassed:
				applicableMusts.every((r) => r.outcome === "pass" || r.outcome === "advisory") &&
				incompleteMustClauses.length === 0 &&
        failedMustClauses.length === 0 &&
        section9Scenarios.every((scenario) =>
          scenario.assertions.every(({ verdict }) => verdict === "PASS" || verdict === "NOT APPLICABLE")),
      failedMustClauses,
			incompleteMustClauses,
			untestableMustClauses,
		},
	};
}

/** The CLI exit code for a report: 1 failures, 0 complete pass, 2 no failures but incomplete. */
export function exitCodeFor(report: Pick<ConformanceReport, "summary"> & {
  readonly reviewEvidence: readonly Pick<ReviewEvidence, "outcome">[];
}): 0 | 1 | 2 {
	if (
    report.summary.failedRequirements.length > 0 ||
    report.summary.failedMustClauses.length > 0 ||
    report.reviewEvidence.some((packet) => packet.outcome === "fail")
  ) {
		return 1;
	}
	return report.summary.allApplicableMustsTestedAndPassed ? 0 : 2;
}

/** Validate untyped JSON and JavaScript adapters before selecting or running any cases. */
export function validateTargetRoles(roles: readonly Role[]): readonly Role[] {
  if (!Array.isArray(roles) || roles.length === 0 || roles.some((role) => !isCoreRole(role))) {
    throw new Error("Target roles must contain at least one known PDPP Core role.");
  }
  if (new Set(roles).size !== roles.length) {
    throw new Error("Target roles must not repeat a role.");
  }
  return roles;
}

function validateTargetIdentity(target: ConformanceReport["target"]): void {
  if (!(typeof target.id === "string" && target.id.trim() && typeof target.version === "string" && target.version.trim())) {
    throw new Error("A report requires the target ID and deployed version.");
  }
  const url = URL.parse(target.baseUrl);
  if (!(url && ["http:", "https:"].includes(url.protocol)) || url.username || url.password || url.search || url.hash) {
    throw new Error("Target base URL must be an HTTP URL without credentials, a query, or a fragment.");
  }
}

function requirementOutcome(requirement: Requirement, cases: readonly CaseResult[]): Outcome {
  if (requirement.retired) {
    return "unsupported";
  }
  const outcome = rollUpOutcome(cases);
  // An adapter exemption does not waive an unconditional Section 9 item.
  return outcome === "unsupported" && requirement.applicability === "always" ? "skip" : outcome;
}

/** Look up the requirement a case names, failing loudly on a typo'd ID. */
function assertRequirementExists(requirementId: string): Requirement {
	const requirement = requirementById(requirementId);
	if (!requirement) {
		throw new Error(
			`Case references unknown requirement "${requirementId}". Requirement IDs must exist in the Core Section 9 catalogue.`,
		);
	}
	return requirement;
}

/** Run a case within its numbered item or its standalone clause's wire role. */
export function assertCaseScope(candidate: CaseScope & { readonly caseId: string }): Role {
  const scope = candidate.requirementId ?? candidate.clauseId;
  if (!candidate.caseId.startsWith(`${scope}/`)) {
    throw new Error(`Case "${candidate.caseId}" must be named under "${scope}".`);
  }
  if (candidate.requirementId !== undefined) {
    const requirement = assertRequirementExists(candidate.requirementId);
    if (requirement.retired) {
      throw new Error(`Case "${candidate.caseId}" belongs to a retired Section 9 item.`);
    }
    return requirement.role;
  }
  const clause = clauseById(candidate.clauseId);
  const role = clause?.role[0];
  if (!(isCoreRole(role) && clause?.role.length === 1 &&
    clause.requirementIds.length === 0 && clause.caseIds.includes(candidate.caseId))) {
    throw new Error(`Case "${candidate.caseId}" must be registered under a standalone clause with one wire role.`);
  }
  return role;
}
