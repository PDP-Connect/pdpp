// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite: the set of cases, and the run that turns a target into a report.

import { measureAnsweringBuild } from "./harness/answering-build.ts";
import type { GuidedCapabilityAnswers, GuidedItem } from "./cli/guided-start-catalog.ts";
import { guidedDeselection } from "./cli/guided-start-catalog.ts";
import type { TargetAdapter } from "./harness/adapter.ts";
import type { FamilyAdapters } from "./harness/family.ts";
import type { ConformanceCase, FamilyCase } from "./harness/runner.ts";
import { assertionId, makeContext, notRun, runCases, runFamilyAssertions } from "./harness/runner.ts";
import { withAbsenceProbes } from "./report/absence-probes.ts";
import type { DeclaredFactsInput, VerifiedDeployment } from "./report/declared-deployment.ts";
import { verifyDeclaredDeployment } from "./report/declared-deployment.ts";
import { subjectSha256 } from "./report/attestation.ts";
import { isMultiInstanceCondition, withMultiInstanceDeclaration } from "./report/multi-instance-applicability.ts";
import type { AssessmentPlan, PlannedRecord } from "./report/plan.ts";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults, legacyLinkedRecords } from "./report/plan.ts";
import type {
  AssertionPlanItem,
  AssertionResult,
  AssessmentReport,
  CaseResult,
  ConformanceReport,
} from "./report/result.ts";
import { assertCaseScope, buildReport, validateTargetRoles, withAssessedRecords } from "./report/result.ts";
import type { ReviewEvidenceInput } from "./report/review-evidence.ts";
import { readTargetReviewIdentity } from "./report/review-evidence.ts";
import { shareableAssessmentSubject } from "./report/shareable.ts";
import { byCode } from "./report/subject.ts";
import { INPUT, reason } from "./report/verdict.ts";
import type { DeclaredDeploymentSource } from "./requirements/applicability.ts";
import { DEPLOYMENT_FACTS, monitorDeploymentConnections, validTopologyEvidence } from "./requirements/applicability.ts";
import type { RequirementRecord } from "./requirements/catalog.ts";
import { isCoreRole } from "./requirements/catalog.ts";
import type { TargetDeclarations } from "./requirements/declared-outcomes.ts";
import { DEFAULT_SPEC_VERSION } from "./requirements/matrix.ts";
import { CORE_RECORDS } from "./requirements/records/index.ts";
import { readSuiteRevision } from "./suite-revision.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "./tests/authorization-review-privacy.ts";
import { AUTHORIZATION_SERVER_CASES } from "./tests/authorization-server.ts";
import type { CapabilityObservations } from "./tests/capability-consistency.ts";
import { capabilityConsistencyReport } from "./tests/capability-consistency.ts";
import { CLIENT_CASES } from "./tests/client.ts";
import { CLIENT_CLAIMS_ENFORCEMENT_CASES } from "./tests/client-claims-enforcement.ts";
import { CLIENT_IDENTITY_CASES } from "./tests/client-identity.ts";
import { CONSENT_ARTIFACT_CASES } from "./tests/consent-artifact.ts";
import { CONSENT_IDENTITY_CASES } from "./tests/consent-identity-evidence.ts";
import { CONSENT_LANGUAGE_CASES } from "./tests/consent-language-evidence.ts";
import { CONTINUOUS_TOKEN_RECOMMENDATION_CASES } from "./tests/continuous-token-recommendations.ts";
import { CROSS_STREAM_LOOKUP } from "./tests/cross-stream-lookup.ts";
import { DECLARATION_ADMISSION_CASES } from "./tests/declaration-admission.ts";
import { DECLARATION_TRUST_CASES } from "./tests/declaration-trust.ts";
import { DECLARATION_VALIDITY_CASES } from "./tests/declaration-validity.ts";
import { EVIDENCE_BINDING_CASES } from "./tests/evidence-binding.ts";
import { registeredFamilyCaseList } from "./tests/family-registry.ts";
import { FIELD_REFUSAL_CASES } from "./tests/field-refusal.ts";
import { GRANT_DELIVERY_CASES } from "./tests/grant-delivery.ts";
import { GRANT_INTEGRITY_CASES } from "./tests/grant-integrity.ts";
import { GRANT_LIFECYCLE_CASES } from "./tests/grant-lifecycle.ts";
import { HELD_DATA_CASES } from "./tests/held-data.ts";
import { HELD_DATA_CLOCK_CASES } from "./tests/held-data-clock.ts";
import { HELD_DATA_INSTRUCTION_RECORD_CASES } from "./tests/held-data-instruction-records.ts";
import { HELD_DATA_RECONCILIATION_CASES } from "./tests/held-data-reconciliation.ts";
import { HELD_DATA_RECORD_CASES } from "./tests/held-data-records.ts";
import { INDEPENDENT_RECIPIENT_CASES } from "./tests/independent-recipient.ts";
import { LEGACY_TRAINING_REFUSAL } from "./tests/legacy-training-refusal.ts";
import { LIFECYCLE_CACHE_CASES } from "./tests/lifecycle-cache.ts";
import { LIFECYCLE_DURABILITY_CASES } from "./tests/lifecycle-durability.ts";
import { LIFECYCLE_ELECTION_CASES } from "./tests/lifecycle-election.ts";
import { LIFECYCLE_ERASURE_EVIDENCE_CASES } from "./tests/lifecycle-erasure-evidence.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "./tests/lifecycle-issuance.ts";
import { LIFECYCLE_PROCESSING_AUTHORITY_CASES } from "./tests/lifecycle-processing-authority.ts";
import { LIFECYCLE_ORDERING_CASES } from "./tests/lifecycle-ordering.ts";
import { LIFECYCLE_RECORDED_EVENT_CASES } from "./tests/lifecycle-recorded-events.ts";
import { LIFECYCLE_RECOVERY_EVIDENCE_CASES } from "./tests/lifecycle-recovery.ts";
import { LIFECYCLE_RETENTION_REPORT_CASES } from "./tests/lifecycle-retention-reports.ts";
import { LIFECYCLE_REVOCATION_CASES } from "./tests/lifecycle-revocation.ts";
import { LIFECYCLE_WIRE_OBSERVATION_CASES } from "./tests/lifecycle-wire-observation.ts";
import { MULTI_INSTANCE_CASES } from "./tests/multi-instance.ts";
import { OPERATOR_HTTP_CASES } from "./tests/operator-http.ts";
import { PASSIVE_OPERATOR_EVIDENCE_CASES } from "./tests/passive-operator-evidence.ts";
import { PROCESSING_PROFILE_CASES } from "./tests/processing-profiles.ts";
import { PROCESSING_REFUSAL } from "./tests/processing-refusal.ts";
import { PROVENANCE_POLICY_CASES } from "./tests/provenance-policy.ts";
import { PROVIDER_ACTION_CASES } from "./tests/provider-action.ts";
import { QUERY_SURFACE_CASES, SYNC_VISIBILITY_CASES } from "./tests/query-surface.ts";
import { RECORD_CONTEXT_CASES } from "./tests/record-context.ts";
import { RECORD_CONTINUATION_CASES } from "./tests/record-continuation.ts";
import { RECORD_DISCLOSURE_CASES } from "./tests/record-disclosure.ts";
import { RECORD_OPERATOR_CASES } from "./tests/record-operator.ts";
import { RECORD_SYNC_CASES } from "./tests/record-sync.ts";
import { RECORD_WIRE_CASES } from "./tests/record-wire.ts";
import { REPRESENTATIVE_APPROVAL_CASES } from "./tests/representative-approval.ts";
import { RESOURCE_METADATA_CASES } from "./tests/resource-metadata.ts";
import { RESOURCE_SERVER_CASES } from "./tests/resource-server.ts";
import { RETENTION_FORMAT_CASES } from "./tests/retention-format.ts";
import { SELECTION_REQUEST_SHAPE_CASES } from "./tests/selection-request-shape.ts";
import { SELECTION_RESOLUTION_CASES } from "./tests/selection-resolution.ts";
import { MINIMUM_COLLECTION_INDEPENDENCE_CASES } from "./tests/minimum-collection-independence.ts";
import { SELECTION_VALIDATION_CASES } from "./tests/selection-validation.ts";
import { SEPARATED_INTROSPECTION_CASES } from "./tests/separated-introspection.ts";
import { SIGNED_BLOB_EXPIRY_CASES } from "./tests/signed-blob-expiry.ts";
import { TOKEN_LIFECYCLE_CASES } from "./tests/token-lifecycle.ts";
import { UNRECOGNIZED_SEMANTICS_CASES } from "./tests/unrecognized-semantics.ts";
import { VIEW_URI_RESOURCE_SERVER_CASES } from "./tests/view-uri-opacity.ts";
import { VIEW_CASES } from "./tests/views.ts";

