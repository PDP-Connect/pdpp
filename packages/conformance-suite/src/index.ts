// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Public surface of the conformance suite.
//
// This is deliberately a barrel: it is the package's published contract, and an
// implementer writing an adapter should import one name, not reach into
// internal file paths that are free to move.

export type {
  ConsumedGrantIssuance,
  FieldReadEvent,
  FieldRefusalFixture,
  GrantRequest,
  IssuedGrant,
  PassiveOperatorEvidence,
  ResourceReferenceFixture,
  SeededStream,
  SignedBlobDeadline,
  SignedBlobExpiryFixture,
  SparseProjectionFixture,
  TargetAdapter,
  TargetCapabilities,
  TargetReviewIdentity,
} from "./harness/adapter.ts";
// ---- Client targets kept outside this repository -------------------------------------------------
// An implementation keeps its own target module, launcher and conformance statement in its own repository and
// imports the suite from a pinned revision through this entry point only (docs/targets/README.md). Each name below
// is something such a module, or its own tests, uses: the client fixture and its stand-in peers, the held-data
// family contract, wire-trace evidence, declarations, and the case lists its tests run.
export { PreconditionFailed } from "./harness/adapter.ts";
export type {
  AuthorizationBrokerExchange,
  ClientActionResult,
  ClientCoreOperations,
  ClientFixture,
  ClientFixtureResponse,
  ClientRequest,
  ClientSelection,
  ClientUnderTest,
  CoreClientFixture,
  PeerOutcomeMapping,
  SyncRecord,
} from "./harness/client-adapter.ts";
export {
  createPdppClientUnderTest,
  registerClientLocalReadback,
  startClientFixture,
} from "./harness/client-adapter.ts";
export type { IssuerBoundClient, LiveIssuerFixture } from "./harness/client-issuer.ts";
export { SHARED_SOURCE_ID, useLiveIssuer } from "./harness/client-issuer.ts";
export type { FixtureTokenIssuance } from "./harness/client-oauth.ts";
export { FIXTURE_SELECTION } from "./harness/client-oauth.ts";
export type {
  ClientEvidenceItem,
  ClientRecordOutput,
  IsolatedRecordReader,
  OpenRecordReader,
} from "./harness/client-record-reader.ts";
export type { ClientFixtureSource } from "./harness/client-selection.ts";
export { DEFAULT_SOURCES } from "./harness/client-selection.ts";
export type {
  DetailExpansionTranscript,
  RecordedDetailExpansionExchange,
} from "./harness/detail-expansion-transcript.ts";
export type {
  EvidenceProfileAudience,
  EvidenceProfileContext,
  EvidenceProfileFixture,
  EvidenceProfileItem,
  EvidenceProfileReader,
  EvidenceProfileSourceInput,
  EvidenceProfileSubmission,
  EvidenceProfileVerification,
  EvidenceProfileVerificationInput,
  SourceEvidenceProof,
  TargetEvidenceProfileFixture,
} from "./harness/evidence-profile-fixture.ts";
export { EVIDENCE_PROFILE_V1 } from "./harness/evidence-profile-fixture.ts";
export { FIXTURE_AS_PATHS } from "./harness/evidence-routes.ts";
export type {
  AuthorizationControls,
  AuthorizationFamily,
  AuthorizationFault,
  AuthorizationStandIn,
} from "./harness/families/authorization.ts";
export { AUTHORIZATION_FAULTS, AUTHORIZATION_MEMORY_LIMIT } from "./harness/families/authorization.ts";
export type { HeldDataClient, HeldDataClientOptions, HeldDataFamily } from "./harness/families/held-data.ts";
export { HELD_DATA_FAULTS, HELD_DATA_STAND_IN_LIMIT } from "./harness/families/held-data.ts";
export type {
  ResourceControls,
  ResourceFault,
  ResourceGrant,
  ResourceStreamSelection,
  ResourcesFamily,
  ResourceWrite,
} from "./harness/families/resources.ts";
export { RESOURCE_FAULTS } from "./harness/families/resources.ts";
export type {
  SourceArtifactFault,
  SourceArtifactStandIn,
  SourceArtifactsFamily,
} from "./harness/families/source-artifacts.ts";
export { SOURCE_ARTIFACT_ALSO_FAILS, SOURCE_ARTIFACT_FAULTS } from "./harness/families/source-artifacts.ts";
export type {
  TokenLifecycleControls,
  TokenLifecycleFamily,
  TokenLifecycleFault,
  TokenLifecycleStandIn,
} from "./harness/families/tokens.ts";
export type { ConformanceFamily, FamilyAdapters, FamilyControls, StandInFamily } from "./harness/family.ts";
export type { GrantIntegrityEvidence } from "./harness/grant-integrity-audit.ts";
export type {
  DisclosureCapture,
  DisclosureReadState,
  DisclosureRequest,
  DisclosureSurface,
  ErasureDelivery,
  HeldDataDeployment,
  HeldDataFixture,
  HeldDataInput,
  HeldDataState,
  StoredData,
} from "./harness/held-data-deployment.ts";
export type {
  HeldDataPassThrough,
  PassThroughErasureRecord,
  PassThroughGrant,
} from "./harness/held-data-pass-through.ts";
export type { InstructionRecord, InstructionRecordProbe } from "./harness/instruction-record.ts";
export type {
  LifecycleDeployment,
  LifecycleDisposition,
  LifecycleFixture,
  LifecycleGrantFixture,
  LifecycleIntrospectionProbe,
  LifecycleOwnerView,
  LifecyclePackageFixture,
  RevocationOptions,
} from "./harness/lifecycle-deployment.ts";
export type {
  CredentialControl,
  LifecycleForm,
  LifecycleWireTrace,
  RecoveryApproval,
  WireClaims,
} from "./harness/lifecycle-wire-trace.ts";
export { claimsDigest, evaluateWire } from "./harness/lifecycle-wire-trace.ts";
export type { LiveUpstreamScopeEvidence } from "./harness/live-upstream-scope.ts";
export { closeLoopback, listenLoopback } from "./harness/loopback.ts";
export type { OperatorHttpFixture } from "./harness/operator-http.ts";
export type { OwnerDeleteTranscript } from "./harness/owner-delete-transcript.ts";
export type {
  DirectHistoryDecision,
  OwnerDirectReadHistory,
  OwnerEndingScope,
  OwnerEndingSurface,
  OwnerHistoryView,
  OwnerLifecycleFixture,
  OwnerLifecycleHistory,
} from "./harness/owner-lifecycle.ts";
export type { OwnerViewSyncEvidence } from "./harness/owner-view-sync-evidence.ts";
export type {
  LegacyTrainingTrial,
  ObserveLegacyTraining,
  ProcessingProfilePin,
  ProcessingProfileProbe,
  ProcessingTrial,
  ProcessingTrialReceipt,
} from "./harness/processing-profile.ts";
export type {
  OpenProviderAction,
  ProviderActionFixture,
  StampEvent,
  StampPermissions,
  StampResult,
} from "./harness/provider-action.ts";
export type {
  EnvelopeConsentFixture,
  EvidenceBindingEdit,
  EvidenceBindingFixture,
  EvidenceDisclosureFixture,
  EvidenceProfilePin,
  EvidenceVerdict,
  FixtureRecordWrite,
  FixtureSemantics,
  ProjectionMeaningFixture,
  ProvenancePolicyFixture,
  ProvenanceRouting,
  ProvenanceSibling,
  RecordOperatorFixture,
  UnrecognizedSemanticsFixture,
} from "./harness/record-operator-fixture.ts";
export type { RepresentativeApprovalTrace, RepresentativeRefusalTrace } from "./harness/representative-approval.ts";
export type {
  CaseContext,
  CaseVerdict,
  ConformanceCase,
  FamilyCase,
} from "./harness/runner.ts";
export {
  fail,
  familyPlanItems,
  MissingFamilyInput,
  makeContext,
  notApplicable,
  pass,
  runFamilyAssertions,
  runFamilyCase,
  unverified,
} from "./harness/runner.ts";
export type { SelectionFixture } from "./harness/selection-fixture.ts";
export { SELECTION_FIXTURE } from "./harness/selection-fixture.ts";
export type { SeparatedIntrospectionFixture } from "./harness/separated-introspection.ts";
export { INTROSPECTION_TIME_VECTORS } from "./harness/separated-introspection.ts";
export type { SignedTokenStatusEvidence } from "./harness/signed-token-status.ts";
export { createAuthorizationStandIn } from "./harness/standins/authorization.ts";
export { openRecordReaderWith } from "./harness/standins/client-readers.ts";
export { createHeldDataStandIn } from "./harness/standins/held-data-stand-in.ts";
export { startResourceStandIn } from "./harness/standins/resources.ts";
export { cleanSourceDeclaration, createSourceArtifactStandIn } from "./harness/standins/source-artifacts.ts";
export type { RecordedListExchange, SyncExpansionTranscript } from "./harness/sync-expansion-transcript.ts";
export type { WithheldRecordCapture } from "./harness/withheld-record-evidence.ts";
export { renderAssessmentMarkdown } from "./report/assessment-markdown.ts";
export { renderAssessmentText } from "./report/assessment-text.ts";
export { assessmentView } from "./report/assessment-view.ts";
export type {
  AttestationContext,
  AttestedStatement,
  RefusedStatement,
  SlotAttestation,
} from "./report/attestation.ts";
export { ed25519Verifier, screenAttestations, statementSha256 } from "./report/attestation.ts";
export type { MigratedAssessment, MigratedRow } from "./report/legacy-import.ts";
export {
  assertNoDrops,
  importLegacyAssessment,
  LegacyImportError,
  renderMigratedMarkdown,
  renderMigratedText,
} from "./report/legacy-import.ts";
export { renderMarkdown } from "./report/markdown.ts";
export type { AssessmentPlan, PlannedRecord } from "./report/plan.ts";
export { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "./report/plan.ts";
export { buildAttestationContext, readStatements, screenAssessment } from "./report/publish.ts";
export type {
  ClauseCaseEntry,
  ClauseCaseOutcome,
  ClauseResult,
  ClauseRoleRollUp,
  RequirementEntry,
  RequirementsReport,
} from "./report/requirements.ts";
export { buildRequirementsReport, rollUpClauseResult } from "./report/requirements.ts";
export type {
  AccountModel,
  AssertionEvidence,
  AssertionOutcome,
  AssertionPlanItem,
  AssertionResult,
  AssessedAssertion,
  AssessmentCounts,
  AssessmentReport,
  AssessmentSubject,
  CaseObservation,
  CaseResult,
  CaseScope,
  ConformanceReport,
  DeploymentObservation,
  Evidence,
  Outcome,
  RecordAssessment,
  RecordOutcome,
  RequirementResult,
  RoleCoverage,
  RoleEvidenceReadiness,
  SignedStatement,
} from "./report/result.ts";
export { buildAssessmentReport } from "./report/result.ts";
export type { ReviewEvidence, ReviewEvidenceFile, ReviewEvidenceInput } from "./report/review-evidence.ts";
export type { ProcessingSupportEvidence, Section9ScenarioEvidence } from "./report/section9-scenarios.ts";
export type { ReviewReceipt, ShareableReport } from "./report/shareable.ts";
export { shareableReport } from "./report/shareable.ts";
export type { DeploymentScope, ProductionRelease, SubjectPins } from "./report/subject.ts";
export type {
  CoreCondition,
  EvidenceMethod,
  NormativeLevel,
  Requirement,
  RequirementLevel,
  RequirementRecord,
  RequirementTrigger,
  Role,
} from "./requirements/catalog.ts";
export {
  REQUIREMENTS,
  requirementById,
  requirementsForRole,
  SPEC_SOURCE,
} from "./requirements/catalog.ts";
export type {
  DeclaredInapplicability,
  ImplementationStatement,
  TargetDeclarations,
} from "./requirements/declared-outcomes.ts";
/** Check a target's own statement: whose duty each record is, and whether a declared Not applicable is valid. */
export { declarationFor, inapplicabilityProblem } from "./requirements/declared-outcomes.ts";
export type { HostedClientDuty, HostedClientService } from "./requirements/other-party.ts";
/** Build a hosted client service's duty allocation: the app's whole duty, or a duty it shares with the service. */
export { appDuty, HOLDER_DUTY_GROUPS, sharedDuty } from "./requirements/other-party.ts";
export { requirementLevelCoverageProblems, requirementRecordProblems } from "./requirements/record-check.ts";
export { CORE_RECORDS } from "./requirements/records/index.ts";
export { SOURCE_ARTIFACT_CASES, SOURCE_ARTIFACT_CHECKS } from "./source/family.ts";
export {
  EXTERNAL_ACTOR_STATEMENT_DUTIES,
  SOURCE_DECLARATION_STATEMENT_DUTIES,
  SOURCE_SIGNED_STATEMENT_DUTIES,
} from "./source/family-statements.ts";
export { ALL_CASES, coveredRequirementIds, runSuite, SUITE } from "./suite.ts";
export { AUTHORIZATION_CASES, AUTHORIZATION_EVIDENCE_GAPS } from "./tests/authorization-family.ts";
export { CLIENT_CASES } from "./tests/client.ts";
/** The client fixture's stream names, as a target's test catalog must name them. */
export { OTHER_STREAM as CLIENT_FIXTURE_OTHER_STREAM } from "./tests/client-read-decisions.ts";
export {
  observeHostedProvenanceTransit,
  SOURCE as CLIENT_FIXTURE_SOURCE,
  STREAM as CLIENT_FIXTURE_STREAM,
  TARGET_STREAM as CLIENT_FIXTURE_TARGET_STREAM,
} from "./tests/client-records.ts";
export { HELD_DATA_CASES } from "./tests/held-data.ts";
export { HELD_DATA_FAMILY_CASES } from "./tests/held-data-family.ts";
export { HELD_DATA_RETAINED_CASES } from "./tests/held-data-family-held.ts";
export { HELD_DATA_UNOBSERVED_ITEMS } from "./tests/held-data-family-records.ts";
export { HOSTED_CLIENT_PROTOCOL_CASES } from "./tests/hosted-client-protocol.ts";
export { LIFECYCLE_WIRE_OBSERVATION_CASES } from "./tests/lifecycle-wire-observation.ts";
export { RESOURCE_CASES } from "./tests/resource-family.ts";
export { TOKEN_LIFECYCLE_CASES, TOKEN_LIFECYCLE_EVIDENCE_GAPS } from "./tests/token-family.ts";
