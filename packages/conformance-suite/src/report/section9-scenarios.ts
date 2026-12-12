// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { Role } from "../requirements/catalog.ts";
import type { ProcessingSupportEvidence } from "./profile-scope.ts";
import { caseRole } from "./requirements.ts";
import type { CaseObservation, CaseResult } from "./result.ts";
import type { ReviewEvidence } from "./review-evidence.ts";
import type { RollUp } from "./roll-up.ts";
import { caseViolation, sortedReasons } from "./roll-up.ts";
import type { Reason } from "./verdict.ts";
import { INPUT, reason } from "./verdict.ts";

export type { ProcessingSupportEvidence } from "./profile-scope.ts";

type Kind = "protocol-visible" | "adapter-observed";
type Scope = readonly Role[];
type Procedure = readonly [suffix: string, kind: Kind, steps: string, roles?: Scope, condition?: string];

interface Scenario {
  readonly id: string;
  readonly procedures: readonly Procedure[];
  readonly roles: Scope;
  readonly title: string;
}

const AS = ["authorization-server"] as const;
const CL = ["client"] as const;
const RS = ["resource-server"] as const;
const AS_CL = ["authorization-server", "client"] as const;
const ALL = ["authorization-server", "client", "resource-server"] as const;
const AS_RS = ["authorization-server", "resource-server"] as const;
const PROCESSING = "The deployment supports a registered processing profile.";
const TRAINING = "The deployment supports a registered training profile.";
const P = "protocol-visible";
const A = "adapter-observed";

const defineScenario = (id: string, title: string, roles: Scope, ...procedures: Procedure[]): Scenario => ({
  id,
  title,
  roles,
  procedures,
});