/**
 * Suite version. Distinct from the spec version: the same spec revision can be
 * covered by successive suite versions as coverage grows, and a published result
 * is only comparable to another taken with the same suite version.
 */
export const SUITE = { name: "pdpp-conformance-suite", version: "0.2.0" } as const;

/** Every case the suite knows, in a stable order. */
export const ALL_CASES: readonly ConformanceCase[] = [
  ...RESOURCE_SERVER_CASES,
  ...PROVIDER_ACTION_CASES,
  ...PROCESSING_PROFILE_CASES,
  PROCESSING_REFUSAL,
  LEGACY_TRAINING_REFUSAL,
  CROSS_STREAM_LOOKUP,
  ...RECORD_WIRE_CASES,
  ...RECORD_DISCLOSURE_CASES,
  ...EVIDENCE_BINDING_CASES,
  ...RECORD_OPERATOR_CASES,
  ...UNRECOGNIZED_SEMANTICS_CASES,
  ...PROVENANCE_POLICY_CASES,
  ...RECORD_CONTINUATION_CASES,
  ...RECORD_SYNC_CASES,
  ...RECORD_CONTEXT_CASES,
  ...FIELD_REFUSAL_CASES,
  ...SIGNED_BLOB_EXPIRY_CASES,
  ...RESOURCE_METADATA_CASES,
  ...OPERATOR_HTTP_CASES,
  ...AUTHORIZATION_SERVER_CASES,
  ...AUTHORIZATION_REVIEW_PRIVACY_CASES,
  ...GRANT_LIFECYCLE_CASES,
  ...LIFECYCLE_DURABILITY_CASES,
  ...LIFECYCLE_CACHE_CASES,
  ...LIFECYCLE_ISSUANCE_CASES,
  ...LIFECYCLE_PROCESSING_AUTHORITY_CASES,
  ...TOKEN_LIFECYCLE_CASES,
  ...LIFECYCLE_REVOCATION_CASES,
  ...LIFECYCLE_RETENTION_REPORT_CASES,
  ...LIFECYCLE_ELECTION_CASES,
  ...LIFECYCLE_ERASURE_EVIDENCE_CASES,
  ...LIFECYCLE_ORDERING_CASES,
  ...LIFECYCLE_RECOVERY_EVIDENCE_CASES,
  ...LIFECYCLE_RECORDED_EVENT_CASES,
  ...LIFECYCLE_WIRE_OBSERVATION_CASES,
  ...CONTINUOUS_TOKEN_RECOMMENDATION_CASES,
  ...GRANT_INTEGRITY_CASES,
  ...GRANT_DELIVERY_CASES,
  ...RETENTION_FORMAT_CASES,
  ...SELECTION_VALIDATION_CASES,
  ...SEPARATED_INTROSPECTION_CASES,
  ...SELECTION_REQUEST_SHAPE_CASES,
  ...SELECTION_RESOLUTION_CASES,
  ...MINIMUM_COLLECTION_INDEPENDENCE_CASES,
  ...REPRESENTATIVE_APPROVAL_CASES,
  ...CONSENT_IDENTITY_CASES,
  ...CONSENT_LANGUAGE_CASES,
  ...PASSIVE_OPERATOR_EVIDENCE_CASES,
  ...VIEW_CASES,
  ...VIEW_URI_RESOURCE_SERVER_CASES,
  ...CLIENT_IDENTITY_CASES,
  ...CONSENT_ARTIFACT_CASES,
  ...DECLARATION_TRUST_CASES,
  ...DECLARATION_VALIDITY_CASES,
  ...DECLARATION_ADMISSION_CASES,
  ...QUERY_SURFACE_CASES,
  ...MULTI_INSTANCE_CASES,
  ...SYNC_VISIBILITY_CASES,
  ...CLIENT_CASES,
  ...CLIENT_CLAIMS_ENFORCEMENT_CASES,
  ...HELD_DATA_CASES,
  ...HELD_DATA_CLOCK_CASES,
  ...HELD_DATA_INSTRUCTION_RECORD_CASES,
  ...HELD_DATA_RECORD_CASES,
  ...HELD_DATA_RECONCILIATION_CASES,
  ...INDEPENDENT_RECIPIENT_CASES,
];

