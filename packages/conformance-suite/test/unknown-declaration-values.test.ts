// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { DeclarationOutcome } from "../src/harness/adapter.ts";
import { requirementRecord } from "../src/requirements/records/index.ts";
import {
  SEMANTIC_OR_KIND_TRIGGER,
  UNRECOGNIZED_SOURCE_KIND_TRIGGER,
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

test("refusals of both unrecognized values end not applicable with the RS-17 trigger", async () => {
  const found = await unknownValueRefusals(server([refused, refused]));
  assert.equal(found.kind, "refused");
  const verdict = unknownValuesVerdict(found, SEMANTIC_OR_KIND_TRIGGER);
  assert.equal(verdict.outcome, "not-applicable");
  const outcome = unknownValuesOutcome(found, SEMANTIC_OR_KIND_TRIGGER);
  assert.equal(outcome.outcome, "not-applicable");
  assert.equal(outcome.outcome === "not-applicable" && outcome.condition.coreLine, 2596);
  assert.equal(outcome.outcome === "not-applicable" ? outcome.exchanges?.length : undefined, 2);
});

test("an accepted unrecognized value fails, and no answer decides nothing", async () => {
  const acceptedProbe = await unknownValueRefusals(server([refused, accepted]));
  assert.equal(acceptedProbe.kind, "accepted");
  assert.equal(unknownValuesVerdict(acceptedProbe, SEMANTIC_OR_KIND_TRIGGER).outcome, "fail");
  const silent = await unknownValueRefusals(server([refused]));
  assert.equal(silent.kind, "undecided");
  assert.equal(unknownValuesOutcome(silent, SEMANTIC_OR_KIND_TRIGGER).outcome, "inconclusive");
});

test("6.7-3 is not applicable under the exact condition its Core sentence states", async () => {
  const { trigger } = requirementRecord("6.7-3");
  assert.deepEqual(trigger, { kind: "core-condition", ...UNRECOGNIZED_SOURCE_KIND_TRIGGER });
  const found = await unknownValueRefusals(server([refused, refused]));
  const outcome = unknownValuesOutcome(found, UNRECOGNIZED_SOURCE_KIND_TRIGGER);
  assert.equal(outcome.outcome, "not-applicable");
  assert.deepEqual(outcome.outcome === "not-applicable" ? outcome.condition : undefined, UNRECOGNIZED_SOURCE_KIND_TRIGGER);
});
