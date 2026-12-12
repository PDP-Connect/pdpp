// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";

/**
 * An observed pass whose clause also has a part no exchange on this deployment can show: the case keeps the pass as it was
 * measured and leaves the record Not run for the part only the implementer can state (a statement slot). A failure, or an
 * outcome that was never a pass, is returned as it was.
 */
export function withStatementPart(outcome: AssertionOutcome, statementPart: string): AssertionOutcome {
  return outcome.outcome === "pass"
    ? {
        outcome: "not-run" as const,
        reason: reason.input(INPUT.statementList, statementPart),
        evidence: outcome.evidence,
        observedPass: true as const,
      }
    : outcome;
}