/**
 * Enumerate covered requirement IDs without a target.
 *
 * This is what keeps the coverage denominator honest: it answers "what does
 * this suite version claim to cover" from the case list alone, so a requirement
 * losing its last case shows up as coverage loss rather than silently vanishing.
 */
export function coveredRequirementIds(cases: readonly ConformanceCase[] = ALL_CASES): readonly string[] {
  return [...new Set(cases.flatMap((c) => c.requirementId ?? []))].sort((a, b) => a.localeCompare(b));
}

/** Pins are equal regardless of artifact digest order. */
function pinKey(pins: { readonly artifactSha256: readonly string[] } | undefined): string {
  return JSON.stringify(pins && { ...pins, artifactSha256: [...pins.artifactSha256].sort(byCode) });
}

/** Whether a fresh target names the report's subject, release and validated role scope. */
function servesReportedTarget(target: TargetAdapter, scope: ConformanceReport["target"]): boolean {
  const roles = validateTargetRoles(target.roles).toSorted(byCode);
  const named = validateTargetRoles(scope.roles).toSorted(byCode);
  return (
    roles.length === named.length &&
    roles.every((role, index) => role === named[index]) &&
    pinKey(target.subject) === pinKey(scope.subject) &&
    pinKey(target.production) === pinKey(scope.production)
  );
}

type ClientTargetFactory = () => TargetAdapter | Promise<TargetAdapter>;

/** A fresh fixture grant, cache and process for each accessor case. Held-data deployments
 * own their own per-scenario setup and retain the outer deployment context. */
function isolateAccessorCases(
  cases: readonly ConformanceCase[],
  base: TargetAdapter,
  scope: ConformanceReport["target"],
  factory?: ClientTargetFactory
) {
  const used = new WeakSet<TargetAdapter>([base]);
  const fixtures = new WeakSet<object>();
  const outer = base.clientUnderTest;
  if (outer) {
    fixtures.add(outer.fixture);
  }
  return cases.map((entry): ConformanceCase => {
    if (!CLIENT_CASES.some((c) => c.caseId === entry.caseId)) {
      return entry;
    }
    return {
      ...entry,
      async run() {
        if (!factory) {
          return notRun(
            reason.fixture(
              "fresh-accessor-factory",
              "Requires a client target factory providing a fresh fixture, grant and application session per case."
            )
          );
        }
        const target = await factory();
        if (used.has(target)) {
          return notRun(reason.fixture("independent-accessor-target", "The client factory reused a target instance."));
        }
        used.add(target);
        try {
          const { streams } = await target.setup();
          const client = target.clientUnderTest;
          const identity = target.reviewIdentity;
          if (
            !client ||
            fixtures.has(client.fixture) ||
            !target.roles.includes("client") ||
            !servesReportedTarget(target, scope) ||
            target.targetId !== scope.id ||
            target.targetVersion !== scope.version ||
            identity?.deploymentSha256 !== scope.reviewIdentity?.deploymentSha256 ||
            identity?.adapterFixtureSha256 !== scope.reviewIdentity?.adapterFixtureSha256
          ) {
            return notRun(
              reason.fixture(
                "pinned-accessor-fixture",
                "The factory did not provide an independent accessor fixture for this target revision."
              )
            );
          }
          fixtures.add(client.fixture);
          return await entry.run({ ...makeContext(target, streams), client });
        } finally {
          await target.teardown();
        }
      },
    };
  });
}

