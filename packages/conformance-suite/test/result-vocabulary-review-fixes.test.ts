// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import { CaseStop, needed, stop, stopOutcomeOf } from "../src/harness/case-stop.ts";
import { ProductAnswer } from "../src/harness/product-answer.ts";
import type { Reason } from "../src/report/verdict.ts";
import {
  blocksClaim,
  foldFailForLevel,
  INPUT,
  kindOf,
  ownerOf,
  reason,
  verdictOf,
  worstVerdict,
} from "../src/report/verdict.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import { legacyOutcomeName } from "./legacy-outcome-kit.ts";
import { legacyCaseVerdict, legacyOutcome, legacyRecordOutcome } from "./legacy-view.ts";

const WITHOUT_EVIDENCE = /without evidence/u;
const UNKNOWN_CORE_DUTY = /Unknown Core duty level/u;
const OPTIONAL_SHAPE_WAS = /optional shape was observed.*governing MUST record \(AS-1\)/u;
const HTTP_OWNER_REVIEWAPPROVE = /HTTP 403.*owner-review\.approve.*Make that step succeed/u;
const PROGRAMME_ERRATA_PENDING = /^Programme: errata pending; no product action\./u;
const FIXTURE_TOKEN = /fixture-token/u;
const REDACTED = /redacted/u;
const PROGRAMME = /^Programme:/u;
const LEAST_ONE_REASON = /at least one reason/u;
const REASON_CODE = /reason code/iu;
const NON_EMPTY_TEXT = /non-empty text/u;
const FIXTURE_SHOULD = /fixture-should/u;

const record = requirementRecord("AS-1");
const selected = (reasons: readonly Reason[]) =>
  ({
    caseIds: ["fixture"],
    evidenceMode: "observed",
    reasons,
    record,
    state: "selected",
    verdict: "not-run",
  }) as const;

test("1: a verdict without an observation cannot be Pass", () => {
  assert.throws(() => Reflect.apply(worstVerdict, undefined, [[]]), WITHOUT_EVIDENCE);
  assert.equal(worstVerdict(["pass", "pass"]), "pass");
  assert.equal(worstVerdict(["pass", "warning", "error"]), "error");
});

test("2: only an explicit Core duty can retain a product failure (Core 139)", () => {
  assert.equal(foldFailForLevel("must", "Required evidence was missing").verdict, "fail");
  assert.equal(foldFailForLevel("must-not", "A forbidden action was observed").verdict, "fail");
  assert.equal(foldFailForLevel("normative-statement", "A response was observed").verdict, "error");
  assert.throws(() => Reflect.apply(foldFailForLevel, undefined, ["other", "Observed"]), UNKNOWN_CORE_DUTY);
});

test("3: a permission or statement keeps its observation and points to the governing duty", () => {
  for (const level of ["may", "normative-statement"] as const) {
    const result = foldFailForLevel(level, "An optional shape was observed", "AS-1");
    assert.equal(result.reason.code, "suite-error");
    assert.equal(ownerOf(result.reason.code), "suite");
    assert.match(result.reason.text, OPTIONAL_SHAPE_WAS);
  }
});

test("4: redirects are answers; missing, throttled and transient gateway failures stay inconclusive; other server errors are not run", () => {
  for (const status of [302, 303, 307, 308]) {
    assert.equal(stopOutcomeOf(new ProductAnswer("owner-review.approve", { status })).outcome, "not-run");
  }
  // Only transient evidence asks for another attempt.
  for (const status of [0, 408, 429, 502, 503, 504]) {
    const outcome = stopOutcomeOf(new ProductAnswer("owner-review.approve", { status }));
    assert.equal(outcome.outcome, "inconclusive");
    assert.equal(outcome.reason.code, "rerun");
    assert.equal(ownerOf(outcome.reason.code), "developer");
  }
  // 500, 501, 505 and 599 are not transient, so the case names the input it lacks instead of asking for a rerun.
  for (const status of [500, 501, 505, 599]) {
    const outcome = stopOutcomeOf(new ProductAnswer("owner-review.approve", { status }));
    assert.equal(outcome.outcome, "not-run");
    assert.equal(ownerOf(outcome.reason.code), "developer");
  }
});

test("5: the programme owns its trust root, while developers supply capability fixtures", () => {
  assert.equal(ownerOf(reason.input(INPUT.statementTrustRoot, "Trust root is missing").code), "programme");
  assert.equal(ownerOf(reason.input(INPUT.httpTarget, "Target is missing").code), "developer");
  assert.equal(ownerOf(reason.fixture("demo", "Fixture is missing").code), "developer");
});

