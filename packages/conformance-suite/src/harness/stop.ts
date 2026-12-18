// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How a case stops without a verdict on the product: the typed stop and the helpers that throw it. This module is a
// leaf, so the HTTP layer and the product-answer module can both use it without importing one another.

import type { AssertionEvidence, AssertionOutcome, BlockingViolation, Evidence } from "../report/result.ts";
import type { NeedCode, Reason } from "../report/verdict.ts";
import { INPUT, parseReasonCode, reason } from "../report/verdict.ts";

/** The outcomes a case reaches when it stops. */
export type StopOutcome = Extract<AssertionOutcome, { outcome: "not-run" | "inconclusive" | "error" }>;

/** Thrown by a case, a kit helper or an adapter when the case cannot reach a verdict. Carries its typed outcome. */
export class CaseStop extends Error {
  readonly outcome: StopOutcome;
  /** The HTTP exchange that broke off or showed the violation. The legacy report keeps it as the case's evidence. */
  readonly exchange?: Evidence;

  constructor(outcome: StopOutcome, options?: ErrorOptions & { readonly exchange?: Evidence }) {
    super(outcome.reason.text, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "CaseStop";
    this.outcome = outcome;
    if (options?.exchange) {
      this.exchange = options.exchange;
    }
  }
}

/** A missing prerequisite is never an Error or a rerun. The caller supplies its stable suite-owned key. */
export function missingPrerequisite(need: Reason<NeedCode>) {
  return { outcome: "not-run" as const, reason: need };
}

/** The named observation or capability a non-decision did not establish. */
export function decisionInput(operation: string, status: number): string {
  if (status === 501) {
    return INPUT.capability(operation);
  }
  return status === 505 ? "supported-http-version" : `decision:${operation}`;
}

/** Receipts, not reason-text guesses, decide when another attempt could settle the same question. */
export function unresolvedDecision(
  receipt: { readonly status?: number; readonly code?: string },
  need: Reason<NeedCode>,
  retry: string,
  evidence?: readonly AssertionEvidence[]
): StopOutcome {
  const observed = evidence === undefined ? {} : { evidence };
  const { status, code } = receipt;
  if (
    status === 0 ||
    status === 408 ||
    status === 429 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    code === "temporarily_unavailable" ||
    code === "server_error"
  ) {
    return { outcome: "inconclusive", reason: reason.rerun(retry), ...observed };
  }
  return { ...missingPrerequisite(need), ...observed };
}

/** The one way to build a stop. `throw stop.control("owner-review.approve", "...")`. */
export const stop = {
  control: (op: string, text: string, cause?: unknown) =>
    new CaseStop(missingPrerequisite(reason.control(op, text)), cause === undefined ? undefined : { cause }),
  input: (name: string, text: string, cause?: unknown) =>
    new CaseStop(missingPrerequisite(reason.input(name, text)), cause === undefined ? undefined : { cause }),
  fixture: (name: string, text: string, cause?: unknown) =>
    new CaseStop(
      missingPrerequisite(reason.fixture(name, text)),
      cause === undefined ? undefined : { cause }
    ),
  rerun: (text: string, evidence?: readonly AssertionEvidence[], cause?: unknown) =>
    new CaseStop(
      { outcome: "inconclusive", reason: reason.rerun(text), ...(evidence && { evidence }) },
      cause === undefined ? undefined : { cause }
    ),
  /** An exchange broke off after the status and headers arrived. The partial exchange is kept. */
  incomplete: (text: string, exchange: Evidence, cause?: unknown) =>
    new CaseStop(
      {
        outcome: "inconclusive",
        reason: reason.rerun(text),
        evidence: [
          {
            source: "HTTP exchange",
            observation: `The answer was HTTP ${exchange.response.status} and did not finish.`,
          },
        ],
      },
      { exchange, ...(cause !== undefined && { cause }) }
    ),
  /** The case set up a precondition another record owns, and observed that duty violated. */
  blockedBy: (violation: BlockingViolation, text: string, exchange?: Evidence) =>
    parseReasonCode(`blocked-by:${violation.recordId}`)
      ? new CaseStop(
          { outcome: "not-run", reason: reason.blockedBy(violation.recordId, text), violation },
          exchange && { exchange }
        )
      : new CaseStop({ outcome: "error", reason: reason.suiteError("The blocking record ID is malformed.") }),
  adapterError: (text: string, cause?: unknown) =>
    new CaseStop({ outcome: "error", reason: reason.adapterError(text) }, cause === undefined ? undefined : { cause }),
  suiteError: (text: string, cause?: unknown) =>
    new CaseStop({ outcome: "error", reason: reason.suiteError(text) }, cause === undefined ? undefined : { cause }),
};

/** A value the case needs. Absent means the adapter has not bound the operation, or the run lacks the input. */
export function needed<T>(value: T | null | undefined, need: Reason<NeedCode>): T {
  if (value === null || value === undefined) {
    throw new CaseStop(missingPrerequisite(need));
  }
  return value;
}

/**
 * A condition the case needs to hold. `false` is the absence here, because the argument is a test the case could not
 * make (`a && b`, a comparison), not a value the product returned. `needed` keeps `false` as a present value.
 */
export function established<T>(value: T | null | undefined | false, need: Reason<NeedCode>): T {
  if (value === null || value === undefined || value === false) {
    throw new CaseStop(missingPrerequisite(need));
  }
  return value;
}
