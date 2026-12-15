// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Public surface of the conformance suite.
//
// This is deliberately a barrel: it is the package's published contract, and an
// implementer writing an adapter should import one name, not reach into
// internal file paths that are free to move.

// ---- Authorization and resource server targets kept outside this repository -----------------------
// A product's AS and RS target module, its launcher and its own tests import these, the same way client
// targets do (docs/targets/README.md): the adapter contract's members and records, the HTTP capture
// helpers its adapter reports through, the family fixtures it seeds, and the case lists its tests run.
export type {
  AbsenceCheck,
  AbsenceProbeAnswer,
  AbsenceProbeFinding,
  AbsenceProbeReport,
  AbsenceProbeRequest,
  AbsenceProbeRow,
  RequestedAbsenceProbe,
  UnobservableAbsenceProbe,
  UnsentAbsenceProbe,
} from "./harness/absence-probes.ts";
export { absenceProbeReport, confirmedByProbe } from "./report/absence-probes.ts";
export type {
  BlobFixture,
  ConsumedGrantIssuance,
  DeclarationOutcome,
  FieldReadEvent,
  FanInSelectionAttempt,
  FieldRefusalFixture,
  GrantRequest,
  IssuedGrant,
  MultiInstanceFixture,
  OwnerGrantListing,
  PassiveOperatorEvidence,
  RefreshableGrant,
  RefreshRefusal,
  ResourceReferenceFixture,
  SeededStream,
  SelectionOutcome,
  SelectionRequest,
  SignedBlobDeadline,
  SignedBlobExpiryFixture,
  SourceDeclarationStream,
  SourceDeclarationSubmission,
  SparseProjectionFixture,
  StagedApproval,
  TargetAdapter,
  TargetCapabilities,
  TargetReviewIdentity,
} from "./harness/adapter.ts";
// ---- Client targets kept outside this repository -------------------------------------------------
// An implementation keeps its own target module, launcher and conformance statement in its own repository and
// imports the suite from a pinned revision through this entry point only (docs/targets/README.md). Each name below
// is something such a module, or its own tests, uses: the client fixture and its stand-in peers, the held-data
// family contract, wire-trace evidence, declarations, and the case lists its tests run.
export { redactCredentials } from "./harness/adapter.ts";
export type { MultiInstanceFixtureWithOwnerScope, MultiInstanceOwnerScope } from "./harness/multi-instance-owner-scope.ts";
/** Keep an exchange an adapter observed outside `fetch` (a browser page's request) on the case now running. */
export type { KeptExchange } from "./harness/case-exchanges.ts";
export { parseProseReadings, proseDigest } from "./tests/prose-reading.ts";
export type { ProseReading, ProseReadings, ReadingFinding } from "./tests/prose-reading.ts";
export { bindExchangeRecorder, decidingRun, recordProductExchange } from "./harness/case-exchanges.ts";
// ---- Stopping a case, and passing a product's answer through (NORMS v3 Rules 4 and 5) ----------------------------
export type { AdapterStepOptions, StopOutcome } from "./harness/case-stop.ts";
export { adapterStep, CaseStop, established, needed, stop } from "./harness/case-stop.ts";
export type { SeedExtra, SeededResources } from "./harness/seed/cast-seed.ts";
export { seedResourceCast } from "./harness/seed/cast-seed.ts";
export type { KitResourceControls } from "./harness/seed/record-writes.ts";
export { kitResourceControls } from "./harness/seed/record-writes.ts";
export type { ResourceKitParts } from "./harness/resource-family-reads.ts";
export { resourceFamilyFromReads } from "./harness/resource-family-reads.ts";
export type { SignedOutEntry } from "./harness/journey/signed-out-entry.ts";
export { signedOutEntry } from "./harness/journey/signed-out-entry.ts";
export type { PublicEntryParts } from "./harness/journey/public-entry.ts";
export { publicEntryFromKit } from "./harness/journey/public-entry.ts";
export type { KitTargetMemberName, KitTargetMemberParts, KitTargetMembers } from "./harness/kit-target-members.ts";
export { kitTargetMembers } from "./harness/kit-target-members.ts";
export type { KitOwnerEndings } from "./harness/seed/owner-ending-routes.ts";
export { ownerEndingsFromKit } from "./harness/seed/owner-ending-routes.ts";
export { approvalLinkFromKit } from "./harness/seed/approval-link.ts";
export type { KitRun } from "./harness/kit/kit-config.ts";
// ---- Reads a kit used to make itself, over Core routes (ADAPTER-MIGRATION.md B7, first slice) ------------------
export type { OwnerRecordCountObservation, RecordReadMembers } from "./harness/core-route-reads.ts";
export { fixtureClientRoster, ownerRecordCount, recordReadMembers } from "./harness/core-route-reads.ts";
export { ownerGrantList, resourceReadEndpoints, servedSourceProbes } from "./harness/resource-family-reads.ts";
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
export type { ClientFixtureRecord } from "./harness/client-resources.ts";
export type { ClientFixtureSource, ClientFixtureStream } from "./harness/client-selection.ts";
export { DATA_ACCESS, DEFAULT_SOURCES } from "./harness/client-selection.ts";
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
  AuthorizationOwnerChoice,
  AuthorizationReview,
  AuthorizationReviewTerms,
  AuthorizationStandIn,
  DeclarationSnapshotEvidence,
  PersistedStateRefusal,
} from "./harness/families/authorization.ts";
export { AUTHORIZATION_FAULTS, AUTHORIZATION_MEMORY_LIMIT } from "./harness/families/authorization.ts";
export type {
  CapturedSyntheticClientEvidenceRead,
  HeldDataClient,
  HeldDataClientOptions,
  HeldDataFamily,
  ObservedClientEvidenceCheck,
  ObservedClientSelectionExchange,
} from "./harness/families/held-data.ts";
export { HELD_DATA_FAULTS, HELD_DATA_STAND_IN_LIMIT } from "./harness/families/held-data.ts";
export type {
  IntrospectionAnswerChange,
  OtherOwnerServer,
  ResourceCast,
  ResourceControls,
  ResourceFault,
  ResourceGrant,
  ResourceIntrospectionCall,
  ResourceIntrospectionFacet,
  ResourceProtectedRequest,
  ResourceStreamFixture,
  ResourceStreamSelection,
  ResourcesFamily,
  ResourceTimeRevision,
  ResourceWrite,
  SignedBlobIntrospectionFacet,
  StoredChange,
} from "./harness/families/resources.ts";
export { RESOURCE_FAULTS } from "./harness/families/resources.ts";
export type {
  CapturedSyntheticDerivedDeclaration,
  CapturedSyntheticPeriodRecord,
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
  TokenOwnerChoice,
} from "./harness/families/tokens.ts";
export type { ConformanceFamily, FamilyAdapters, FamilyControls, StandInFamily } from "./harness/family.ts";
export type { GrantIntegrityEvidence } from "./harness/grant-integrity-audit.ts";
export { frozenWindowMatches, returnedGrantStreams } from "./harness/grant-readback.ts";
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
export type { PdppResponse } from "./harness/http.ts";
/** Send one request and keep the captured exchange (`pdppRequest`), or send it bare (`requestCore`). */
export {
  CORE_HTTP_VERSION,
  capturedExchanges,
  isNonDecision,
  PDPP_VERSION_HEADER,
  request as pdppRequest,
  requestCore,
} from "./harness/http.ts";
export type { CapturedRequest } from "./harness/http-evidence-shape.ts";
export { captureBodyShape } from "./harness/http-evidence-shape.ts";
export type { InstructionRecord, InstructionRecordProbe } from "./harness/instruction-record.ts";
export type {
  DeploymentLifetimes,
  DurabilityProse,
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
export { ObservedConformanceFailure } from "./harness/observed-conformance-failure.ts";
export type { OperatorHttpFixture } from "./harness/operator-http.ts";
export type { OwnerDeleteTranscript } from "./harness/owner-delete-transcript.ts";
export type {
  DatabaseOnlyRestore,
  DatabaseOnlyStep,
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
export type { ProductAnswerDetail, SentParameters } from "./harness/product-answer.ts";
export { ProductAnswer } from "./harness/product-answer.ts";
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
export type { WholeStoreBackup } from "./harness/whole-store-backup.ts";
export { revisedResourceSource } from "./harness/resource-declaration-fixture.ts";
export type {
  CaseContext,
  CaseVerdict,
  ConformanceCase,
  FamilyCase,
} from "./harness/runner.ts";
export {
  fail,
  familyPlanItems,
  inconclusive,
  makeContext,
  notApplicable,
  notRun,
  pass,
  runCase,
  runFamilyAssertions,
  runFamilyCase,
  suiteError,
} from "./harness/runner.ts";
export type {
  DeclarationActivity,
  DeclarationPointerProbe,
  DisclosureStatement,
  LockedOwnerChoice,
  LockedOwnerControl,
  OwnerSelection,
  OwnerSelectionResult,
  SelectionDecision,
  SelectionFixture,
  SelectionSubmission,
} from "./harness/selection-fixture.ts";
export { DECLARATION_SELECTION_FIXTURE, SELECTION_FIXTURE } from "./harness/selection-fixture.ts";
export type { PageRender, RenderReadConfig, RenderSink, RenderSinkConfig } from "./harness/consent-render.ts";
export { chosenDisplayValues, renderedDisplayValues, renderedFieldsOf, renderReaderScript, suiteDisplayMember } from "./harness/consent-render.ts";
export type { SeparatedIntrospectionFixture } from "./harness/separated-introspection.ts";
export { INTROSPECTION_TIME_VECTORS } from "./harness/separated-introspection.ts";
export type { SignedTokenStatusEvidence } from "./harness/signed-token-status.ts";
export { createAuthorizationStandIn } from "./harness/standins/authorization.ts";
export { openRecordReaderWith } from "./harness/standins/client-readers.ts";
export { createHeldDataStandIn } from "./harness/standins/held-data-stand-in.ts";
export { startResourceStandIn } from "./harness/standins/resources.ts";
/** The resource family's fixture cast and records, as the suite's stand-in seeds them. */
export { DEFAULT_NAMES, resourceData } from "./harness/standins/resources-data.ts";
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
  CapabilityBasis,
  NotApplicableRecord,
  RecordResult,
  RecordSummary,
  RecordViolation,
  RoleBasis,
  SelectedRecord,
  UncoveredRecord,
  UncoveredWhy,
} from "./report/record-result.ts";
export { summarizeRecord } from "./report/record-result.ts";
export type {
  ClauseCaseEntry,
  ClauseCaseOutcome,
  ClauseResult,
  ClauseRoleRollUp,
  RequirementEntry,
  RequirementsReport,
} from "./report/requirements.ts";
export { buildRequirementsReport, readSpecText, rollUpClauseResult } from "./report/requirements.ts";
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
  BlockingViolation,
  CaseObservation,
  CaseResult,
  CaseScope,
  ConformanceReport,
  DeploymentObservation,
  Evidence,
  Outcome,
  RequirementResult,
  RoleCoverage,
  RoleEvidenceReadiness,
  SignedStatement,
} from "./report/result.ts";
export { buildAssessmentReport, buildReport, testedCount, withAssessedRecords } from "./report/result.ts";
export type { ReviewEvidence, ReviewEvidenceFile, ReviewEvidenceInput } from "./report/review-evidence.ts";
export type { RollUp } from "./report/roll-up.ts";
export type { ProcessingSupportEvidence, Section9ScenarioEvidence } from "./report/section9-scenarios.ts";
export type { ReviewReceipt, ShareableReport } from "./report/shareable.ts";
export { shareableReport } from "./report/shareable.ts";
export type { DeploymentScope, ProductionRelease, SubjectPins } from "./report/subject.ts";
export type {
  BlockedByCode,
  DutyLevel,
  ErrorCode,
  EvidenceMode,
  NeedCode,
  Owner,
  Reason,
  ReasonCode,
  ReasonKind,
  RerunCode,
  Verdict,
  ViolationCode,
  WarningCode,
} from "./report/verdict.ts";
export {
  blocksClaim,
  EVIDENCE_MODES,
  foldFailForLevel,
  INPUT,
  keyOf,
  kindOf,
  OWNERS,
  ownerOf,
  parseReasonCode,
  REASON_KINDS,
  reason,
  VERDICT_SEVERITY,
  VERDICTS,
  verdictOf,
  worstVerdict,
} from "./report/verdict.ts";
export type { ApplicabilityDeclarations } from "./requirements/applicability.ts";
export { parseApplicabilityDeclarations } from "./requirements/applicability.ts";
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
export { CLAUSE_MATRIX } from "./requirements/matrix.ts";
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
export { ALL_CASES, assessFamilies, coveredRequirementIds, runAssessedSuite, runSuite, SUITE } from "./suite.ts";
export { AUTHORIZATION_CASES, AUTHORIZATION_EVIDENCE_GAPS } from "./tests/authorization-family.ts";
export type { OwnerDecisionReply } from "./tests/authorization-family-support.ts";
/** The authorization-family case helpers a target's own tests drive its family with. */
export {
  keepOwnerDecisionReply,
  oauth as authorizationFamilyClient,
  ownerDecisionReplyOf,
  reviewFrom as authorizationFamilyReview,
  selection as authorizationFamilySelection,
} from "./tests/authorization-family-support.ts";
export { AUTHORIZATION_SERVER_CASES } from "./tests/authorization-server.ts";
export type { CapabilityObservations } from "./tests/capability-consistency.ts";
export { CLIENT_CASES } from "./tests/client.ts";
/** The client fixture's stream names, as a target's test catalog must name them. */
export { OTHER_STREAM as CLIENT_FIXTURE_OTHER_STREAM } from "./tests/client-read-decisions.ts";
export {
  observeHostedProvenanceTransit,
  SOURCE as CLIENT_FIXTURE_SOURCE,
  STREAM as CLIENT_FIXTURE_STREAM,
  TARGET_STREAM as CLIENT_FIXTURE_TARGET_STREAM,
} from "./tests/client-records.ts";
export { hasDecision } from "./tests/declaration-admission.ts";
export { FAMILY_CASES } from "./tests/family-registry.ts";
export { GRANT_LIFECYCLE_CASES } from "./tests/grant-lifecycle.ts";
export { HELD_DATA_CASES } from "./tests/held-data.ts";
export { HELD_DATA_FAMILY_CASES } from "./tests/held-data-family.ts";
export { HELD_DATA_RETAINED_CASES } from "./tests/held-data-family-held.ts";
export { HELD_DATA_UNOBSERVED_ITEMS } from "./tests/held-data-family-records.ts";
export { HOSTED_CLIENT_PROTOCOL_CASES } from "./tests/hosted-client-protocol.ts";
export { LIFECYCLE_DURABILITY_CASES } from "./tests/lifecycle-durability.ts";
export { LIFECYCLE_WIRE_OBSERVATION_CASES } from "./tests/lifecycle-wire-observation.ts";
export { OWNER_ENDING_CASES } from "./tests/owner-lifecycle-ending.ts";
export { QUERY_SURFACE_CASES } from "./tests/query-surface.ts";
export { RESOURCE_CASES } from "./tests/resource-family.ts";
export { SELECTION_RESOLUTION_CASES } from "./tests/selection-resolution.ts";
export { TOKEN_LIFECYCLE_CASES, TOKEN_LIFECYCLE_EVIDENCE_GAPS } from "./tests/token-family.ts";
export type { DisposableTarget } from "./harness/adapter.ts";
// ---- The suite's own observers ---------------------------------------------------------------------
// A product's target module that still runs the old adapter flow calls these in place of capturing the same
// evidence in its own code (adapter contract round 5, section 2.3).
export type { ObserverContext } from "./harness/observers/context.ts";
export { observeBlobRange } from "./harness/observers/blob-range.ts";
export { observeSessionComparison } from "./harness/observers/session-comparison.ts";
