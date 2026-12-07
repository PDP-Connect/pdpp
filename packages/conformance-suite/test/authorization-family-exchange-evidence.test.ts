// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";

test("authorization evidence binds accepted and refused purpose exchanges to different records", async () => {
  const authorization = createAuthorizationStandIn();
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-extension-purpose"));
  assert.ok(testCase);
  const [acceptance, refusal, unobserved] = await runFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(acceptance?.outcome, "pass");
  assert.equal(refusal?.outcome, "pass");
  assert.equal(unobserved?.outcome, "not-verified");
  const accepted = acceptance.evidence.filter(({ source }) => source.endsWith("(POST)"));
  const refused = refusal.evidence.filter(({ source }) => source.endsWith("(POST)"));
  assert.equal(accepted.length, 1);
  assert.equal(refused.length, 2);
  assert.ok(accepted[0]?.observation.startsWith("HTTP 201;"));
  assert.ok(refused.every(({ observation }) => observation.startsWith("HTTP 400;")));
  assert.ok(accepted[0]?.observation.includes("request_uri present"));
  assert.ok(refused.every(({ observation }) => observation.includes("request_uri absent")));
});

test("authorization evidence reports the actual no-PAR response without exposing the redirect", async () => {
  const authorization = createAuthorizationStandIn(undefined, { pushedRequests: false });
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-rar-envelope"));
  assert.ok(testCase);
  const [result] = await runFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(result?.outcome, "pass");
  const exchanges = result.evidence.filter(({ source }) => source === "OAuth authorization endpoint (GET)");
  assert.equal(exchanges.length, 2);
  assert.ok(exchanges.every(({ observation }) => observation.startsWith("HTTP 302;")));
  assert.ok(exchanges.some(({ observation }) => observation.includes("registered callback")));
  assert.ok(exchanges.every(({ observation }) => !observation.includes("https://")));
});

test("a public validation decision does not prove the retained declaration snapshot", async () => {
  const authorization = createAuthorizationStandIn();
  const testCase = AUTHORIZATION_CASES.find(({ caseId }) => caseId.endsWith("-public-capabilities"));
  assert.ok(testCase);
  const evidence = await runFamilyAssertions(testCase, { families: { authorization } });
  assert.equal(evidence[0]?.outcome, "pass");
  assert.equal(evidence[1]?.outcome, "not-verified");
  assert.ok(evidence[1].missingInput.includes("retained SourceDeclaration snapshot"));
});
