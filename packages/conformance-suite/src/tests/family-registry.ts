// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyAdapters } from "../harness/family.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { familyPlanItems } from "../harness/runner.ts";
import type { AssertionPlanItem } from "../report/result.ts";
import { SOURCE_ARTIFACT_CASES } from "../source/family.ts";
import { AUTHORIZATION_CASES, LIFECYCLE_DISCOVERY_CASE } from "./authorization-family.ts";
import { HOSTED_C9_CASES } from "./held-data-family-held.ts";
import { HELD_DATA_FAMILY_CASES } from "./held-data-family.ts";
import { HOSTED_CLIENT_PROTOCOL_CASES } from "./hosted-client-protocol.ts";
import { OBSERVED_CLIENT_CONSENT_CASES } from "./observed-client-consent.ts";
import { OBSERVED_CLIENT_PROOF_CASES } from "./observed-client-proof.ts";
import { OWNER_DIRECT_READ_CASES } from "./owner-direct-reads.ts";
import { OWNER_LIFECYCLE_AUTHORITY_CASES } from "./owner-lifecycle-authority.ts";
import { OWNER_DURABILITY_CASES } from "./owner-lifecycle-durability.ts";
import { OWNER_ENDING_CASES } from "./owner-lifecycle-ending.ts";
import { OWNER_INSTRUCTION_CASES } from "./owner-lifecycle-instructions.ts";
import { OWNER_PACKAGE_CASES } from "./owner-lifecycle-package.ts";
import { OWNER_RESTORE_CASES } from "./owner-lifecycle-restore.ts";
import { OWNER_REPORT_CASES } from "./owner-lifecycle-reports.ts";
import { OWNER_PROCESSING_CASES } from "./owner-processing-lifecycle.ts";
import { RESOURCE_CASES } from "./resource-family.ts";
import { APPEND_ONLY_CONFLICT_CASE } from "./resource-family-append-only-conflict.ts";
import { AUTHENTICATED_SCOPE_CASES } from "./resource-family-authenticated-scope.ts";
import { CAPTURED_BLOB_DELIVERY_CASES } from "./resource-family-captured-blob-delivery.ts";
import { DECLARATION_REVISION_CASE } from "./resource-family-declaration-revision.ts";
import { EVIDENCE_PROFILE_SHAPE_CASE } from "./resource-family-evidence.ts";
import { PROFILE_EVIDENCE_CASE, PROFILE_EVIDENCE_CONDITIONS_CASE } from "./resource-family-evidence-profile.ts";
import { FAILURE_PROBE_CASES } from "./resource-family-failure-probes.ts";
import {
  CACHED_INTROSPECTION_RESTORE_CASE,
  OWNER_BINDING_LIST_CASE,
  PRE_LOCK_READER_CASE,
  SEPARATED_HANDLE_CASE,
} from "./resource-family-introspection.ts";
import { LOOKUP_BOUNDARY_CASES, canonicalResourceLookupCases } from "./resource-lookup-boundaries.ts";
import { OWNER_FILTER_CASE } from "./resource-family-owner-filter.ts";
import { OWNER_QUERY_CASES } from "./resource-family-owner-query.ts";
import { PRODUCER_CASES } from "./resource-family-producer.ts";
import { RECORD_READ_CASES } from "./resource-family-record-reads.ts";
import {
  HELD_REVOCATION_RESPONSE_CASE,
  RESOURCE_GRANT_METADATA_CASES,
  SEPARATED_RESOURCE_CASES,
} from "./resource-family-separated.ts";
import { STORAGE_DECISION_CASES } from "./resource-family-storage-decisions.ts";
import { OBSERVED_SOURCE_SNAPSHOT_CASES } from "./source-observed-snapshots.ts";
import { PROVIDER_NATIVE_SOURCE_CASES } from "./source-provider-native.ts";
import { RESERVED_SOURCE_NAME_CASES } from "./source-reserved-names.ts";
import { withTargetInputs } from "./target-inputs.ts";
import { NOTEST_N2_01_CASES } from "./notest-n2-01-1211.ts";
import { NOTEST_N2_02_CASES } from "./notest-n2-02-1211.ts";
import { NOTEST_N2_05_CASES } from "./notest-n2-05-1211.ts";
import { NOTEST_VAC_04_CASES } from "./notest-vac-04-1211.ts";
import { TOKEN_LIFECYCLE_CASES } from "./token-family.ts";
import { V1_10_SOURCE_ARTIFACT_CASES } from "./v1-10-migrate-sourceartifacts.ts";
import { OWNER_QUOTA_MOVABLE_CLOCK_CASES } from "./owner-quota-movable-clock.ts";

/**
 * Every registered family's cases. A family joins the assessment plan by adding
 * its case list here; a family the target does not supply still plans its cases,
 * and each reports the missing family adapter as a named input.
 */