/** Core §9 names these independently of its numbered role requirements. */
export const SECTION_9_SCENARIOS = [
  defineScenario("P1", "Owner withdrawal at the AS", AS),
  defineScenario("P1a", "Package with an ended child", AS),
  defineScenario("P2", "One package child", ALL),
  defineScenario("P3", "Narrowing", AS_CL, [
    "owner-disposition-terms",
    A,
    "Stage a narrower grant but pause before approval. Read the actual owner review. Keep describes surviving use and its retention limit. Delete describes erasure of the old copy and scope. Exercise both branches under the reviewed revision.",
    AS,
  ]),
  defineScenario("P4", "Revocation at the owner's direction", AS_CL),
  defineScenario("P5", "Token revocation without a disposition", AS, [
    "all-family-members",
    P,
    "Create a supported multi-grant refresh family. Revoke the current family credential without a disposition, then query each member. Every member is revoked/permitted. Repeat for a supported superseded family credential.",
    AS,
    "The deployment supports multi-grant refresh families.",
  ]),
  defineScenario("P6", "Expiry", AS_RS, [
    "processing-expiry",
    P,
    "For each registered supported processing profile, issue authority with a grant expiry and show usable processing before expiry. At expiry, exercise every supported issuance path and attempt continued use. No authority lasts past the reviewed expiry.",
    AS,
    PROCESSING,
  ]),
  defineScenario("P7", "Security revocation", AS),
  defineScenario("P8", "Refresh replay", AS),
  defineScenario("P9", "AS decommission", AS),
  defineScenario("C1", "Reconciliation interval", CL),
  defineScenario("C1a", "Retry after a failed attempt", AS_CL),
  defineScenario("C2", "Stop-use bound", CL),
  defineScenario(
    "C4",
    "Deletion bound",
    AS_CL,
    [
      "received-report-clock",
      P,
      "Deliver an erasure instruction and redeliver it on a later day. Check that reported_at in the client's received report equals the first authenticated receipt.",
      CL,
      "The client sends a received report.",
    ],
    [
      "owner-deletion-date",
      A,
      "Observe the AS owner display after delivery and before any received report. It shows no receipt-based deletion date. If a received report is sent, check that the displayed deletion date uses the reported first receipt.",
      AS,
    ]
  ),
  defineScenario("C5a", "Clock discontinuity", CL),
  defineScenario("C6", "Retention ceiling", CL),
  defineScenario(
    "C7",
    "Processing cessation",
    AS_CL,
    [
      "each-supported-profile",
      P,
      "Read each registered profile identifier, version and cessation bound. Use one acquisition covered by an ordinary grant and by a same-client processing grant. Issue authority before effective erasure and exercise new issuance and old authority after it. New authority excludes covered data and old authority stops within the profile bound.",
      AS_CL,
      PROCESSING,
    ],
    [
      "owner-stop-time",
      A,
      "For each supported permission, observe the AS owner display for an erasure instruction covering data also covered by a same-client processing grant. Check that it shows the time by which processing of that data stops under the registered defining profile and version.",
      AS,
      PROCESSING,
    ]
  ),
  defineScenario("C8", "Downstream holders and backups", CL, [
    "additional-stores-keys-paths",
    A,
    "Inventory every processor, backup storage namespace, key wrapping path and restore path the deployment claims. Observe relay message and recipient receipt for each affected processor. Restore through each path while exercising reads at the replay barrier, then prove physical deletion or irrecoverability through that path at the absolute deadline. Treat missing probes as unverified.",
    CL,
    "Additional processor, storage, key or recovery paths exist beyond those already observed.",
  ]),
  defineScenario("C9", "Legal retention", AS_CL),
  defineScenario("D1", "Restore safety", AS),
  defineScenario("D1a", "Restore across issuance paths", AS_RS),
  defineScenario("D2", "Lifecycle authentication", AS),
  defineScenario("D3", "Recovery after lifecycle compromise", AS),
  defineScenario(
    "D4",
    "History loss",
    AS_RS,
    [
      "loss-across-other-enforcement-paths",
      A,
      "Under detected history loss, exercise every enabled enforcement path besides the lifecycle query, refresh and introspection probes. Include authorization codes, device codes, pending delivery, direct fan-out and any registered processing profile. Check ordered recovery before any pending owner action can appear complete.",
      AS_RS,
      "The role has another enabled enforcement path.",
    ],
    [
      "outside-evidence-and-suffix",
      A,
      "Preserve independent evidence and epoch for acknowledged erasure E, lose just the suffix containing E, and try each enforcement point. Each fails closed. Separately fault advancement of the outside evidence and ensure E is never acknowledged.",
      AS_RS,
      "The deployment keeps event-specific evidence outside the history store.",
    ],
    [
      "single-store-snapshot",
      A,
      "On a one-store mechanism, capture a snapshot before E, acknowledge E, and restore through the declared detected path. The risk is disclosed and no current credentials or positive assessments are minted.",
      AS_RS,
      "The deployment uses a single-store mechanism.",
    ],
    [
      "undeclared-rollback",
      A,
      "Roll back through a path the deployment explicitly says it does not detect. Inspect the durability statement for this failure domain and what it can revive. An undetected rollback alone does not fail the case.",
      AS_RS,
      "The deployment has a rollback path outside its declared detection scope.",
    ]
  ),
  defineScenario("D5", "Reports after revocation", AS),
  defineScenario("O1", "Ordinary record disclosure", CL),
  defineScenario("O2", "Derived output disclosure", CL),
  defineScenario("O3", "Read state is not disclosure authority", CL),
  defineScenario("O4", "Owner instruction is not disclosure authority", CL),
  defineScenario("O5", "Processor role versus independent recipient", CL, [
    "processor-flow-down",
    A,
    "Inspect executed purpose, retention, held-data and training terms before sending the processor-only fixture. Give the same party independent reuse in a second run. Observe actual egress in both cases and processor receipt of absolute erasure deadlines in the first.",
  ]),
  defineScenario("O6", "Owner-held RS and fresh grant", RS),
  defineScenario("O7", "Unsupported release permission", AS),
  defineScenario("O8", "Return to the owner", CL, [
    "processing-use-eligibility",
    A,
    "For each registered supported processing profile, attempt an owner return of data held only under processing authority and no ordinary use eligibility. Observe denial at the outbound and owner sinks.",
    CL,
    PROCESSING,
  ]),
  defineScenario("O9", "Non-identifiability exception", CL),
  defineScenario("O9a", "Learned-parameter exception", CL, [
    "supported-profile",
    A,
    "Acquire inputs under a registered supported training profile and observe valid authority and learned-parameter lineage. Exercise the learned-parameter erasure exception, then attempt independent release. Use an outbound probe and recipient sink to ensure this exception alone never releases the result.",
    CL,
    TRAINING,
  ]),
  defineScenario("O10", "Required-by-law disclosure", CL),
] as const;

/** Only these static facets accept human findings. Case and scenario IDs are separate scopes. */
const proceduresById = new Map(
  SECTION_9_SCENARIOS.flatMap((scenario) =>
    scenario.procedures.map(
      ([suffix, , steps, roles = scenario.roles, condition]) =>
        [`${scenario.id}.${suffix}` as string, { steps, roles, condition }] as const
    )
  )
);

export function section9ProcedureById(id: string) {
  return proceduresById.get(id);
}

/** One assertion's verdict: a case outcome, or Uncovered where no executable case or review procedure decides the role. */
type ScenarioVerdict = RollUp;
export type AssertionOutcome = "tested" | "reviewed" | "not-applicable" | "pending" | "failed";

