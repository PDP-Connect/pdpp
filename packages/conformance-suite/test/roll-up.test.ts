// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// One severity order serves every roll-up (docs/design/result-model.md, section 9): a numbered item, a clause and a
// scenario assertion read the same cases the same way.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { RollUp } from "../src/report/roll-up.ts";
import {
  caseViolation,
  isOutcome,
  isUndecidedRollUp,
  ROLL_UP_SEVERITY,
  reasonOfCase,
  sortedReasons,
  worstRollUp,
} from "../src/report/roll-up.ts";
import { reason, VERDICTS } from "../src/report/verdict.ts";

const ORDER: readonly RollUp[] = [
  "not-applicable",
  "pass",
  "warning",
  "uncovered",
  "inconclusive",
  "not-run",
  "error",
  "fail",
];

test("severity runs from Not applicable up to Fail, with no ties", () => {
  assert.deepEqual(
    [...ORDER].sort((a, b) => ROLL_UP_SEVERITY[a] - ROLL_UP_SEVERITY[b]),
    ORDER
  );
  assert.equal(new Set(Object.values(ROLL_UP_SEVERITY)).size, ORDER.length);
});

test("a roll-up takes the worst of its cases, and Not applicable only when every case is", () => {
  assert.equal(worstRollUp(["pass", "fail", "not-run"]), "fail");
  assert.equal(worstRollUp(["pass", "warning"]), "warning");
  assert.equal(worstRollUp(["inconclusive", "not-run"]), "not-run");
  assert.equal(worstRollUp(["not-applicable", "not-applicable"]), "not-applicable");
  assert.equal(worstRollUp([]), "not-applicable");
  assert.equal(worstRollUp([], "uncovered"), "uncovered");
});

test("four words decide nothing about the target: Inconclusive, Not run, Error and Uncovered", () => {
  assert.deepEqual(ORDER.filter(isUndecidedRollUp), ["uncovered", "inconclusive", "not-run", "error"]);
});

test("a case outcome is one of the six verdicts or Not applicable; Uncovered is not a case outcome", () => {
  for (const verdict of VERDICTS) {
    assert.equal(isOutcome(verdict), true);
  }
  assert.equal(isOutcome("not-applicable"), true);
  assert.equal(isOutcome("uncovered"), false);
  assert.equal(isOutcome("not-verified"), false);
});

test("reasons are listed once each, worst verdict first", () => {
  const need = reason.control("owner-review.approve", "Needs a control.");
  const departure = reason.shouldDeparture("A SHOULD departure.");
  const violation = reason.violation("A MUST was violated.");
  assert.deepEqual(sortedReasons([departure, need, need, violation]), [violation, need, departure]);
});

test("a failed case gives a suite-authored violation, never its own detail", () => {
  const failed = reasonOfCase({ caseId: "AS-1/x", outcome: "fail", assertion: "Observed." });
  assert.deepEqual(failed, caseViolation("AS-1/x", "Observed."));
  assert.equal(reasonOfCase({ caseId: "AS-1/x", outcome: "pass" }), undefined);
  const own = reason.rerun("Run it again.");
  assert.equal(reasonOfCase({ caseId: "AS-1/x", outcome: "inconclusive", reason: own }), own);
});
