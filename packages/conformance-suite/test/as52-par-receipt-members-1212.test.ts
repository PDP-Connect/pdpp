// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

// 6.12-24 (Core 1232): acceptance of a pushed request must not assert that an owner can approve it. The AS-52 pushed
// case reads every member of both accepted receipts, so its pass decides the record instead of standing as a suite gap.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationPrivacyFixture, AuthorizationPrivacyTranscript } from "../src/harness/adapter.ts";
import type { CaseContext } from "../src/harness/runner.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "../src/tests/authorization-review-privacy.ts";

const CASE_ID = "AS-52/pushed-request-captures-are-owner-independent";
const scenario = AUTHORIZATION_REVIEW_PRIVACY_CASES.find(({ caseId }) => caseId === CASE_ID);
assert.ok(scenario);

const receipt = (uri: string, extra: Record<string, unknown> = {}): AuthorizationPrivacyTranscript => ({
  status: 201,
  headers: { "content-type": "application/json" },
  body: { request_uri: `urn:ietf:params:oauth:request_uri:${uri}`, expires_in: 60, ...extra },
  transactionStates: [],
});

const runFixture = (fixture: AuthorizationPrivacyFixture) =>
  scenario.run({
    adapter: { authorizationPrivacyFixture: () => Promise.resolve(fixture) },
  } as unknown as CaseContext);

const run = (eligible: AuthorizationPrivacyTranscript, ineligible: AuthorizationPrivacyTranscript) =>
  runFixture({ pushed: { eligible, ineligible } });

test("two receipts with only request_uri and expires_in pass", async () => {
  assert.equal((await run(receipt("abcdefgh"), receipt("ijklmnop"))).outcome, "pass");
});

test("missing ordinary PAR captures remain undecided and name the needed input", async () => {
  const verdict = await runFixture({});
  assert.equal(verdict.outcome, "not-run");
  assert.match(JSON.stringify(verdict), /capability:par/u);
});

test("an invalid ordinary PAR receipt fails with a distinct diagnostic", async () => {
  const ordinary = receipt("abcdefgh");
  const invalid = { ...receipt("ijklmnop"), status: 200 };
  const verdict = await run(ordinary, invalid);
  assert.equal(verdict.outcome, "fail");
  assert.match(verdict.detail ?? "", /invalid ordinary PAR receipt/u);
});

test("different observations of valid receipts fail, naming only the mismatched channels", async () => {
  const ordinary = receipt("abcdefgh");
  const other = {
    ...receipt("ijklmnop", { expires_in: 61 }),
    headers: { ...ordinary.headers, "x-fixture-channel": "fixture-only-value" },
  };
  const verdict = await run(ordinary, other);
  assert.equal(verdict.outcome, "fail");
  assert.match(verdict.detail ?? "", /observed channels: headers, body/u);
  assert.doesNotMatch(JSON.stringify(verdict), /fixture-only-value|x-fixture-channel|abcdefgh|ijklmnop/u);
});

test("a receipt member outside RFC 9126 is left Not run for a reading, naming the member, never passed", async () => {
  const claim = { owner_can_approve: true };
  const verdict = await run(receipt("abcdefgh", claim), receipt("ijklmnop", claim));
  assert.equal(verdict.outcome, "not-run");
  assert.match(JSON.stringify(verdict), /review:par-receipt-members/u);
  assert.match(JSON.stringify(verdict), /owner_can_approve/u);
});

test("6.12-24 is decided by the case's own verdict, not held as a distinct suite gap", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  const entry = plan.entries.find(({ record }) => record.id === "6.12-24");
  assert.ok(entry?.kind === "cases");
  const item = entry.cases.find(({ legacy }) => legacy?.caseId === CASE_ID);
  assert.ok(item?.legacy);
  assert.equal(item.legacy.partial, undefined);
});

test("a header the server changes on every answer does not separate two receipts, but its absence does", async () => {
  const traced = (uri: string, id: string) => ({ ...receipt(uri), headers: { "content-type": "application/json", "request-id": id } });
  const control = [traced("aaaaaaaa", "req_1"), traced("bbbbbbbb", "req_2")] as const;
  const compare = (ineligible: AuthorizationPrivacyTranscript, withControl = true) =>
    runFixture({
      pushed: { eligible: traced("abcdefgh", "req_3"), ineligible, ...(withControl && { control }) },
      // A review-stage control is not evidence about these PAR headers.
      reviewBoundary: { declined: [], ineligible: [], control },
    });
  assert.equal((await compare(traced("ijklmnop", "req_4"))).outcome, "pass");
  assert.equal((await compare(traced("ijklmnop", "req_4"), false)).outcome, "fail");
  assert.equal((await compare(receipt("ijklmnop"))).outcome, "fail");
  const stateful = { ...traced("ijklmnop", "req_4"), headers: { "content-type": "application/problem+json", "request-id": "req_4" } };
  assert.equal((await compare(stateful)).outcome, "fail");
});

test("PAR headers preserve stable pieces and leave bare shape differences undecided", async () => {
  const sample = (uri: string, id: string, nonce: string, cookie: string, seconds: string): AuthorizationPrivacyTranscript => ({
    ...receipt(uri),
    headers: {
      "content-type": "application/json",
      "request-id": id,
      date: `Mon, 14 Dec 2026 09:36:${seconds} GMT`,
      "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'`,
      "set-cookie": `fixture=${cookie}; Path=/; HttpOnly; Secure`,
    },
  });
  const control = [
    sample("aaaaaaaa", "abcdefgh", "abcDEF11", "aaaAB111", "01"),
    sample("bbbbbbbb", "ijklmnop", "ghiJKL22", "bbbCD222", "02"),
  ] as const;
  const first = sample("cccccccc", "qrstuvwx", "mnoPQR33", "cccEF333", "03");
  const second = sample("dddddddd", "zyxwvuts", "stuVWX44", "dddGH444", "04");
  const compare = (other: AuthorizationPrivacyTranscript, withControl = true) =>
    runFixture({ pushed: { eligible: first, ineligible: other, ...(withControl && { control }) } });
  assert.equal((await compare(second)).outcome, "pass");
  const withHeader = (header: string, value: string) => ({ ...second, headers: { ...second.headers, [header]: value } });
  for (const other of [
    withHeader("request-id", "zyxwvuts extra"),
    withHeader("content-security-policy", "default-src 'none'; script-src 'nonce-stuVWX44'; img-src 'none'"),
    withHeader("set-cookie", "fixture=dddGH444; Path=/fixture; HttpOnly; Secure"),
  ]) {
    const result = await compare(other);
    assert.equal(result.outcome, "fail", JSON.stringify(result));
    assert.doesNotMatch(JSON.stringify(result), /zyxwvuts|stuVWX44|dddGH444/u);
  }
  const longer = await compare(withHeader("request-id", "zyxwvutslonger"));
  assert.equal(longer.outcome, "not-run");
  assert.match(JSON.stringify(longer), /matched-privacy-header-variation/u);
  assert.equal((await compare(second, false)).outcome, "not-run");
});
