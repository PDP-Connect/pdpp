// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { DeclarationOutcome } from "../src/harness/adapter.ts";
import {
  UNRECOGNIZED_VALUE_CONDITION,
  unknownValueRefusals,
  unknownValuesOutcome,
  unknownValuesVerdict,
} from "../src/tests/unknown-declaration-values.ts";

const accepted: DeclarationOutcome = { accepted: true, status: 200, body: {}, decisionSource: "decoded-admission" };
const refused: DeclarationOutcome = {
  accepted: false,
  status: 400,
  body: {}, errorCode: "invalid_document",
  request: { method: "POST", url: "http://server/pdpp/declarations", headerNames: [] },
};

/** A server that accepts valid documents and answers each unrecognized value as given. */
function server(answers: readonly DeclarationOutcome[]) {
  let call = 0;
  return async () => (call++ === 0 ? accepted : (answers[call - 2] ?? null));
}

test("refusals of both unrecognized values end not applicable with Core 278", async () => {
  const found = await unknownValueRefusals(server([refused, refused]));
  assert.equal(found.kind, "refused");
  const verdict = unknownValuesVerdict(found, UNRECOGNIZED_VALUE_CONDITION);
  assert.equal(verdict.outcome, "not-applicable");
  const outcome = unknownValuesOutcome(found, UNRECOGNIZED_VALUE_CONDITION);
  assert.equal(outcome.outcome, "not-applicable");
  assert.equal(outcome.outcome === "not-applicable" && outcome.condition.coreLine, 278);
  assert.equal(outcome.outcome === "not-applicable" ? outcome.exchanges?.length : undefined, 2);
});

test("an accepted unrecognized value fails, and no answer decides nothing", async () => {
  const acceptedProbe = await unknownValueRefusals(server([refused, accepted]));
  assert.equal(acceptedProbe.kind, "accepted");
  assert.equal(unknownValuesVerdict(acceptedProbe, UNRECOGNIZED_VALUE_CONDITION).outcome, "fail");
  const silent = await unknownValueRefusals(server([refused]));
  assert.equal(silent.kind, "undecided");
  assert.equal(unknownValuesOutcome(silent, UNRECOGNIZED_VALUE_CONDITION).outcome, "inconclusive");
});
