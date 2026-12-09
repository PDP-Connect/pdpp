// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// The result vocabulary (NORMS v3 Rule 4): one table says which reason makes which verdict and who acts on it.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { DutyLevel, Reason, ReasonCode, Verdict } from "../src/report/verdict.ts";
import {
  blocksClaim,
  EVIDENCE_MODES,
  foldFailForLevel,
  INPUT,
  keyOf,
  kindOf,
  OWNERS,
  ownerOf,
  parseReasonCode,
  REASON_KINDS,
  reason,
  VERDICT_SEVERITY,
  VERDICTS,
  verdictOf,
  worstVerdict,
} from "../src/report/verdict.ts";
import type { RequirementLevel } from "../src/requirements/catalog.ts";

const UNKNOWN_CODE = /Invalid reason code/u;
const ONE_TOKEN = /one token/u;
const NO_EVIDENCE = /cannot be decided without evidence/u;
const CANNOT_JUDGE = /cannot judge/u;
const alphabetical = (values: Iterable<string>) => [...values].sort((a, b) => a.localeCompare(b));

// The two level types name the same literals. A change to one that skips the other fails to compile here.
const levelsAgree: [DutyLevel] extends [RequirementLevel]
  ? [RequirementLevel] extends [DutyLevel]
    ? true
    : never
  : never = true;

/** One reason of each kind, built through its constructor, with the verdict and the actor the table promises. */
const ONE_OF_EACH: readonly {
  readonly built: Reason;
  readonly verdict: Exclude<Verdict, "pass">;
  readonly owner: string;
}[] = [
  { built: reason.violation("x"), verdict: "fail", owner: "developer" },
  { built: reason.shouldDeparture("x"), verdict: "warning", owner: "developer" },
  { built: reason.pendingErrata("pdpp-12", "x"), verdict: "warning", owner: "programme" },
  { built: reason.rerun("x"), verdict: "inconclusive", owner: "developer" },
  { built: reason.blockedBy("AS-32", "x"), verdict: "not-run", owner: "developer" },
  { built: reason.control("owner-review.approve", "x"), verdict: "not-run", owner: "developer" },
  { built: reason.input("test-client-id", "x"), verdict: "not-run", owner: "developer" },
  { built: reason.fixture("seeded-streams", "x"), verdict: "not-run", owner: "developer" },
  { built: reason.productAnswered("owner-review.approve", "x"), verdict: "not-run", owner: "developer" },
  { built: reason.adapterError("x"), verdict: "error", owner: "developer" },
  { built: reason.suiteError("x"), verdict: "error", owner: "suite" },
];

test("the vocabulary is the six verdicts and the four evidence modes of Rule 4", () => {
  assert.deepEqual([...VERDICTS], ["pass", "warning", "fail", "inconclusive", "not-run", "error"]);
  assert.deepEqual([...EVIDENCE_MODES], ["observed", "judged:maker", "judged:programme", "attested"]);
  assert.deepEqual([...OWNERS], ["developer", "suite", "programme"]);
  assert.equal(levelsAgree, true);
});

test("every reason kind maps to one verdict and one actor, and every constructor builds a kind of the table", () => {
  const kinds = alphabetical(Object.keys(REASON_KINDS));
  assert.deepEqual(alphabetical(new Set(ONE_OF_EACH.map(({ built }) => kindOf(built.code)))), kinds);
  for (const { built, verdict, owner } of ONE_OF_EACH) {
    assert.equal(verdictOf(built.code), verdict, built.code);
    assert.equal(ownerOf(built.code), owner, built.code);
    assert.equal(REASON_KINDS[kindOf(built.code)].verdict, verdict, built.code);
    assert.ok(VERDICTS.includes(verdict), built.code);
    assert.ok(OWNERS.includes(ownerOf(built.code)), built.code);
  }
  // No reason makes a Pass: a Pass has no reason.
  assert.ok(Object.values(REASON_KINDS).every(({ verdict }) => (verdict as string) !== "pass"));
});