/** A group run is never a whole run: the report names it so no summary reads it as complete. */
const groupLabel = (group: GroupSelection) => `group of ${group.legacy.size + group.family.size} tests`;

/** The tests one group run executes, by kind, as `--cases` named them. */
export interface GroupSelection {
  readonly family: ReadonlySet<string>;
  readonly legacy: ReadonlySet<string>;
}

/**
 * The plan reduced to a group's tests. A record keeps only the assertions the group runs, and a record none of the
 * group's tests touch leaves the plan, so it is not judged.
 */
function restrictToGroup(plan: AssessmentPlan, group: GroupSelection): AssessmentPlan {
  const familyOf = new Map(
    registeredFamilyCaseList().flatMap((testCase) =>
      testCase.requirements.map((record) => [assertionId(testCase, record), testCase.caseId] as const)
    )
  );
  const inGroup = (item: AssertionPlanItem) =>
    item.legacy ? group.legacy.has(item.legacy.caseId) : group.family.has(familyOf.get(item.caseId) ?? "");
  const narrow = (entry: PlannedRecord): PlannedRecord | undefined => {
    switch (entry.kind) {
      case "cases":
      case "scoped": {
        const cases = entry.cases.filter(inGroup);
        return cases.length > 0 ? { ...entry, cases } : undefined;
      }
      case "declared": {
        const underlying = narrow(entry.underlying);
        return underlying &&
          (underlying.kind === "cases" || underlying.kind === "statement-slot" || underlying.kind === "gap")
          ? { ...entry, underlying }
          : undefined;
      }
      default:
        return undefined;
    }
  };
  const entries = plan.entries.flatMap((entry) => narrow(entry) ?? []);
  return { ...plan, entries, cases: plan.cases.filter(inGroup) };
}

/** Whether a family case judges any assertion the plan holds. */
export function runsUnderPlan(
  testCase: Pick<FamilyCase<keyof FamilyAdapters>, "caseId" | "requirements">,
  planned: ReadonlySet<string>
): boolean {
  return testCase.requirements.some((record) => planned.has(assertionId(testCase, record)));
}

/**
 * Assess every Core duty of the claimed roles from the target's family adapters. A family the
 * target does not supply leaves its records Not run, naming the adapter that is missing.
 * The published subject hashes its identity and states its scope limits in plain text.
 */
export async function assessFamilies(
  adapter: FamilyAssessmentTarget,
  roles: ConformanceReport["target"]["roles"],
  options: {
    /** This run's legacy case results, deciding the client records the matrix links to them. */
    readonly legacyResults?: readonly CaseResult[];
    readonly declaredFacts?: DeclaredFactsInput;
    readonly capabilityAnswers?: GuidedCapabilityAnswers | undefined;
  } = {}
): Promise<AssessmentReport> {
  return (await assessFamiliesObserved(adapter, roles, options)).assessment;
}

type FamilyAssessmentTarget = Pick<
  TargetAdapter,
  | "absenceProbes"
  | "answersInProcess"
  | "beginFamilyCase"
  | "declarations"
  | "families"
  | "limits"
  | "targetId"
  | "targetVersion"
  | "applicability"
  | "authorizationServerUrl"
  | "subject"
> &
  Partial<Pick<TargetAdapter, "capabilities" | "baseUrl">>;

function canUseDeclaredColocation(adapter: FamilyAssessmentTarget): boolean {
  const resources = adapter.families?.resources;
  const topology = adapter.applicability?.topology;
  return (
    !adapter.capabilities?.separatedDeployment &&
    resources?.resourceTopology !== "separated" &&
    !resources?.openSeparatedResources &&
    !(topology && topology.state !== "unknown" && validTopologyEvidence(topology.evidence, "separated"))
  );
}

/** One family case's results, one per record it cites: the unit a rerun replaces. */
export interface FamilyCaseResults {
  readonly caseId: string;
  readonly results: readonly AssertionResult[];
}

/** The target's absence probes, read once the cases are done. A target that cannot supply them has none. */
function probeRows(adapter: FamilyAssessmentTarget) {
  try {
    return adapter.absenceProbes?.();
  } catch {
    return undefined;
  }
}

/**
 * `assessFamilies` that also returns what each family case observed, so the results can be kept and later reassessed.
 * With `rerun`, a case outside `caseIds` is not started: its earlier results stand in, unchanged.
 */
interface FamilyAssessmentOptions {
  readonly capabilityAnswers?: GuidedCapabilityAnswers | undefined;
  readonly capabilityResourceRead?: CapabilityObservations["resourceRead"];
  readonly declaredFacts?: DeclaredFactsInput;
  /** A group run judges only these tests, see `restrictToGroup`. */
  readonly group?: GroupSelection;
  readonly legacyResults?: readonly CaseResult[];
  /** Without `previous` (a group run), a case outside `caseIds` is skipped, not carried. */
  readonly rerun?: { readonly caseIds: ReadonlySet<string>; readonly previous?: readonly FamilyCaseResults[] };
}

