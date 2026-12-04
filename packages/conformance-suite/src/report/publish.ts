// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The one path from an assessment to a reader. Every signed statement is screened first, so
// a statement shows only after its signature, scope, subject and freshness check out, and a
// refused one shows with its reason. A statement never changes an outcome or the exit code.

import type { AttestationContext, AttestedStatement } from "./attestation.ts";
import { screenAttestations } from "./attestation.ts";
import type { AssessmentReport } from "./result.ts";

/** Screen `statements` against `report`. The result carries accepted statements, refusals and closed slots. */
export function screenAssessment(
  report: AssessmentReport,
  statements: readonly AttestedStatement[],
  context: AttestationContext
): AssessmentReport {
  const screened = screenAttestations(report, statements, context);
  const closed = new Set(screened.slots.map(({ requirementId }) => requirementId));
  return {
    ...screened.report,
    counts: { ...report.counts, attested: report.records.filter(({ record }) => closed.has(record.id)).length },
    // A statement accepted for some slots still shows why it could not close the others.
    refused: [
      ...screened.refused,
      ...screened.accepted.flatMap(({ statement, refusedSlots }) =>
        refusedSlots.length > 0 ? [{ statement, refusals: refusedSlots }] : []
      ),
    ],
    slots: screened.slots,
  };
}
