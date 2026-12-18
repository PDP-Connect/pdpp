// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import type { AssertionOutcome } from "../report/result.ts";
import { INPUT, reason } from "../report/verdict.ts";

/**
 * A record whose observable part this case checks and passes, and whose remainder only the implementer can state. The
 * observed pass stays as measured and is marked `observedPass`, so a signed statement may close the remainder and
 * nothing else; a failure or any other outcome stands unchanged.
 */
export function statementResidue(outcome: AssertionOutcome, remainder: string): AssertionOutcome {
  return outcome.outcome === "pass"
    ? {
        outcome: "not-run",
        reason: reason.input(INPUT.statementList, remainder),
        evidence: outcome.evidence,
        observedPass: true,
      }
    : outcome;
}