export const FAMILY_CASES: { readonly [Kind in keyof FamilyAdapters]?: readonly FamilyCase<Kind>[] } = {
  authorization: [
    ...AUTHORIZATION_CASES.filter(({ caseId }) => caseId !== LIFECYCLE_DISCOVERY_CASE.caseId),
    ...NOTEST_N2_01_CASES,
    ...NOTEST_VAC_04_CASES,
  ],
  authorizationDiscovery: [LIFECYCLE_DISCOVERY_CASE],
  heldData: [
    ...HELD_DATA_FAMILY_CASES.map((stored) => HOSTED_C9_CASES.find(({ caseId }) => caseId === stored.caseId) ?? stored),
    ...HOSTED_CLIENT_PROTOCOL_CASES,
    ...OBSERVED_CLIENT_CONSENT_CASES,
    ...OBSERVED_CLIENT_PROOF_CASES,
  ],
  resources: [
    ...canonicalResourceLookupCases(RESOURCE_CASES),
    ...LOOKUP_BOUNDARY_CASES,
    // The legacy live delayed-redirect probe remains a stand-in check, not admissible evidence for RS-18e.
    ...RECORD_READ_CASES.filter(({ requirements }) => !requirements.some(({ id }) => id === "RS-18e")),
    ...OWNER_QUERY_CASES,
    OWNER_FILTER_CASE,
    ...PRODUCER_CASES,
    DECLARATION_REVISION_CASE,
    EVIDENCE_PROFILE_SHAPE_CASE,
    APPEND_ONLY_CONFLICT_CASE,
    SEPARATED_HANDLE_CASE,
    CACHED_INTROSPECTION_RESTORE_CASE,
    OWNER_BINDING_LIST_CASE,
    PRE_LOCK_READER_CASE,
    PROFILE_EVIDENCE_CASE,
    PROFILE_EVIDENCE_CONDITIONS_CASE,
    ...SEPARATED_RESOURCE_CASES,
    ...AUTHENTICATED_SCOPE_CASES,
    HELD_REVOCATION_RESPONSE_CASE,
    ...RESOURCE_GRANT_METADATA_CASES,
    ...FAILURE_PROBE_CASES,
    ...STORAGE_DECISION_CASES,
    ...CAPTURED_BLOB_DELIVERY_CASES,
    ...NOTEST_N2_05_CASES,
  ],
  sourceArtifacts: [
    ...SOURCE_ARTIFACT_CASES,
    ...OBSERVED_SOURCE_SNAPSHOT_CASES,
    ...V1_10_SOURCE_ARTIFACT_CASES,
    ...PROVIDER_NATIVE_SOURCE_CASES,
    ...RESERVED_SOURCE_NAME_CASES,
  ],
  tokens: [
    ...TOKEN_LIFECYCLE_CASES,
    ...OWNER_ENDING_CASES,
    ...OWNER_LIFECYCLE_AUTHORITY_CASES,
    ...OWNER_DIRECT_READ_CASES,
    ...OWNER_PROCESSING_CASES,
    ...OWNER_INSTRUCTION_CASES,
    ...OWNER_REPORT_CASES,
    ...OWNER_PACKAGE_CASES,
    ...OWNER_RESTORE_CASES,
    ...OWNER_DURABILITY_CASES,
    ...NOTEST_N2_02_CASES,
    ...OWNER_QUOTA_MOVABLE_CLOCK_CASES,
  ],
};

/**
 * The families' cases as one list. A case listed twice, in one family or two, would be planned and run
 * twice and counted twice in the report, so the registry refuses it instead of repeating it.
 */
export function flattenFamilyCases(
  families: {
    readonly [Kind in keyof FamilyAdapters]?: readonly FamilyCase<Kind>[];
  }
): readonly FamilyCase<keyof FamilyAdapters>[] {
  const cases = Object.values(families).flat() as readonly FamilyCase<keyof FamilyAdapters>[];
  const seen = new Set<string>();
  for (const { caseId } of cases) {
    if (seen.has(caseId)) {
      throw new Error(`Case ${caseId} is registered more than once.`);
    }
    seen.add(caseId);
  }
  return cases;
}

/** Every registered case, once. A case that cites several records is still one case to run. */
export function registeredFamilyCaseList(): readonly FamilyCase<keyof FamilyAdapters>[] {
  return flattenFamilyCases(FAMILY_CASES).map(withTargetInputs);
}

/**
 * Cases that confirm a measurement the plan already holds by another case, so slow that a run takes them only when it
 * asks for them: the plan lists one only when a group names it or an earlier result for it is carried. Without that,
 * the record is judged on the other case alone, and a confirmation that did not run is not a suite error.
 * 7.21-21b: the real one-hour wait confirms the moved-clock case of the same record (owner-quota-movable-clock.ts),
 * which passes in every run in seconds. The real-wait case itself is unchanged and runs by its id.
 */
export const CONFIRMATION_ONLY_CASES: ReadonlySet<string> = new Set([
  "7.21-21b/lifecycle-query-quota-admits-one-per-client-and-grant",
]);

/** The plan's assertions: one per record each registered case cites. `asked` names the confirmation-only cases to plan. */
export function registeredFamilyCases(asked: ReadonlySet<string> = new Set()): readonly AssertionPlanItem[] {
  const scoped = new Set(HOSTED_CLIENT_PROTOCOL_CASES.map(({ caseId }) => caseId));
  // The C9 reporting assertions are evidence about the hosted relay. The stored-client
  // inventory keeps its original C9 assertions and independent reporting cases.
  const hostedC9 = new Set(HOSTED_C9_CASES.map(({ caseId }) => caseId));
  const relayRecords = new Set(["7.18-17", "7-1648-0"]);
  return registeredFamilyCaseList()
    .filter(({ caseId }) => !CONFIRMATION_ONLY_CASES.has(caseId) || asked.has(caseId))
    .flatMap((testCase) =>
      familyPlanItems(testCase).map((item) =>
        scoped.has(testCase.caseId) || (hostedC9.has(testCase.caseId) && relayRecords.has(item.requirement.id))
          ? { ...item, hostedClientOnly: true }
          : item
      )
    );
}