export async function assessFamiliesObserved(
  adapter: FamilyAssessmentTarget,
  roles: ConformanceReport["target"]["roles"],
  options: FamilyAssessmentOptions = {}
): Promise<{ readonly assessment: AssessmentReport; readonly family: readonly FamilyCaseResults[] }> {
  const deployment = options.declaredFacts && verifyDeclaredDeployment(options.declaredFacts, adapter);
  return await assessFamiliesForDeployment(adapter, roles, options, deployment);
}

const oneProcessFact = DEPLOYMENT_FACTS["as-rs-one-process"];
type DeploymentObservations = Pick<Parameters<typeof oneProcessFact.contradiction>[0], "exchanges" | "connections">;

function topologyContribution(
  adapter: FamilyAssessmentTarget,
  provenance: DeclaredDeploymentSource | undefined,
  colocation: boolean,
  observed: DeploymentObservations | undefined
) {
  if (!provenance) {
    return;
  }
  const contradiction = oneProcessFact.contradiction({
    applicability: adapter.applicability,
    authorizationServerUrl: adapter.authorizationServerUrl,
    baseUrl: adapter.baseUrl,
    ...observed,
  });
  return colocation || contradiction
    ? { provenance, conditionFor: oneProcessFact.trigger, ...(contradiction && { contradiction }) }
    : undefined;
}

async function runPlannedFamilies(
  adapter: FamilyAssessmentTarget,
  planned: ReadonlySet<string>,
  rerun: FamilyAssessmentOptions["rerun"],
  colocation: DeclaredDeploymentSource | undefined
): Promise<readonly FamilyCaseResults[]> {
  const earlier = new Map(rerun?.previous?.map((unit) => [unit.caseId, unit.results]));
  // One case at a time: a target holds one set of retained state (grants, declarations) the cases share.
  const family: FamilyCaseResults[] = [];
  for (const testCase of registeredFamilyCaseList()) {
    if (!runsUnderPlan(testCase, planned)) {
      continue;
    }
    if (rerun && !rerun.caseIds.has(testCase.caseId)) {
      if (!rerun.previous) {
        continue;
      }
      const kept = earlier.get(testCase.caseId);
      if (!kept) {
        throw new Error(`The earlier run has no result for ${testCase.caseId}.`);
      }
      family.push({ caseId: testCase.caseId, results: kept });
      continue;
    }
    // biome-ignore lint/performance/noAwaitInLoops: cases must not interleave against one target
    await adapter.beginFamilyCase?.(testCase.family);
    family.push({ caseId: testCase.caseId, results: await runFamilyAssertions(testCase, adapter, colocation) });
  }
  return family;
}

async function assessFamiliesForDeployment(
  adapter: FamilyAssessmentTarget,
  roles: ConformanceReport["target"]["roles"],
  options: FamilyAssessmentOptions,
  deployment: VerifiedDeployment | undefined,
  readConnections?: Awaited<ReturnType<typeof monitorDeploymentConnections>>
): Promise<{ readonly assessment: AssessmentReport; readonly family: readonly FamilyCaseResults[] }> {
  const roleFact = deployment?.fact("claimed-roles");
  const topologyFact = deployment?.fact("as-rs-one-process");
  const colocation = topologyFact && canUseDeclaredColocation(adapter) ? topologyFact.provenance : undefined;
  const connectionsSince =
    readConnections ?? (topologyFact && (await monitorDeploymentConnections(adapter.families?.resources)));
  // A supplied declaration puts the source-declaration records in scope, assessed against it.
  const artifacts = adapter.families?.sourceArtifacts ? (["source-declaration"] as const) : [];
  const makePlan = (declarations: TargetDeclarations | undefined, observed?: DeploymentObservations) => {
    const declared = topologyContribution(adapter, topologyFact?.provenance, colocation !== undefined, observed);
    const full = buildAssessmentPlan({
      roles: [...(roleFact?.value.claimed.filter((role) => role !== "data-holder") ?? roles), ...artifacts],
      artifacts,
      declarations,
      ...(declared && { declaredConditions: [declared] }),
      declaredRoleScope: roleFact && {
        provenance: roleFact.provenance,
        excludesDataHolder: roleFact.value.notClaimed.includes("data-holder"),
      },
    });
    return options.group ? restrictToGroup(full, options.group) : full;
  };
  const plan = makePlan(adapter.declarations);
  const deselected = new Map(
    plan.cases.flatMap(({ caseId, requirement }) => {
      const item = options.capabilityAnswers && worksheetDeselection(requirement, options.capabilityAnswers);
      // A multi-instance No is a declaration fallback, not authority to hide an applicable case outcome.
      return item && item !== "multi-instance" ? [[caseId, item] as const] : [];
    })
  );
  const planned = new Set(plan.cases.filter(({ caseId }) => !deselected.has(caseId)).map(({ caseId }) => caseId));
  const family = await runPlannedFamilies(adapter, planned, options.rerun, colocation);
  const familyResults = family.flatMap((unit) => unit.results);
  const legacy = legacyAssertionResults(plan, options.legacyResults ?? [], {
    answersInProcess: adapter.answersInProcess === true,
  });
  // A worksheet No holds a case back; it does not hide what the run observed for it. A family case that ran for
  // another record can still judge a held case: that observation is reported, not replaced by the hold.
  const observedHeld = new Set(
    [...familyResults, ...legacy]
      .filter(({ caseId, outcome }) => deselected.has(caseId) && outcome !== "not-run" && outcome !== "not-applicable")
      .map(({ caseId }) => caseId)
  );
  const results: AssertionResult[] = [
    ...familyResults.filter(({ caseId }) => planned.has(caseId) || observedHeld.has(caseId)),
    ...legacy.filter(({ caseId }) => !deselected.has(caseId) || observedHeld.has(caseId)),
    ...[...deselected]
      .filter(([caseId]) => !observedHeld.has(caseId))
      .map(([caseId, item]) => ({ caseId, outcome: "not-run" as const, reason: worksheetHold(item) })),
  ];
  const limits = [
    ...(adapter.limits ?? []),
    ...Object.values(adapter.families ?? {}).flatMap((member) => member?.limits ?? []),
  ];
  const multiCaseIds = new Set(
    plan.cases.filter(({ requirement }) => isMultiInstanceCondition(requirement)).map(({ caseId }) => caseId)
  );
  const decidedMultiCondition = results.some(
    ({ caseId, outcome }) => multiCaseIds.has(caseId) && (outcome === "pass" || outcome === "fail")
  );
  const effectiveDeclarations = decidedMultiCondition
    ? adapter.declarations
    : withMultiInstanceDeclaration(
        CORE_RECORDS,
        adapter.declarations,
        options.capabilityAnswers,
        options.capabilityResourceRead,
        options.legacyResults
      );
  const exchanges = topologyFact
    ? [
        ...(options.legacyResults ?? []).flatMap((result) => result.evidence ?? []),
        ...familyResults.flatMap((result) => ("exchanges" in result ? (result.exchanges ?? []) : [])),
      ]
    : undefined;
  const connections = await connectionsSince?.();
  const assessed = assessPlan({
    suite: { ...SUITE, ...readSuiteRevision() },
    subject: shareableAssessmentSubject({
      id: adapter.targetId,
      version: adapter.targetVersion,
      limits: [...new Set(limits)],
    }),
    // Existing report folding preserves an observed Fail, Warning, Pass, or Not applicable.
    plan:
      effectiveDeclarations === adapter.declarations && !exchanges
        ? plan
        : makePlan(effectiveDeclarations, { ...(exchanges && { exchanges }), ...(connections && { connections }) }),
    results,
  });
  return { assessment: withAbsenceProbes(assessed, probeRows(adapter)), family };
}