test("6: a refusal asks for a successful bound step, not for a control that was already bound", () => {
  const outcome = stopOutcomeOf(new ProductAnswer("owner-review.approve", { status: 403 }));
  assert.equal(outcome.outcome, "not-run");
  assert.equal(outcome.reason.code, "product-answered:owner-review.approve");
  assert.match(outcome.reason.text, HTTP_OWNER_REVIEWAPPROVE);
  assert.equal(ownerOf(outcome.reason.code), "developer");
  assert.equal(verdictOf(outcome.reason.code), "not-run");
  const odd = stopOutcomeOf(new ProductAnswer("not a member", { status: 403 }));
  assert.equal(odd.reason.code, "suite-error");
  assert.equal(
    stop.blockedBy(
      {
        recordId: "not a record",
        detail: "Observed",
        evidence: [{ source: "fixture", observation: "Observed" }],
      },
      "A precondition did not hold"
    ).outcome.reason.code,
    "suite-error"
  );
  const malformed = new CaseStop({
    outcome: "not-run",
    reason: { code: "control:has a space", text: "Malformed fixture" },
  });
  assert.equal(stopOutcomeOf(malformed).reason.code, "suite-error");
});

test("7: a legacy erratum never asks the product developer to act", () => {
  const input = legacyOutcome({
    caseId: "fixture",
    outcome: "not-run",
    reason: reason.input(INPUT.statementTrustRoot, "Programme trust root is pending"),
  });
  assert.equal(legacyOutcomeName(input.outcome), "not-verified");
  if (input.outcome !== "not-verified") {
    assert.fail("Expected a legacy undecided result");
  }
  assert.match(input.missingInput, PROGRAMME_ERRATA_PENDING);
  assert.equal(blocksClaim("warning"), false);
});

test("8: every legacy reason text surface removes dummy credentials", () => {
  const dummy = "Authorization: Bearer fixture-token-123456789";
  const reasonText = reason.adapterError(dummy);
  const caseResult = legacyOutcome({ caseId: "fixture", outcome: "error", reason: reasonText });
  const recordResult = legacyRecordOutcome(selected([reasonText]));
  const uncovered = legacyRecordOutcome({ record, caseIds: [], state: "uncovered", why: "permission", text: dummy });
  const uncoveredGap = legacyRecordOutcome({ record, caseIds: [], state: "uncovered", why: "no-case", text: dummy });
  assert.doesNotMatch(JSON.stringify([caseResult, recordResult, uncovered, uncoveredGap]), FIXTURE_TOKEN);
  assert.match(JSON.stringify([caseResult, recordResult, uncovered, uncoveredGap]), REDACTED);
});

test("9: suite work takes precedence in a legacy record, and an empty undecided record is rejected", () => {
  const target = reason.fixture("owner", "Does not have actor fixture");
  const programme = reason.input(INPUT.statementTrustRoot, "The trust root was missing");
  const suite = reason.suiteError("Suite could not judge the answer");
  assert.equal(legacyRecordOutcome(selected([target, programme, suite])).cause, "suite");
  assert.equal(legacyRecordOutcome(selected([suite, programme, target])).cause, "suite");
  const [, programmeReason] = legacyRecordOutcome(selected([target, programme])).missingInputs;
  assert.ok(programmeReason, "the programme reason must be retained");
  assert.match(programmeReason, PROGRAMME);
  assert.throws(() => legacyRecordOutcome(selected([])), LEAST_ONE_REASON);
});

test("10: malformed codes and blank reasons are refused, but false is observed", () => {
  for (const method of [kindOf, ownerOf, verdictOf]) {
    assert.throws(() => Reflect.apply(method, undefined, ["control"]), REASON_CODE);
    assert.throws(() => Reflect.apply(method, undefined, ["rerun:x"]), REASON_CODE);
  }
  for (const [name, build] of Object.entries(reason)) {
    const keyed = ["pendingErrata", "blockedBy", "control", "input", "fixture", "productAnswered"].includes(name);
    assert.throws(() => Reflect.apply(build, undefined, keyed ? ["fixture", " \t "] : [" \t "]), NON_EMPTY_TEXT);
  }
  const input = reason.input(INPUT.capability("fixture"), "Capability must be observed");
  assert.equal(needed(false, input), false);
  assert.throws(() => needed(null, input), CaseStop);
  assert.throws(() => needed(undefined, input), CaseStop);
});

test("11: a SHOULD departure keeps the established non-blocking legacy case label", () => {
  const folded = foldFailForLevel("should", "Authorization: Bearer fixture-should-123456789");
  assert.equal(folded.verdict, "warning");
  assert.equal(blocksClaim(folded.verdict), false);
  const legacy = legacyCaseVerdict({
    outcome: "warning",
    reason: reason.shouldDeparture(folded.reason.text),
  });
  assert.equal(legacy.outcome, "advisory");
  assert.doesNotMatch(legacy.detail, FIXTURE_SHOULD);
  const pending = legacyRecordOutcome({
    ...selected([reason.pendingErrata("E-2", "Programme is clarifying this rule")]),
    verdict: "warning",
  });
  assert.equal(pending.outcome, "optional");
  assert.match(pending.reason ?? "", PROGRAMME);
});
