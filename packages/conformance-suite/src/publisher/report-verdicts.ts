// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { ClaimedRoleScope } from "../report/record-result.ts";
import { assessmentFindings } from "./assessment-verdicts.ts";
import type { DocumentInspection } from "./finding.ts";
import { inspection, parseDocument } from "./finding.ts";
import { assessmentRoleExclusions, type PublisherRoleExclusion } from "./report-scope.ts";

export { REPORT_VERDICT_RULES } from "./assessment-verdicts.ts";

/** Evaluate consistency findings on the published V3 assessment. */
export function inspectReportVerdicts(
  bytes: Uint8Array,
  claimedRoleScope?: ClaimedRoleScope
): DocumentInspection & { readonly roleExclusions: Readonly<Record<string, PublisherRoleExclusion>> } {
  const assessment = parseDocument(bytes);
  return {
    ...inspection("conformance-report-publisher", "report-verdicts", bytes, assessmentFindings(assessment)),
    roleExclusions: assessmentRoleExclusions(assessment, claimedRoleScope),
  };
}
