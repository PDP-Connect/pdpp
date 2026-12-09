// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { SeededStream, TargetAdapter } from "../src/harness/adapter.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import { interimLegacyCaseVerdict } from "../src/report/interim-legacy.ts";
import { reason } from "../src/report/verdict.ts";
import { combineOutcomes } from "../src/tests/authorization-family-support.ts";
import { AUTHORIZATION_SERVER_CASES } from "../src/tests/authorization-server.ts";
import { DECLARATION_ADMISSION_CASES } from "../src/tests/declaration-admission.ts";

const diagnosticContext = (adapter: Partial<TargetAdapter>, streams: readonly SeededStream[] = []): CaseContext => ({
  adapter: adapter as TargetAdapter,
  path: () => "",
  streams,
  streamWith: () => undefined,
  wellKnownPath: () => "",
});

test("A2: incomplete setup names a seeded stream separately from a missing selection control", async () => {
  const selectedCase = AUTHORIZATION_SERVER_CASES.find(
    ({ caseId }) => caseId === "AS-14/reserved-ai-training-permission-refused"
  );
  assert.ok(selectedCase);
  const stream: SeededStream = {
    fields: ["name"],
    name: "fixture-reading-list",
    primaryKey: ["name"],
    recordCount: 1,
    semantics: "append_only",
  };
  const withoutData = await selectedCase.run(diagnosticContext({}));
  const withoutControl = await selectedCase.run(diagnosticContext({}, [stream]));
  assert.equal(withoutData.outcome, "not-run");
  assert.equal(withoutControl.outcome, "not-run");
  assert.equal(withoutData.reason.code, "fixture:seeded-streams");
  assert.equal(withoutControl.reason.code, "control:submitSelection");
  assert.equal(interimLegacyCaseVerdict(withoutControl).outcome, "not-verified");
});

test("A2: a declined ordinary setup is a product answer, but a missing decision is rerunnable", async () => {
  const selectedCase = DECLARATION_ADMISSION_CASES.find(({ caseId }) =>
    caseId.endsWith("/unknown-stream-semantics-refused")
  );
  assert.ok(selectedCase);
  let observations = 0;
  const refuse = await selectedCase.run(
    diagnosticContext({
      submitDeclarationDocument: () => {
        observations += 1;
        return Promise.resolve({
          accepted: false,
          decisionSource: "decoded-admission",
          errorCode: "invalid_request",
          status: 403,
        });
      },
    })
  );
  assert.equal(observations, 1, "Only the benign ordinary setup should have been attempted");
  assert.equal(refuse.outcome, "not-run");
  assert.equal(refuse.reason.code, "product-answered:submitDeclarationDocument");
  const noDecision = await selectedCase.run(
    diagnosticContext({ submitDeclarationDocument: async () => ({ accepted: false, status: 503 }) })
  );
  assert.equal(noDecision.outcome, "inconclusive");
  assert.equal(noDecision.reason.code, "rerun");
  for (const diagnostic of [refuse, noDecision]) {
    assert.equal(interimLegacyCaseVerdict(diagnostic).outcome, "not-verified");
  }
});

test("A2: an undecided part cannot disappear behind a passing authorization part", () => {
  const passPart = {
    outcome: "pass",
    evidence: [{ source: "fixture", observation: "Ordinary check passed." }],
  } as const;
  const noControl = {
    outcome: "not-run",
    reason: reason.control("review", "Provide an owner review fixture."),
  } as const;
  const noAnswer = { outcome: "inconclusive", reason: reason.rerun("No reply arrived.") } as const;
  assert.deepEqual(combineOutcomes([passPart, noAnswer, noControl]), noControl);
  const failure = { outcome: "fail", detail: "Observed failure.", evidence: passPart.evidence } as const;
  assert.deepEqual(combineOutcomes([noControl, failure, passPart]), failure);
});
