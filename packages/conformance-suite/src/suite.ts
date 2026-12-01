// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The suite: the set of cases, and the run that turns a target into a report.

import type { TargetAdapter } from "./harness/adapter.ts";
import type { ConformanceCase } from "./harness/runner.ts";
import { makeContext, runCases } from "./harness/runner.ts";
import type { ConformanceReport } from "./report/result.ts";
import { assertCaseScope, buildReport, validateTargetRoles } from "./report/result.ts";
import type { ReviewEvidenceInput } from "./report/review-evidence.ts";
import { DEFAULT_SPEC_VERSION } from "./requirements/matrix.ts";
import { AUTHORIZATION_SERVER_CASES } from "./tests/authorization-server.ts";
import { CLIENT_CASES } from "./tests/client.ts";
import { CLIENT_IDENTITY_CASES } from "./tests/client-identity.ts";
import { CONSENT_ARTIFACT_CASES } from "./tests/consent-artifact.ts";
import { DECLARATION_TRUST_CASES } from "./tests/declaration-trust.ts";
import { DECLARATION_VALIDITY_CASES } from "./tests/declaration-validity.ts";
import { GRANT_INTEGRITY_CASES } from "./tests/grant-integrity.ts";
import { GRANT_LIFECYCLE_CASES } from "./tests/grant-lifecycle.ts";
import { HELD_DATA_CASES } from "./tests/held-data.ts";
import { HELD_DATA_RECONCILIATION_CASES } from "./tests/held-data-reconciliation.ts";
import { INDEPENDENT_RECIPIENT_CASES } from "./tests/independent-recipient.ts";
import { LIFECYCLE_DURABILITY_CASES } from "./tests/lifecycle-durability.ts";
import { LIFECYCLE_ISSUANCE_CASES } from "./tests/lifecycle-issuance.ts";
import { LIFECYCLE_REVOCATION_CASES } from "./tests/lifecycle-revocation.ts";
import { LIFECYCLE_RETENTION_REPORT_CASES } from "./tests/lifecycle-retention-reports.ts";
import { MULTI_INSTANCE_CASES } from "./tests/multi-instance.ts";
import { QUERY_SURFACE_CASES } from "./tests/query-surface.ts";
import { RESOURCE_SERVER_CASES } from "./tests/resource-server.ts";
import { SELECTION_VALIDATION_CASES } from "./tests/selection-validation.ts";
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
  ...AUTHORIZATION_SERVER_CASES,
  ...GRANT_LIFECYCLE_CASES,
  ...LIFECYCLE_DURABILITY_CASES,
  ...LIFECYCLE_ISSUANCE_CASES,
  ...LIFECYCLE_REVOCATION_CASES,
  ...LIFECYCLE_RETENTION_REPORT_CASES,
  ...GRANT_INTEGRITY_CASES,
  ...SELECTION_VALIDATION_CASES,
  ...VIEW_CASES,
  ...CLIENT_IDENTITY_CASES,
  ...CONSENT_ARTIFACT_CASES,
  ...DECLARATION_TRUST_CASES,
  ...DECLARATION_VALIDITY_CASES,
  ...QUERY_SURFACE_CASES,
  ...MULTI_INSTANCE_CASES,
  ...CLIENT_CASES,
  ...HELD_DATA_CASES,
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

/**
 * Run only the target's claimed roles. SOURCE_DATE_EPOCH fixes run timestamps;
 * observed HTTP exchanges, elapsed durations and deployment state may still vary.
 */
export async function runSuite(
  adapter: TargetAdapter,
  cases: readonly ConformanceCase[] = ALL_CASES,
  options: { readonly reviewEvidence?: ReviewEvidenceInput } = {}
): Promise<ConformanceReport> {
  const roles = [...validateTargetRoles(adapter.roles)];
  const scopedCases = cases.filter((testCase) => roles.includes(assertCaseScope(testCase)));
  const sourceDateEpoch = process.env.SOURCE_DATE_EPOCH;
  const fixedTime = sourceDateEpoch ? new Date(Number(sourceDateEpoch) * 1000).toISOString() : undefined;
  const startedAt = fixedTime ?? new Date().toISOString();

  try {
    const { streams } = await adapter.setup();
    const context = makeContext(adapter, streams);
    const client = roles.includes("client") ? adapter.clientUnderTest : undefined;
    const results = await runCases(scopedCases, client ? { ...context, client } : context);
    return buildReport({
      suite: SUITE,
      specVersion: DEFAULT_SPEC_VERSION,
      target: {
        id: adapter.targetId,
        version: adapter.targetVersion,
        baseUrl: adapter.baseUrl,
        roles,
      },
      ...(options.reviewEvidence ? { reviewEvidence: options.reviewEvidence } : {}),
      ...(adapter.processingSupport ? { processingSupport: adapter.processingSupport } : {}),
      plannedSection9Assertions: ALL_CASES.flatMap((testCase) =>
        testCase.observation && roles.includes(assertCaseScope(testCase))
          ? [{ caseId: testCase.caseId, kind: testCase.observation.kind }]
          : []
      ),
      run: {
        startedAt,
        finishedAt: fixedTime ?? new Date().toISOString(),
        timestampsFixed: fixedTime !== undefined,
      },
      cases: results,
    });
  } finally {
    await adapter.teardown();
  }
}
