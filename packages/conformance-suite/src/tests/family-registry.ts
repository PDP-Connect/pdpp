// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { FamilyAdapters } from "../harness/family.ts";
import type { FamilyCase } from "../harness/runner.ts";
import { familyPlanItems } from "../harness/runner.ts";
import { PUBLISHER_DOCUMENT_CASES } from "../publisher/cases.ts";
import type { AssertionPlanItem } from "../report/result.ts";
import { SOURCE_ARTIFACT_CASES } from "../source/family.ts";
import { AUTHORIZATION_CASES } from "./authorization-family.ts";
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
import { DECLARATION_REVISION_CASE } from "./resource-family-declaration-revision.ts";
import { EVIDENCE_PROFILE_SHAPE_CASE } from "./resource-family-evidence.ts";
import { PROFILE_EVIDENCE_CASE } from "./resource-family-evidence-profile.ts";
import { FAILURE_PROBE_CASES } from "./resource-family-failure-probes.ts";
import {
  CACHED_INTROSPECTION_RESTORE_CASE,
  OWNER_BINDING_LIST_CASE,
  PRE_LOCK_READER_CASE,
  SEPARATED_HANDLE_CASE,
} from "./resource-family-introspection.ts";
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
  authorization: [...AUTHORIZATION_CASES, ...NOTEST_VAC_04_CASES],
  heldData: [
    ...HELD_DATA_FAMILY_CASES,
    ...HOSTED_CLIENT_PROTOCOL_CASES,
    ...OBSERVED_CLIENT_CONSENT_CASES,
    ...OBSERVED_CLIENT_PROOF_CASES,
  ],
  publisherDocuments: PUBLISHER_DOCUMENT_CASES,
  resources: [
    ...RESOURCE_CASES,
    ...RECORD_READ_CASES,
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
    ...SEPARATED_RESOURCE_CASES,
    ...AUTHENTICATED_SCOPE_CASES,
    HELD_REVOCATION_RESPONSE_CASE,
    ...RESOURCE_GRANT_METADATA_CASES,
    ...FAILURE_PROBE_CASES,
    ...STORAGE_DECISION_CASES,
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

/**
 * Cases registered as evidence only: the plan never lists them, so they decide no record and an assessed run does not run them. The moved-clock quota case jumps wall time inside the product
 * process to skip a retry wait, which is a clock jump on a wait premise and no isolated control; 7.21-21b closes
 * only by the real one-hour wait.
 */
const SUPPORTING_ONLY_CASES: ReadonlySet<string> = new Set(["7.21-21b/lifecycle-query-quota-holds-under-movable-clock"]);

/** Every registered case, once. A case that cites several records is still one case to run. */
export function registeredFamilyCaseList(): readonly FamilyCase<keyof FamilyAdapters>[] {
  return flattenFamilyCases(FAMILY_CASES).map(withTargetInputs);
}

/** The plan's assertions: one per record each registered case cites. */
export function registeredFamilyCases(): readonly AssertionPlanItem[] {
  const scoped = new Set(HOSTED_CLIENT_PROTOCOL_CASES.map(({ caseId }) => caseId));
  return registeredFamilyCaseList().flatMap((testCase) =>
    familyPlanItems(testCase).map((item) => ({
      ...item,
      ...(scoped.has(testCase.caseId) && { hostedClientOnly: true as const }),
      ...(SUPPORTING_ONLY_CASES.has(testCase.caseId) && { supportingOnly: true as const }),
    }))
  );
}