/**
 * Run only the target's claimed roles. SOURCE_DATE_EPOCH fixes run timestamps;
 * observed HTTP exchanges, elapsed durations and deployment state may still vary.
 *
 * The returned report can contain sensitive metadata and HTTP captures.
 * Use shareableReport before publishing.
 */
export async function runSuite(
  adapter: TargetAdapter,
  cases: readonly ConformanceCase[] = ALL_CASES,
  options: SuiteOptions = {}
): Promise<ConformanceReport> {
  return (await runAssessedSuite(adapter, cases, options, false)).report;
}

/** A rerun: run only `caseIds` and carry every other case's earlier result forward unchanged. */
export interface RerunSelection {
  /**
   * The cases to run, by kind. A legacy case and a family case can share an id (a client case exists in both), and
   * they are different runs with different results.
   */
  readonly caseIds: { readonly family: ReadonlySet<string>; readonly legacy: ReadonlySet<string> };
  /** The earlier run's results, in its order. */
  readonly previous: { readonly legacy: readonly CaseResult[]; readonly family: readonly FamilyCaseResults[] };
  /** When the earliest run in the chain started. */
  readonly startedAt: string;
}

export interface SuiteOptions {
  readonly capabilityAnswers?: GuidedCapabilityAnswers;
  readonly createClientTarget?: ClientTargetFactory;
  readonly declaredFacts?: DeclaredFactsInput;
  /** Run and judge only these tests; the report is partial. Not used with `rerun`. */
  readonly group?: GroupSelection;
  readonly rerun?: RerunSelection;
  readonly reviewEvidence?: ReviewEvidenceInput;
  readonly selectedCaseId?: string;
  readonly verifyTarget?: (target: ConformanceReport["target"]) => void;
}

/**
 * What a run observed before any assessment: every case's result, the inputs the assessment is computed from.
 * `ran` names the cases this invocation executed; any other result was carried from an earlier run.
 */
export interface SuiteObservations {
  readonly family: readonly FamilyCaseResults[];
  readonly finishedAt: string;
  readonly legacy: readonly CaseResult[];
  readonly ran: { readonly family: ReadonlySet<string>; readonly legacy: ReadonlySet<string> };
  readonly startedAt: string;
  readonly timestampsFixed: boolean;
}

/** The earlier results with each re-run case's new result in its place; a case never seen before is refused. */
function carryForward(previous: readonly CaseResult[], ran: readonly CaseResult[]): readonly CaseResult[] {
  const replacements = new Map(ran.map((result) => [result.caseId, result]));
  const known = new Set(previous.map(({ caseId }) => caseId));
  const unknown = ran.find(({ caseId }) => !known.has(caseId));
  if (unknown) {
    throw new Error(`The earlier run has no result for ${unknown.caseId}.`);
  }
  return previous.map((result) => replacements.get(result.caseId) ?? result);
}

/**
 * Capabilities an ordinary product request can show absent. A worksheet No does not hold their cases: each case makes
 * the request and reports Not applicable with the Core condition and the observed answer, or judges the feature.
 */