interface AssertionEvidence {
  readonly applicableWhen?: string;
  readonly detail?: string;
  readonly evidenceByRole: readonly { readonly role: Role; readonly outcome: AssertionOutcome }[];
  readonly id: string;
  readonly kind: Kind;
  readonly observation?: CaseObservation;
  /** Why the verdict is not a Pass: the typed reasons. Empty for Pass, Not applicable and Uncovered. */
  readonly reasons: readonly Reason[];
  /** The source of an empty processing inventory that makes the condition absent. Kept so a reader can see why. */
  readonly sourcedAbsence?: { readonly source: string } | { readonly sourceSha256: string };
  readonly verdict: ScenarioVerdict;
}

export interface Section9ScenarioEvidence {
  readonly assertions: readonly AssertionEvidence[];
  readonly id: string;
  readonly title: string;
}

export interface PlannedSection9Assertion {
  readonly caseId: string;
  readonly kind: Kind;
}

const SCENARIO_CASE = /\/(?<id>[PCDO]\d+[a-z]?)-/u;

export function section9ScenarioId(caseId: string): string | undefined {
  return SCENARIO_CASE.exec(caseId)?.groups?.id;
}

/** A case is Not applicable only with its Core condition and the evidence that the condition is absent. */
function evidencedAbsence({ applicability }: CaseResult): boolean {
  const { condition, evidence } = applicability ?? {};
  const sourced = evidence?.some(({ observation, source }) => observation?.trim() && source?.trim());
  return Boolean(condition?.condition.trim() && Number.isInteger(condition.coreLine) && sourced);
}

interface ScenarioReading {
  readonly reasons: readonly Reason[];
  readonly verdict: ScenarioVerdict;
}

const undecided = (verdict: "error" | "inconclusive" | "not-run", why: Reason): ScenarioReading => ({
  verdict,
  reasons: [why],
});

/** What the registered case says of its assertion. A pass counts only with the evidence its kind needs. */
function caseReading(result: CaseResult, kind: Kind): ScenarioReading {
  switch (result.outcome) {
    case "fail":
      return { verdict: "fail", reasons: [caseViolation(result.caseId, result.assertion)] };
    case "not-applicable":
      return evidencedAbsence(result)
        ? { verdict: "not-applicable", reasons: [] }
        : undecided(
            "error",
            reason.suiteError(
              `Case ${result.caseId} reported Not applicable without a Core condition and its evidence.`
            )
          );
    case "pass":
      return passReading(result, kind);
    default:
      return {
        verdict: result.outcome,
        reasons: [result.reason ?? reason.suiteError(`Case ${result.caseId} decided nothing and gave no reason.`)],
      };
  }
}

function passReading(result: CaseResult, kind: Kind): ScenarioReading {
  const { observation } = result;
  if (observation?.kind !== kind) {
    return undecided(
      "error",
      reason.suiteError(`Case ${result.caseId} passed without the ${kind} observation this assertion needs.`)
    );
  }
  // A protocol-visible pass is witnessed by a captured exchange; the observation label alone is not one.
  if (observation.kind === "protocol-visible" && !result.evidence?.length) {
    return undecided(
      "error",
      reason.suiteError(`Case ${result.caseId} passed without recording the exchange that witnesses it.`)
    );
  }
  if (
    observation.kind === "adapter-observed" &&
    !(
      observation.deployment?.adapterId.trim() &&
      observation.deployment.operationSurfaces.length &&
      observation.deployment.storageSurfaces.length &&
      observation.deployment.failureDomains.length &&
      !observation.deployment.unverified?.length
    )
  ) {
    return undecided(
      "not-run",
      reason.fixture(
        "deployment-observation",
        `A complete deployment description from the adapter (operations, storage, failure domains, nothing unverified) for ${result.caseId}.`
      )
    );
  }
  return { verdict: "pass", reasons: [] };
}

/** An inventory of zero processing profiles also rules out training profiles.
 * A nonempty inventory alone does not identify which profiles permit training, so a training
 * condition stays "unclassified": a review label cannot waive it. With no sourced inventory the
 * condition is "undeclared": a review label alone cannot waive it either. */
function processingApplicability(condition: string | undefined, processing?: ProcessingSupportEvidence) {
  if (condition !== PROCESSING && condition !== TRAINING) {
    return;
  }
  if (!processing?.source.trim()) {
    return "undeclared";
  }
  if (processing.profiles.length === 0) {
    return "absent";
  }
  return condition === PROCESSING ? "present" : "unclassified";
}

