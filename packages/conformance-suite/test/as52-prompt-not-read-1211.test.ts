// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// AS-52 noninteractive case for an AS that never reads `prompt`: decided on prompt=none probes at each entry point,
// compared with an ordinary request apart from the members the server itself varies between two identical requests.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationPrivacyFixture, AuthorizationPrivacyTranscript } from "../src/harness/adapter.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "../src/tests/authorization-review-privacy.ts";

const scenario = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) => caseId.includes("/noninteractive-captures-"));
assert.ok(scenario);

const login = (next: string, status = 302): AuthorizationPrivacyTranscript => ({
  status,
  headers: { location: `/login?next=${next}`, "content-type": "text/html" },
  body: null,
  transactionStates: [],
});
const interactionError: AuthorizationPrivacyTranscript = {
  status: 302,
  headers: { location: "https://client.example/cb?error=login_required" },
  body: null,
  transactionStates: [],
};
const issued: AuthorizationPrivacyTranscript = {
  status: 302,
  headers: { location: "https://client.example/cb?code=abc" },
  body: null,
  transactionStates: [],
};

const probe = (
  entryPoint: string,
  overrides: Partial<{ none: AuthorizationPrivacyTranscript; hint: AuthorizationPrivacyTranscript; control: readonly [AuthorizationPrivacyTranscript, AuthorizationPrivacyTranscript] }> = {}
) => ({
  entryPoint,
  control: overrides.control ?? ([login("a"), login("b")] as const),
  promptNone: overrides.none ?? login("c"),
  promptNoneWithHint: overrides.hint ?? login("d"),
});

const run = (promptProbes?: AuthorizationPrivacyFixture["promptProbes"]) =>
  scenario.run({
    adapter: { authorizationPrivacyFixture: () => Promise.resolve(promptProbes ? { promptProbes } : {}) },
  } as unknown as CaseContext);

test("prompt=none answered like an ordinary request, no credential: not applicable under Core 1234 with one row per entry point", async () => {
  const verdict = await run([probe("account /pdpp/authorize"), probe("account /api/pdpp/par")]);
  assert.equal(verdict.outcome, "not-applicable");
  const { applicability } = verdict as unknown as { applicability?: { condition: { coreLine: number }; evidence: readonly unknown[] } };
  assert.equal(applicability?.condition.coreLine, 1234);
  assert.equal(applicability?.evidence.length, 2);
});

test("a credential for prompt=none without an owner session fails", async () => {
  const verdict = await run([probe("account /pdpp/authorize", { hint: issued })]);
  assert.equal(verdict.outcome, "fail");
});

test("an entry point that answers with a missing-interaction error handles noninteractive requests: inconclusive without the owner control", async () => {
  const verdict = await run([probe("account /pdpp/authorize", { none: interactionError })]);
  assert.equal(verdict.outcome, "inconclusive");
});

test("prompt=none answered differently in a member the ordinary pair holds steady is inconclusive, never not applicable", async () => {
  const other = { ...login("c"), status: 200 };
  const verdict = await run([probe("account /pdpp/authorize", { none: other })]);
  assert.equal(verdict.outcome, "inconclusive");
});

test("a server error or no response to a probe is inconclusive", async () => {
  const verdict = await run([probe("account /pdpp/authorize", { none: { ...login("c"), status: 503 } })]);
  assert.equal(verdict.outcome, "inconclusive");
});

test("repeated or blank entry point names are not run", async () => {
  const verdict = await run([probe("same"), probe("same")]);
  assert.equal(verdict.outcome, "not-run");
});

test("no probes and no captures stays not run", async () => {
  const verdict = await run();
  assert.equal(verdict.outcome, "not-run");
});