const OBSERVABLE_ABSENCE: ReadonlySet<GuidedItem> = new Set<GuidedItem>([
  "freshness",
  "signed-blob-redirect",
  "separated-topology",
  // The authorization-server metadata answers whether any processing permission is advertised (Core 1144).
  "processing-permissions",
  // Owner stream metadata and one `expand[]` request show whether any expansion is declared (Core 2239).
  "expansions",
  // A read naming another contract identifier shows whether any second HTTP contract is available (Core 2482).
  "multiple-http-contracts",
  // The published metadata of the resource and authorization server list every extension profile (Core 2056, 2896).
  "extension-profiles",
]);

/** The worksheet capability that holds this record back, when only the worksheet could show it absent. */
export function worksheetDeselection(
  record: RequirementRecord,
  answers: GuidedCapabilityAnswers
): GuidedItem | undefined {
  const item = guidedDeselection(record, answers);
  return item && !OBSERVABLE_ABSENCE.has(item) ? item : undefined;
}

const worksheetHold = (item: GuidedItem) =>
  reason.control(
    INPUT.capability(item),
    `PICS answered No for ${item}; this conditional record was not run. A worksheet answer does not prove inapplicability.`
  );

/**
 * A case is applicable when any record that lists it, in a claimed role, is selected for the capability answers.
 * Held back, it gets the Not run outcome and reason a family case gets. A case no record lists stays in the plan.
 */
function legacyWorksheetHolds(
  cases: readonly ConformanceCase[],
  roles: ConformanceReport["target"]["roles"],
  answers: GuidedCapabilityAnswers
): ReadonlyMap<string, GuidedItem> {
  const linked = legacyLinkedRecords(roles);
  const records = new Map(CORE_RECORDS.map((record) => [record.id, record]));
  return new Map(
    cases.flatMap((entry) => {
      const direct = records.get(entry.requirementId ?? entry.clauseId);
      // A record of a role the product does not claim is not selected, so it cannot keep a case in the plan.
      const scoped = [
        ...(linked.get(entry.caseId) ?? []),
        ...(direct && (roles as readonly string[]).includes(direct.role) ? [direct] : []),
      ];
      const items = scoped.map((record) => worksheetDeselection(record, answers));
      const [first] = items;
      return first && items.every((item) => item && item !== "multi-instance") ? [[entry.caseId, first] as const] : [];
    })
  );
}

function legacyWorksheetResult(entry: ConformanceCase, item: GuidedItem): CaseResult {
  return {
    ...(entry.requirementId === undefined ? { clauseId: entry.clauseId } : { requirementId: entry.requirementId }),
    outcome: "not-run",
    reason: worksheetHold(item),
    caseId: entry.caseId,
    assertion: entry.assertion,
    ...(entry.observation && { observation: entry.observation }),
    durationMs: 0,
  };
}

async function observeCapabilities(adapter: TargetAdapter) {
  try {
    return (await adapter.capabilityObservations?.()) ?? {};
  } catch {
    // An absent capture is not a negative product observation or a run-wide setup failure.
    return {};
  }
}

/**
 * Run the planned cases. Cases a worksheet No holds back are reported as not run, and the worksheet answers are compared
 * with what setup observed before any case runs. Multi-instance No is resolved after observations instead.
 */
async function runWithWorksheets(
  adapter: TargetAdapter,
  planned: readonly ConformanceCase[],
  roles: ConformanceReport["target"]["roles"],
  answers: GuidedCapabilityAnswers | undefined,
  context: Parameters<typeof runCases>[1]
) {
  const captured = answers === undefined ? undefined : await observeCapabilities(adapter);
  const capabilityConsistency =
    answers === undefined ? undefined : capabilityConsistencyReport(answers, captured ?? {});
  const held = answers && legacyWorksheetHolds(planned, roles, answers);
  const ran = await runCases(held ? planned.filter(({ caseId }) => !held.has(caseId)) : planned, context);
  const holds = planned.flatMap((entry) => {
    const item = held?.get(entry.caseId);
    return item ? [legacyWorksheetResult(entry, item)] : [];
  });
  return { capabilityConsistency, capabilityResourceRead: captured?.resourceRead, results: [...ran, ...holds] };
}

interface RunParts {
  readonly adapter: TargetAdapter;
  readonly capabilityConsistency: ConformanceReport["capabilityConsistency"] | undefined;
  readonly capabilityResourceRead: CapabilityObservations["resourceRead"];
  readonly deployment: VerifiedDeployment | undefined;
  readonly fixedTime: string | undefined;
  readonly options: SuiteOptions;
  readonly readConnections: Awaited<ReturnType<typeof monitorDeploymentConnections>>;
  /** The cases this invocation ran. */
  readonly results: readonly CaseResult[];
  readonly roles: ConformanceReport["target"]["roles"];
  readonly startedAt: string;
  readonly target: ConformanceReport["target"];
  readonly withAssessment: boolean;
}

