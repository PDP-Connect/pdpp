// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Release gate (conformance programme Rule 9): a suite release is final only when no in-scope record is undecided
// for a reason the suite owns. This reads one assessment and lists every such record with the reason. It decides no
// verdict and changes no result; the report-only command in scripts/release-gate.ts prints the list.

import type { AssessmentReport } from "./result.ts";

/**
 * Why the suite, not the product, owns an undecided record.
 * - `suite-gap`: the suite has no case for the record, or its harness failed on it.
 * - `suite-fixture`: a self-test record that waits on an input the stand-in target should have supplied. The self-test
 *   target is the suite's own, so any input it lacks is the suite's to provide.
 * - `pending-decision`: the record is known to need a suite decision before its result means anything (a split).
 */
export type SuiteOwnedReason = "suite-gap" | "suite-fixture" | "pending-decision";

/** Records whose Core text bundles an unconditional clause with a conditional one (PICS-core-check, the C rows). */
export const PENDING_SUITE_DECISIONS: Readonly<Record<string, string>> = {
  "6.5-4":
    "Core 1083 is a SHOULD with no stated condition on its own line; decide the condition or leave it unconditional.",
  "AS-29c": "Split: the pairwise `sub` clause is unconditional, the grantor clause needs representative approval.",
  "RS-11b": "Split: cursor binding to a contract is conditional, enforcement independent of the contract is not.",
  "RS-23d":
    "Split: instance_id in tombstones, cursors and single reads is observable with one instance; the (instance, key) tie-break is not.",
  "RS-27b": "Split: the broad-read-scope clause is unconditional, the action clauses need provider actions.",
};

export interface SuiteOwnedGap {
  readonly detail: string;
  readonly level: string;
  readonly outcome: string;
  readonly reason: SuiteOwnedReason;
  readonly recordId: string;
}

export interface ReleaseGateOptions {
  /** True when the assessment is of the suite's own stand-in target, not a product. */
  readonly selfTest: boolean;
}

/** Every in-scope record of the assessment that is undecided for a reason the suite owns. */
export function suiteOwnedGaps(assessment: AssessmentReport, { selfTest }: ReleaseGateOptions): SuiteOwnedGap[] {
  const gaps: SuiteOwnedGap[] = [];
  for (const row of assessment.records) {
    const { id, level } = row.record;
    const base = { recordId: id, level, outcome: row.outcome };
    const pending = PENDING_SUITE_DECISIONS[id];
    if (pending) {
      gaps.push({ ...base, reason: "pending-decision", detail: pending });
      continue;
    }
    if (row.outcome !== "not-verified") {
      continue;
    }
    const detail = row.missingInputs.join("; ") || (row.reason ?? "no reason recorded");
    if (row.cause === "suite" || row.basis === "no-case") {
      gaps.push({ ...base, reason: "suite-gap", detail });
    } else if (selfTest && row.basis !== "signed-statement" && row.basis !== "stale-declaration") {
      gaps.push({ ...base, reason: "suite-fixture", detail });
    }
  }
  return gaps;
}

/** The gate passes only when the list is empty. */
export const releaseGatePasses = (gaps: readonly SuiteOwnedGap[]): boolean => gaps.length === 0;
