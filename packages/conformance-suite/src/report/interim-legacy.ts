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
  AssertionPlanItem,
  AssertionResult,
  CaseVerdictForRecord,
  DecidedAssertionOutcome,
  TypedCaseVerdict,
} from "./result.ts";
import type { Reason } from "./verdict.ts";
import { keyOf, kindOf, ownerOf } from "./verdict.ts";

/** Whose action the old report named for a result that decided nothing. The legacy report only. */
export type LegacyCause = "suite" | "target";

/**
 * A family-case outcome in the old report vocabulary, which `interimLegacyOutcome` projects to. It is the only place
 * `not-verified` is still a value as a case outcome, until the legacy report moves (step A8).
 */
export type LegacyAssertionOutcome =
  | DecidedAssertionOutcome
  | (Pick<DecidedAssertionOutcome, "accountModel" | "configurationDigest" | "provenanceNote" | "wireTraceSource"> & {
      readonly outcome: "not-verified";
      readonly missingInput: string;
      /** The assertion whose failure or absence prevents this one from being judged. */
      readonly blockedBy?: string;
      /** Who must act. Absent means `target`. */
      readonly cause?: LegacyCause;
    });

export type LegacyAssertionResult = Pick<AssertionPlanItem, "caseId"> & LegacyAssertionOutcome;

/** A record's outcome in the old report vocabulary (the legacy report and `requirements.json` read it). */
export type RecordOutcome =
  | "pass"
  | "fail"
  | "not-applicable"
  | "not-verified"
  | "not-tested"
  | "optional"
  | "other-party";

/** Who must act, as the old `cause` says it. The programme's errata and the developer's work both read `target`. */
export const legacyCauseOf = (code: Reason["code"]): LegacyCause => (ownerOf(code) === "suite" ? "suite" : "target");

function legacyReasonText({ code, text }: Reason): string {
  const detail = redactCredentials(text);
  return ownerOf(code) === "programme" ? `Programme: errata pending; no product action. ${detail}` : detail;
}

/** What an undecided reason reads as in the old vocabulary: a missing input, the owner as cause, the blocker. */
export function legacyUndecided(reason: Reason): {
  readonly blockedBy?: string;
  readonly cause: LegacyCause;
  readonly missingInput: string;
} {
  const { code } = reason;
  const blocker = kindOf(code) === "blocked-by" ? keyOf(code) : undefined;
  return { missingInput: legacyReasonText(reason), cause: legacyCauseOf(code), ...(blocker && { blockedBy: blocker }) };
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
  const detail = legacyReasonText(verdict.reason);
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
  readonly cause?: LegacyCause;
  readonly missingInputs: readonly string[];
  readonly outcome: RecordOutcome;
  /** Human-safe reason a record is not judged, or why it carries a programme note. */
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
      if (result.reasons.length === 0) {
        throw new Error("A record without Pass needs at least one reason.");
      }
      if (result.verdict === "warning") {
        const erratum = result.reasons.find(({ code }) => kindOf(code) === "pending-errata");
        if (erratum) {
          // The legacy record vocabulary has no warning. Do not turn a programme erratum into a product failure.
          return { outcome: "optional", missingInputs: [], reason: legacyReasonText(erratum) };
        }
      }
      if (result.verdict === "fail" || result.verdict === "warning") {
        return { outcome: "fail", missingInputs: [] };
      }
      // The legacy enum has no programme cause: pick suite, then programme, then developer.
      const primary = ["suite", "programme", "developer"]
        .map((owner) => result.reasons.find(({ code }) => ownerOf(code) === owner))
        .find((relevant) => relevant !== undefined);
      const blockedBy = result.reasons.flatMap(({ code }) =>
        kindOf(code) === "blocked-by" ? (keyOf(code) ?? []) : []
      );
      return {
        outcome: "not-verified",
        cause: primary ? legacyCauseOf(primary.code) : "suite",
        missingInputs: result.reasons.map(legacyReasonText),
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
          return { outcome: "not-tested", missingInputs: [], reason: redactCredentials(result.text) };
        case "permission":
          return { outcome: "optional", missingInputs: [], reason: redactCredentials(result.text) };
        default:
          return { outcome: "not-verified", cause: "suite", missingInputs: [redactCredentials(result.text)] };
      }
    default:
      throw new Error("Unknown record state.");
  }
}
