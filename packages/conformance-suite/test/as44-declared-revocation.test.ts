// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { declaredRevocationEndpoint } from "../src/harness/families/flip-life-members.ts";
import type { KitRun } from "../src/harness/kit/kit-config.ts";
import { inconclusive, notRun } from "../src/harness/runner.ts";
import { reason } from "../src/report/verdict.ts";
import {
  judgeInRequestOrdering,
  killSampleSummary,
  withRevocationStageOutcomes,
} from "../src/tests/lifecycle-revocation.ts";

const run = (revocationEndpoint?: { readonly url: string; readonly source: string }): KitRun => ({
  bases: { as: "https://as.example", rs: "https://rs.example" },
  multiInstance: false,
  parameters: revocationEndpoint ? { revocationEndpoint } : {},
  secrets: {},
});

test("AS-44 declared revocation endpoint expands on the kit bases, with no discovery needed", () => {
  assert.equal(
    declaredRevocationEndpoint(run({ url: "{as}/token/revoke", source: "kit" })),
    "https://as.example/token/revoke"
  );
  assert.equal(declaredRevocationEndpoint(run()), undefined);
  assert.equal(declaredRevocationEndpoint(run({ url: "{missing}/token/revoke", source: "kit" })), undefined);
});

test("AS-44 stage outcomes keep each verdict kind's reason code and name the stages", () => {
  const stages = {
    retry: notRun(reason.fixture("retry-observation", "The retry observation")),
    sweep: inconclusive("The sweep could not decide."),
  };
  const notRunVerdict = withRevocationStageOutcomes(
    notRun(reason.fixture("stage-observation", "The stage observation")),
    stages
  );
  assert.equal(notRunVerdict.outcome, "not-run");
  if (notRunVerdict.outcome === "not-run") {
    assert.equal(notRunVerdict.reason.code, "fixture:stage-observation");
    assert.match(notRunVerdict.reason.text, /Stage outcomes: retry=not-run; sweep=inconclusive\./u);
  }
  const inconclusiveVerdict = withRevocationStageOutcomes(inconclusive("The record could not decide."), stages);
  assert.equal(inconclusiveVerdict.outcome, "inconclusive");
  if (inconclusiveVerdict.outcome === "inconclusive") {
    assert.equal(inconclusiveVerdict.reason.code, "rerun");
    assert.match(inconclusiveVerdict.reason.text, /Stage outcomes: retry=not-run/u);
  }
});

test("AS-44 not-run reasons name every kill taken", () => {
  const samples = [
    { afterMs: 10, answered: false, state: "untouched", detail: "" },
    { afterMs: 20, answered: false, state: "untouched", detail: "" },
  ] as const;
  assert.equal(killSampleSummary(samples), "10 ms untouched (cut); 20 ms untouched (cut)");
  assert.equal(killSampleSummary([]), "no kills were taken");
  const verdict = judgeInRequestOrdering(samples);
  assert.equal(verdict.outcome, "not-run");
  if (verdict.outcome === "not-run") {
    assert.match(verdict.reason.text, /Kills: 10 ms untouched \(cut\); 20 ms untouched \(cut\)\./u);
  }
});