/** The report, assessment and observations of a run, with a rerun's earlier results carried in unchanged. */
async function assembleRun({
  adapter,
  capabilityConsistency,
  capabilityResourceRead,
  deployment,
  readConnections,
  fixedTime,
  options,
  results,
  roles,
  startedAt,
  target,
  withAssessment,
}: RunParts) {
  const { rerun } = options;
  const legacy = rerun ? carryForward(rerun.previous.legacy, results) : results;
  const finishedAt = fixedTime ?? new Date().toISOString();
  const report = buildReport({
    suite: { ...SUITE, ...readSuiteRevision() },
    specVersion: DEFAULT_SPEC_VERSION,
    target,
    ...(options.reviewEvidence ? { reviewEvidence: options.reviewEvidence } : {}),
    ...(adapter.processingSupport ? { processingSupport: adapter.processingSupport } : {}),
    registeredCases: ALL_CASES,
    ...(roles.length === 0 && deployment?.fact("claimed-roles") && { declaredEmptyRoleScope: true }),
    run: {
      startedAt: rerun?.startedAt ?? startedAt,
      ...(options.selectedCaseId ? { selectedCaseId: options.selectedCaseId } : {}),
      ...(options.group && { selectedCaseId: groupLabel(options.group) }),
      finishedAt,
      timestampsFixed: fixedTime !== undefined,
    },
    cases: legacy,
  });
  const observed = withAssessment
    ? await assessFamiliesForDeployment(
        adapter,
        roles,
        {
          legacyResults: legacy,
          capabilityAnswers: options.capabilityAnswers,
          capabilityResourceRead,
          ...(rerun && { rerun: { caseIds: rerun.caseIds.family, previous: rerun.previous.family } }),
          ...(options.group && {
            rerun: { caseIds: options.group.family },
            group: options.group,
          }),
        },
        deployment,
        readConnections
      )
    : undefined;
  const assessment = observed?.assessment && {
    ...observed.assessment,
    ...(report.target.subject && { subjectPinDigest: subjectSha256(report.target.subject) }),
  };
  const assessedReport = withAssessedRecords(report, assessment);
  // Once per run, while the server still runs: the build it reports against the run's declared build.
  const answering = adapter.answeringBuild
    ? (await measureAnsweringBuild(adapter.answeringBuild.healthUrl, adapter.answeringBuild.declared)).comparison
    : undefined;
  const family = observed?.family ?? [];
  const selected = rerun?.caseIds ?? options.group;
  const ranFamily = family.filter(({ caseId }) => !selected || selected.family.has(caseId));
  return {
    report: {
      ...assessedReport,
      ...(capabilityConsistency && { capabilityConsistency }),
      ...(answering && { answeringBuild: answering }),
    },
    ...(assessment && { assessment }),
    observations: {
      legacy,
      family,
      finishedAt,
      ran: {
        legacy: new Set(results.map(({ caseId }) => caseId)),
        family: new Set(ranFamily.map(({ caseId }) => caseId)),
      },
      startedAt,
      timestampsFixed: fixedTime !== undefined,
    },
  } satisfies { report: ConformanceReport; observations: SuiteObservations; assessment?: AssessmentReport };
}

/**
 * One run, one setup and one teardown, two reports: the legacy case report and the
 * four-outcome assessment of the same target. The assessment comes only when asked for.
 */
export async function runAssessedSuite(
  adapter: TargetAdapter,
  cases: readonly ConformanceCase[],
  options: SuiteOptions,
  withAssessment: boolean
): Promise<{
  readonly assessment?: AssessmentReport;
  readonly observations: SuiteObservations;
  readonly report: ConformanceReport;
}> {
  const deployment = options.declaredFacts && verifyDeclaredDeployment(options.declaredFacts, adapter);
  const adapterRoles = validateTargetRoles(adapter.roles);
  const roles = deployment?.fact("claimed-roles")?.value.claimed.filter(isCoreRole) ?? [...adapterRoles];
  const selected = options.rerun?.caseIds ?? options.group;
  const scopedCases = cases.filter(
    (testCase) => roles.includes(assertCaseScope(testCase)) && (!selected || selected.legacy.has(testCase.caseId))
  );
  const sourceDateEpoch = process.env.SOURCE_DATE_EPOCH;
  const fixedTime = sourceDateEpoch ? new Date(Number(sourceDateEpoch) * 1000).toISOString() : undefined;
  const startedAt = fixedTime ?? new Date().toISOString();

  let failed = false;
  try {
    const { streams } = await adapter.setup();
    const reviewIdentity = readTargetReviewIdentity(adapter.reviewIdentity);
    const target = {
      id: adapter.targetId,
      version: adapter.targetVersion,
      baseUrl: adapter.baseUrl,
      roles,
      ...(reviewIdentity && { reviewIdentity }),
      ...(adapter.subject && { subject: adapter.subject }),
      ...(adapter.production && { production: adapter.production }),
    };
    options.verifyTarget?.(target);
    const topology = deployment?.fact("as-rs-one-process");
    const colocation = topology && canUseDeclaredColocation(adapter) ? topology.provenance : undefined;
    const readConnections = topology && (await monitorDeploymentConnections(adapter.families?.resources));
    const context = { ...makeContext(adapter, streams), ...(colocation && { declaredColocation: colocation }) };
    const client = roles.includes("client") ? adapter.clientUnderTest : undefined;
    const planned = roles.includes("client")
      ? isolateAccessorCases(scopedCases, adapter, target, options.createClientTarget)
      : scopedCases;
    const { capabilityConsistency, capabilityResourceRead, results } = await runWithWorksheets(
      adapter,
      planned,
      roles,
      options.capabilityAnswers,
      client ? { ...context, client } : context
    );
    return await assembleRun({
      adapter,
      capabilityConsistency,
      capabilityResourceRead,
      deployment,
      readConnections,
      fixedTime,
      options,
      results,
      roles,
      startedAt,
      target,
      withAssessment,
    });
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (failed) {
      // Keep the original diagnostic if the adapter cannot clean up.
      await Promise.resolve()
        .then(() => adapter.teardown())
        .catch(() => undefined);
    } else {
      await adapter.teardown();
    }
  }
}
