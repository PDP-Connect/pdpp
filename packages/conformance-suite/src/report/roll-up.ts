// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// How cases combine into a numbered item, a clause or a scenario assertion. The words are the six verdicts of NORMS v3
// Rule 4 plus Not applicable (a case outcome) and Uncovered (an item no case in this suite release decides). One
// severity order serves every roll-up, so the same cases cannot read differently in two places.

import type { Reason, Verdict } from "./verdict.ts";
import { reason, VERDICTS, verdictOf } from "./verdict.ts";

/** One case's outcome: a verdict, or Not applicable. */
export type Outcome = Verdict | "not-applicable";

/**
 * What an item rolls up to: an outcome, or `uncovered` for an item with no case. `uncovered` is a fact about the suite
 * release, not a verdict on the target, and it never reads as a pass.
 */
export type RollUp = Outcome | "uncovered";

/** A case outcome as a value: the six verdicts, or Not applicable. */
export const isOutcome = (value: unknown): value is Outcome =>
  value === "not-applicable" || (VERDICTS as readonly unknown[]).includes(value);

/** Fail > error > not-run > inconclusive > uncovered > warning > pass > not-applicable. A higher number wins a roll-up. */
export const ROLL_UP_SEVERITY: Readonly<Record<RollUp, number>> = {
  "not-applicable": 0,
  pass: 1,
  warning: 2,
  uncovered: 3,
  inconclusive: 4,
  "not-run": 5,
  error: 6,
  fail: 7,
};

/** The most severe of `values`, or `floor` when there are none. All Not applicable rolls up to Not applicable. */
export function worstRollUp(values: readonly RollUp[], floor: RollUp = "not-applicable"): RollUp {
  return values.reduce<RollUp>(
    (worst, value) => (ROLL_UP_SEVERITY[value] > ROLL_UP_SEVERITY[worst] ? value : worst),
    floor
  );
}

/** An outcome that decided nothing about the target: the item still needs something before it can read Pass or Fail. */
export const isUndecidedRollUp = (value: RollUp): boolean =>
  value === "inconclusive" || value === "not-run" || value === "error" || value === "uncovered";

/** Each reason once, worst verdict first. A Fail that also needs a control keeps both. */
export function sortedReasons(reasons: readonly Reason[]): readonly Reason[] {
  const seen = new Set<string>();
  const unique = reasons.filter(({ code, text }) => {
    const key = `${code}\u0000${text}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
  return unique.sort((a, b) => ROLL_UP_SEVERITY[verdictOf(b.code)] - ROLL_UP_SEVERITY[verdictOf(a.code)]);
}

/** The reason a failed case gives in a published roll-up: suite text only. The case's own detail can quote the target. */
export const caseViolation = (caseId: string, assertion?: string) =>
  reason.violation(
    assertion ? `Case ${caseId} observed a violation. ${assertion}` : `Case ${caseId} observed a violation.`
  );

/** What a case contributes to a roll-up when it decided `outcome`: its own reason, or a suite-authored violation. */
export function reasonOfCase(found: {
  readonly assertion?: string;
  readonly caseId: string;
  readonly outcome: Outcome;
  readonly reason?: Reason;
}): Reason | undefined {
  if (found.reason) {
    return found.reason;
  }
  return found.outcome === "fail" ? caseViolation(found.caseId, found.assertion) : undefined;
}