test("kindOf and keyOf split a code at its first colon", () => {
  assert.equal(kindOf("violation"), "violation");
  assert.equal(keyOf("violation"), undefined);
  assert.equal(kindOf("blocked-by:RS-11/http-contract-confirmation-on-read"), "blocked-by");
  assert.equal(
    keyOf("blocked-by:RS-11/http-contract-confirmation-on-read"),
    "RS-11/http-contract-confirmation-on-read"
  );
  assert.equal(keyOf(reason.input(INPUT.capability("owner-narrowing"), "x").code), "capability:owner-narrowing");
  assert.throws(() => kindOf("nonsense" as ReasonCode), UNKNOWN_CODE);
});

test("a keyed constructor refuses a key that is not one token", () => {
  for (const key of ["", "has space", "-leading", "new\nline", "a;b"]) {
    assert.throws(() => reason.control(key, "x"), ONE_TOKEN, JSON.stringify(key));
    assert.throws(() => reason.blockedBy(key, "x"), ONE_TOKEN, JSON.stringify(key));
  }
  assert.doesNotThrow(() => reason.blockedBy("8.12-25", "x"));
  assert.doesNotThrow(() => reason.fixture("seeded-stream:mutable_state", "x"));
});

test("parseReasonCode accepts exactly the codes the constructors build", () => {
  for (const { built } of ONE_OF_EACH) {
    assert.equal(parseReasonCode(built.code), built.code);
  }
  for (const bad of [
    "other-role",
    "not-verified",
    "violation:x",
    "rerun:later",
    "control",
    "control:",
    "input:two words",
    "blocked-by:",
    "",
    42,
    null,
    undefined,
    {},
  ]) {
    assert.equal(parseReasonCode(bad), undefined, JSON.stringify(bad));
  }
});

test("severity orders fail above error above not-run above inconclusive above warning above pass", () => {
  const ordered: Verdict[] = ["fail", "error", "not-run", "inconclusive", "warning", "pass"];
  for (const [index, verdict] of ordered.entries()) {
    for (const lower of ordered.slice(index + 1)) {
      assert.ok(VERDICT_SEVERITY[verdict] > VERDICT_SEVERITY[lower], `${verdict} over ${lower}`);
      assert.equal(worstVerdict([lower, verdict, lower]), verdict);
    }
  }
  assert.equal(worstVerdict(["pass"]), "pass");
  assert.throws(() => Reflect.apply(worstVerdict, undefined, [[]]), NO_EVIDENCE);
  assert.deepEqual(alphabetical(Object.keys(VERDICT_SEVERITY)), alphabetical(VERDICTS));
});

test("Fail, Inconclusive, Not run and Error block the claim; Pass and Warning do not", () => {
  const blocking = VERDICTS.filter(blocksClaim);
  assert.deepEqual(alphabetical(blocking), ["error", "fail", "inconclusive", "not-run"]);
});

test("a SHOULD departure is a Warning, a MAY or a normative statement cannot Fail, and a MUST keeps its Fail", () => {
  for (const level of ["should", "should-not"] as const) {
    const folded = foldFailForLevel(level, "no cache header");
    assert.equal(folded.verdict, "warning");
    assert.deepEqual(folded.reason, { code: "should-departure", text: "no cache header" });
    assert.equal(blocksClaim(folded.verdict), false);
  }
  for (const level of ["may", "normative-statement"] as const) {
    const cannotJudge = foldFailForLevel(level, "shape fault");
    assert.equal(cannotJudge.verdict, "error");
    assert.equal(cannotJudge.reason.code, "suite-error");
    assert.match(cannotJudge.reason.text, CANNOT_JUDGE);
  }
  for (const level of ["must", "must-not"] as const) {
    const folded = foldFailForLevel(level, "broken");
    assert.equal(folded.verdict, "fail");
    assert.deepEqual(folded.reason, { code: "violation", text: "broken" });
    assert.ok(blocksClaim(folded.verdict));
  }
});
