// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// TEMPORARY. While the call sites move to typed reasons (NORMS v3 Rule 4), every outcome that enters a report builder
// is projected back to the strings the readers know: a stopped case reads `not-verified` with the reason's text as
// its missing input and the reason's owner as its cause. Nothing a reader sees changes. The record-layer commit makes
// the writers emit the new records and the legacy-report commit deletes this file.

import { redactCredentials } from "../harness/adapter.ts";
import type { RecordResult } from "./record-result.ts";
import type {
  AssertionResult,
  CaseVerdictForRecord,
  LegacyAssertionResult,
  NotVerifiedCause,
  RecordOutcome,
  TypedCaseVerdict,
} from "./result.ts";
import type { Reason } from "./verdict.ts";
import { keyOf, kindOf, ownerOf } from "./verdict.ts";

/** Who must act, as the old `cause` says it. The programme's errata and the developer's work both read `target`. */
export const legacyCauseOf = (code: Reason["code"]): NotVerifiedCause =>
  ownerOf(code) === "suite" ? "suite" : "target";

/** What an undecided reason reads as in the old vocabulary: a missing input, the owner as cause, the blocker. */
export function legacyUndecided({ code, text }: Reason): {
  readonly blockedBy?: string;
  readonly cause: NotVerifiedCause;
  readonly missingInput: string;
} {
  const blocker = kindOf(code) === "blocked-by" ? keyOf(code) : undefined;
  return { missingInput: text, cause: legacyCauseOf(code), ...(blocker && { blockedBy: blocker }) };
}

/** A case result with the typed stop outcomes projected to `not-verified`. Every other outcome passes through. */
export function interimLegacyOutcome(result: AssertionResult): LegacyAssertionResult {
  switch (result.outcome) {
    case "inconclusive":
    case "not-run":
    case "error": {
      const { accountModel, wireTraceSource } = result;
      return {
        ...(accountModel && { accountModel }),
        ...(wireTraceSource && { wireTraceSource }),
        caseId: result.caseId,
        outcome: "not-verified",
        ...legacyUndecided(result.reason),
      };
    }
    default:
      return result;
  }
}

/** A legacy case's typed outcome as the old report reads it: a Warning is an advisory, every undecided outcome not-verified. */
export function interimLegacyCaseVerdict(verdict: TypedCaseVerdict): CaseVerdictForRecord {
  const detail = redactCredentials(verdict.reason.text);
  const evidence = verdict.evidence ? { evidence: verdict.evidence } : {};
  if (verdict.outcome === "warning") {
    return { outcome: "advisory", detail, ...evidence };
  }
  const { blockedBy, cause } = legacyUndecided(verdict.reason);
  return { outcome: "not-verified", detail, ...evidence, ...(blockedBy && { blockedBy }), cause };
}

/** The fields of a legacy record that the new record states replace. */
export interface LegacyRecordOutcome {
  readonly blockedBy?: readonly string[];
  readonly cause?: NotVerifiedCause;
  readonly missingInputs: readonly string[];
  readonly outcome: RecordOutcome;
  /** For `not-tested` and `optional`: why the record is not judged. */
  readonly reason?: string;
}

/**
 * One record in the old vocabulary. A Warning reads `fail`: the old report called a failed SHOULD a failure and kept
 * it out of the exit code by level, which is what a Warning does now. A record Uncovered for want of a case reads
 * Not verified by the suite, as it did.
 */
export function interimLegacyRecord(result: RecordResult): LegacyRecordOutcome {
  switch (result.state) {
    case "selected": {
      if (result.verdict === "pass") {
        return { outcome: "pass", missingInputs: [] };
      }
      if (result.verdict === "fail" || result.verdict === "warning") {
        return { outcome: "fail", missingInputs: [] };
      }
      const [first] = result.reasons;
      const blockedBy = result.reasons.flatMap(({ code }) =>
        kindOf(code) === "blocked-by" ? (keyOf(code) ?? []) : []
      );
      return {
        outcome: "not-verified",
        cause: first ? legacyCauseOf(first.code) : "suite",
        missingInputs: result.reasons.map(({ text }) => text),
        ...(blockedBy.length > 0 && { blockedBy }),
      };
    }
    case "not-applicable":
      return {
        outcome: result.basis.code === "role:data-holder" ? "other-party" : "not-applicable",
        missingInputs: [],
      };
    case "uncovered":
      switch (result.why) {
        case "no-duty":
          return { outcome: "not-tested", missingInputs: [], reason: result.text };
        case "permission":
          return { outcome: "optional", missingInputs: [], reason: result.text };
        default:
          return { outcome: "not-verified", cause: "suite", missingInputs: [result.text] };
      }
    default:
      throw new Error("Unknown record state.");
  }
}
