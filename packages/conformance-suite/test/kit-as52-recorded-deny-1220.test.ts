// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// AS-52 recorded-client-answers gate: a paired flow whose callback arrived with no recorded deny answer
// sending the client there is Not run; the same flow with the recorded deny (its body naming the callback)
// passes. Also pins the privacy fixture's source-scoped owner token: review/decision routes are sent with
// the selection source's alias, as the signed adapter minted its owner token for that source.

import assert from "node:assert/strict";
import { test } from "node:test";
import { capturedExchangeEvidence, keepingRequestUrl } from "../src/harness/http.ts";
import { wireTarget } from "../src/harness/wire-redaction.ts";
import type { Evidence } from "../src/report/result.ts";
import type { AuthorizationPrivacyTranscript, AuthorizationReviewEvent } from "../src/harness/adapter.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES, explanationWithheld } from "../src/tests/authorization-review-privacy.ts";

const AS = "https://as.example";
const CALLBACK = "http://127.0.0.1:43123/callback?error=access_denied&state=state-1";
const row = (method: string, url: string, status: number, body: string): Evidence => ({
  request: { method, url, headers: {} },
  response: { status, headers: {}, body },
  wire: { request: { target: wireTarget(url), headers: {} }, response: { body, headers: {} } },
});
const transcript = (recorded: { method: string; url: string }, callback = false) => ({
  status: callback ? 200 : 201,
  body: callback ? null : { request_uri: "urn:example:1" },
  headers: {},
  ...(callback && { callback: { error: "access_denied", state: "state-1" } }),
  requestState: "state-1",
  transactionStates: [],
  recorded,
});
const flow = (explained: boolean) => [
  { kind: "client" as const, transcript: transcript({ method: "POST", url: `${AS}/api/pdpp/par` }) },
  { kind: "owner-authenticated" as const },
  ...(explained ? [{ kind: "owner-eligibility-explained" as const, text: "no eligible instance is connected" }] : []),
  { kind: "owner-interaction-completed" as const },
  { kind: "client" as const, transcript: transcript({ method: "GET", url: CALLBACK }, true) },
];
const fixture = { reviewBoundary: { declined: flow(false), ineligible: flow(true) } };
const receipt = () => row("POST", `${AS}/api/pdpp/par`, 201, "{}");
const delivered = () => row("GET", CALLBACK, 204, "");
const deny = (): Evidence => {
  const url = `${AS}/api/pdpp-consent/as_1/deny`;
  const body = JSON.stringify({ redirect_uri: `https://client.example/callback?error=access_denied&state=state-1` });
  const captured = capturedExchangeEvidence({ request: { method: "POST", url }, status: 200, headers: [], body });
  assert.ok(captured);
  return keepingRequestUrl(captured, { ...captured, wire: { request: { target: wireTarget(url), headers: {} }, response: { body, headers: {} } } });
};

test("AS-52 without a recorded deny exchange is not run (fixture:recorded-client-answers)", () => {
  const verdict = explanationWithheld(fixture as never, [receipt(), delivered(), receipt(), delivered()], new Set([AS]));
  assert.equal(verdict.outcome, "not-run");
  assert.match(JSON.stringify(verdict), /recorded-client-answers/u);
});

test("AS-52 with the recorded deny naming the callback passes the gate", () => {
  const verdict = explanationWithheld(fixture as never, [receipt(), delivered(), receipt(), deny(), delivered()], new Set([AS]));
  assert.equal(verdict.outcome, "pass");
});

test("a pre-authentication control never clears uncertainty in a different post-interaction header", async () => {
  const scenario = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) => caseId === "AS-52/private-review-finishes-before-client-denial");
  assert.ok(scenario);
  const withId = (value: AuthorizationPrivacyTranscript, id: string) =>
    ({ ...value, headers: { ...value.headers, "request-id": id } });
  const beforeA = transcript({ method: "POST", url: `${AS}/api/pdpp/par` });
  const before = [withId(beforeA, "abcdefgh"), withId(beforeA, "ijklmnop")] as const;
  const afterA = transcript({ method: "GET", url: CALLBACK }, true);
  const after = [withId(afterA, "abcdefgh"), withId(afterA, "ijklmnop")] as const;
  const sequence = (explained: boolean, id: string): AuthorizationReviewEvent[] => {
    const events: AuthorizationReviewEvent[] = flow(explained);
    events[events.length - 1] = { kind: "client", transcript: withId(afterA, id) };
    return events;
  };
  const run = (id: string, controlled: boolean) => scenario.run({
    adapter: { authorizationPrivacyFixture: async () => ({
      reviewBoundary: {
        declined: sequence(false, "qrstuvwx"), ineligible: sequence(true, id),
        beforeControls: [before], ...(controlled && { afterControls: [after] }),
      },
    }) },
  } as unknown as CaseContext);
  const pending = await run("zyxwvuts", false);
  assert.equal(pending.outcome, "not-run");
  assert.match(JSON.stringify(pending), /post-interaction/u);
  assert.equal((await run("zyxwvuts", true)).outcome, "pass");
  assert.equal((await run("zyxwvuts extra", true)).outcome, "fail");
});