/**
 * What the run observed in the authorization server's `pdpp_processing_permissions_supported`; an absent member is
 * observed as [] ("Absent or empty means the AS supports none", Core Discovery).
 * The adapter's inventory names profiles and the metadata names permissions. The suite holds no registry that maps a
 * profile to the permissions it defines, and the inventory carries profile ids only as hashes (profile-scope.ts), so the
 * two are compared as sets that must both be empty or both be non-empty. An inventory that claims none while the server
 * advertises one, or the reverse, is a declaration contradicting the observed outcome and fails. Two non-empty sets
 * never carry Not applicable: only an empty inventory can (procedureOutcome), and only beside an observed empty
 * advertisement (roleOutcomes).
 */
export type ProcessingAdvertisement =
  | { readonly observed: true; readonly permissions: readonly string[] }
  | { readonly observed: false; readonly reason: string };

function advertisementConflict(
  processing: ProcessingSupportEvidence,
  advertisement: ProcessingAdvertisement
): string | null {
  if (!advertisement.observed) {
    return null;
  }
  const declared = processing.profiles.length;
  const advertised = advertisement.permissions;
  const listed = advertised.length ? `[${advertised.join(", ")}]` : "[]";
  if (declared === 0 && advertised.length > 0) {
    return `The adapter's processing inventory lists no processing profile (source: ${processing.source}), but the authorization server advertises pdpp_processing_permissions_supported ${listed}.`;
  }
  if (declared > 0 && advertised.length === 0) {
    return `The adapter's processing inventory lists ${declared} processing profile(s) (source: ${processing.source}), but the authorization server advertises no processing permission: pdpp_processing_permissions_supported ${listed}.`;
  }
  return null;
}

function absenceDetail(processing: ProcessingSupportEvidence | undefined, advertisement: ProcessingAdvertisement | undefined) {
  let unread = "";
  if (!advertisement) {
    unread = " The authorization server's processing advertisement was not supplied to this report.";
  } else if (!advertisement.observed) {
    unread = ` The authorization server's processing advertisement was not observed (${advertisement.reason}).`;
  }
  return `The adapter declares an empty profile inventory (${processing?.source}).${unread}`;
}

/**
 * Role outcomes for a procedure. An empty inventory carries Not applicable only beside an observed advertisement (which
 * then matched it as empty): an unread or unsupplied advertisement leaves the inventory a declaration alone, so pending.
 */
function roleOutcomes(
  roles: readonly Role[],
  review: (role: Role) => ReviewEvidence["outcome"] | undefined,
  applicability: ReturnType<typeof processingApplicability>,
  advertisement: ProcessingAdvertisement | undefined
) {
  const unread = applicability === "absent" && !advertisement?.observed;
  return roles.map((role) => {
    const outcome = procedureOutcome(review(role), applicability);
    return { role, outcome: unread && outcome === "not-applicable" ? ("pending" as const) : outcome };
  });
}

function procedureOutcome(
  review: ReviewEvidence["outcome"] | undefined,
  applicability: ReturnType<typeof processingApplicability>
): AssertionOutcome {
  if (review === "fail") {
    return "failed";
  }
  if (review === "pending") {
    return "pending";
  }
  if (applicability === "absent") {
    return review === "not-applicable" ? "not-applicable" : "pending";
  }
  if (review === "not-applicable") {
    return applicability === undefined ? "not-applicable" : "pending";
  }
  return review === "pass" ? "reviewed" : "pending";
}

/** An observed failure in any role dominates; only all-N/A is N/A. A review never produces Pass: it needs the maker's review. */
function procedureReading(
  procedureId: string,
  evidenceByRole: readonly { readonly outcome: AssertionOutcome }[]
): ScenarioReading {
  if (evidenceByRole.some(({ outcome }) => outcome === "failed")) {
    return { verdict: "fail", reasons: [reason.violation(`A scoped review found procedure ${procedureId} unmet.`)] };
  }
  return evidenceByRole.every(({ outcome }) => outcome === "not-applicable")
    ? { verdict: "not-applicable", reasons: [] }
    : undecided(
        "not-run",
        reason.input(
          INPUT.review(procedureId),
          `A review of procedure ${procedureId}: this procedure is judged by a human review and no passing review is recorded.`
        )
      );
}

