// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import { assessmentFindings } from "./assessment-verdicts.ts";
import type { DocumentInspection } from "./finding.ts";
import { inspection, parseDocument } from "./finding.ts";

export { REPORT_VERDICT_RULES } from "./assessment-verdicts.ts";

/** Evaluate consistency findings on the published V3 assessment. */
export function inspectReportVerdicts(bytes: Uint8Array): DocumentInspection {
  const findings = assessmentFindings(parseDocument(bytes));
  return inspection("conformance-report-publisher", "report-verdicts", bytes, findings);
}
