// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { refusalOutcome } from "../src/tests/authorization-family-support.ts";
import type { PublicRefusalAnswer } from "../src/tests/public-refusal-answer.ts";

function verdict(entry: "direct" | "PAR", terminal?: PublicRefusalAnswer) {
  const pending = { kind: "pending", detail: `${entry} reached review without a terminal answer` } as const;
  const answers = terminal === undefined ? [pending] : [terminal];
  return refusalOutcome(
    {
      controlsAccepted: [true],
      // The previous opening classified these as accepted. The verdict must prefer the terminal evidence.
      probesAccepted: [true],
      probesRefused: [false],
      probesUnanswered: [undefined],
      publicAnswers: [answers],
    },
    [0],
    "synthetic public-refusal observation"
  );
}

for (const entry of ["direct", "PAR"] as const) {
  test(`${entry}: review followed by a public invalidity refusal passes`, () => {
    assert.equal(verdict(entry, { kind: "terminal-error", code: "invalid_authorization_details" }).outcome, "pass");
  });

  test(`${entry}: correlated terminal issuance fails with terminal evidence`, () => {
    const result = verdict(entry, { kind: "issued", artifact: "authorization code" });
    assert.equal(result.outcome, "fail");
    assert.ok(result.outcome === "fail");
    assert.match(result.detail ?? "", /issued a correlated authorization code/u);
  });

  test(`${entry}: the wrong terminal error is not treated as acceptance or a pass`, () => {
    const result = verdict(entry, { kind: "terminal-error", code: "access_denied" });
    assert.equal(result.outcome, "fail");
    assert.ok(result.outcome === "fail");
    assert.match(result.detail ?? "", /terminal answer was access_denied/u);
  });

  test(`${entry}: review without a terminal answer remains target-owned Not verified`, () => {
    const result = verdict(entry);
    assert.equal(result.outcome, "not-verified");
    assert.ok(result.outcome === "not-verified");
    assert.equal(result.cause, "target");
    assert.match(result.missingInput ?? "", /no terminal answer|without a terminal answer/u);
  });
}