/** The registered case keeps its own role even when its scenario spans several roles. */
function caseAssertion(caseId: string, kind: Kind, role: Role, result?: CaseResult): AssertionEvidence {
  const { verdict, reasons } = result
    ? caseReading(result, kind)
    : undecided("inconclusive", reason.rerun(`Case ${caseId} was not selected for this run: run it again.`));
  const outcome = (): AssertionOutcome => {
    switch (verdict) {
      case "fail":
        return "failed";
      case "pass":
        return "tested";
      case "not-applicable":
        return "not-applicable";
      default:
        return "pending";
    }
  };
  const detail = result ? result.detail : "This registered case was not selected for the run.";
  return {
    id: caseId,
    kind,
    verdict,
    reasons: sortedReasons(reasons),
    evidenceByRole: [{ role, outcome: outcome() }],
    ...(detail && { detail }),
    ...(result?.observation && { observation: result.observation }),
  };
}

function procedureAssertions(
  scenario: Scenario,
  roles: ReadonlySet<Role>,
  reviews: ReadonlyMap<string, ReviewEvidence["outcome"]>,
  processing: ProcessingSupportEvidence | undefined,
  // Required, so every builder of procedure evidence states what it observed; undefined reads as unsupplied.
  advertisement: ProcessingAdvertisement | undefined
): AssertionEvidence[] {
  const assertions: AssertionEvidence[] = [];
  for (const [suffix, kind, steps, scope = scenario.roles, condition] of scenario.procedures) {
    const applicableRoles = scope.filter((role) => roles.has(role));
    if (applicableRoles.length === 0) {
      continue;
    }
    const procedureId = `${scenario.id}.${suffix}`;
    const applicability = processingApplicability(condition, processing);
    const conflict =
      applicability && applicability !== "undeclared" && processing && advertisement
        ? advertisementConflict(processing, advertisement)
        : null;
    if (conflict) {
      assertions.push({
        id: procedureId,
        kind,
        verdict: "fail",
        reasons: [reason.violation(conflict)],
        evidenceByRole: applicableRoles.map((role) => ({ role, outcome: "failed" as const })),
        ...(condition ? { applicableWhen: condition } : {}),
        detail: `${conflict} ${steps}`,
      });
      continue;
    }
    // Without observed metadata an empty inventory is a declaration alone: it cannot carry Not applicable.
    const evidenceByRole = roleOutcomes(
      applicableRoles,
      (role) => reviews.get(`${procedureId}/${role}`),
      applicability,
      advertisement
    );
    const { verdict, reasons } = procedureReading(procedureId, evidenceByRole);
    assertions.push({
      id: procedureId,
      kind,
      verdict,
      reasons,
      evidenceByRole,
      ...(condition ? { applicableWhen: condition } : {}),
      ...(applicability === "absent" && processing ? { sourcedAbsence: { source: processing.source } } : {}),
      detail: applicability === "absent" ? `${absenceDetail(processing, advertisement)} ${steps}` : steps,
    });
  }
  return assertions;
}

export function buildSection9ScenarioEvidence(
  results: readonly CaseResult[],
  roles: ReadonlySet<Role>,
  processing?: ProcessingSupportEvidence,
  planned: readonly PlannedSection9Assertion[] = [],
  reviews: readonly ReviewEvidence[] = [],
  advertisement?: ProcessingAdvertisement
): readonly Section9ScenarioEvidence[] {
  const applies = (scope: Scope) => scope.some((role) => roles.has(role));
  const cases = new Map(results.map((row) => [row.caseId, row]));
  const caseKinds = new Map(results.map((row) => [row.caseId, row.observation?.kind ?? P]));
  for (const { caseId, kind } of planned) {
    caseKinds.set(caseId, kind);
  }
  const procedureReviews = new Map(
    reviews
      .filter((review) => review.procedureId !== undefined)
      .map((review) => [`${review.procedureId}/${review.role}`, review.outcome])
  );
  return SECTION_9_SCENARIOS.filter((entry) => applies(entry.roles)).map((scenario) => {
    const { id, title } = scenario;
    const assertions: AssertionEvidence[] = [];
    for (const [caseId, kind] of caseKinds) {
      if (section9ScenarioId(caseId) !== id) {
        continue;
      }
      const role = caseRole(caseId);
      if (role && roles.has(role)) {
        assertions.push(caseAssertion(caseId, kind, role, cases.get(caseId)));
      }
    }
    assertions.push(...procedureAssertions(scenario, roles, procedureReviews, processing, advertisement));
    const missingRoles = scenario.roles.filter(
      (role) => roles.has(role) && !assertions.some((row) => row.evidenceByRole.some((entry) => entry.role === role))
    );
    if (missingRoles.length) {
      assertions.push({
        id,
        kind: P,
        verdict: "uncovered",
        reasons: [],
        detail: "No executable result for this scenario and role.",
        evidenceByRole: missingRoles.map((role) => ({ role, outcome: "pending" })),
      });
    }
    return { id, title, assertions };
  });
}
