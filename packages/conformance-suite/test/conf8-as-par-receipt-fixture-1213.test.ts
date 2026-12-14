// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuthorizationPrivacyFixture, TargetAdapter } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import { requirementRecords } from "../src/requirements/records/index.ts";
import { AUTHORIZATION_REVIEW_PRIVACY_CASES } from "../src/tests/authorization-review-privacy.ts";

const caseId = "AS-52/pushed-request-captures-are-owner-independent";
const scenario = AUTHORIZATION_REVIEW_PRIVACY_CASES.find((item) => item.caseId === caseId);
const approved = "6.12-23";
const receiptMembers = "6.12-24";
const records = requirementRecords([approved, receiptMembers]);
const plan = buildAssessmentPlan({ roles: ["authorization-server"], records, cases: [] });
const reportSubject = { id: "inert test", version: "local", limits: [] };
const captureSubject = { releaseDigest: "a".repeat(64), transactionAlias: "fixture-only-alias" };
const [accepted, auth, decision] = [
  { kind: "pushed-request-accepted", transactionAlias: captureSubject.transactionAlias, order: 2 },
  { kind: "owner-authentication-confirmed", transactionAlias: captureSubject.transactionAlias, order: 4 },
  { kind: "owner-decision", transactionAlias: captureSubject.transactionAlias, order: 6 },
] as const;
const receipt = {
  ...captureSubject,
  provenance: "independent-authorized-pushed-capture",
  complete: true,
  events: [accepted, auth, decision],
} as const;
const fixture = { subject: captureSubject, receipt };

function ordinaryReceipt(alias: string, extra: Record<string, unknown> = {}) {
  return {
    status: 201,
    body: { request_uri: `urn:ietf:params:oauth:request_uri:${alias}`, expires_in: 60, ...extra },
    headers: { "content-type": "application/json" },
    transactionStates: [],
  };
}

type SavedJsonFixture = Omit<AuthorizationPrivacyFixture, "ordinaryPushedConsent"> & {
  readonly ordinaryPushedConsent?: unknown;
};

async function observed(input: SavedJsonFixture) {
  const unexpected = () => assert.fail("reading passive fixture evidence must not perform target operations");
  const adapter = {
    baseUrl: "https://fixture.invalid",
    authorizationPrivacyFixture: () => Promise.resolve(JSON.parse(JSON.stringify(input))),
    disposableTarget: undefined,
    beginFamilyCase: unexpected,
    fetch: unexpected,
  } as unknown as TargetAdapter;
  assert.ok(scenario);
  const result = await runCase(scenario, makeContext(adapter, []));
  assert.equal(result.evidence?.length ?? 0, 0);
  const rows = legacyAssertionResults(plan, [result]);
  const record = (id: string) => rows.find((row) => row.caseId === `${caseId}@${id}`);
  const report = assessPlan({ subject: reportSubject, plan, results: rows });
  return { result, record, report };
}

test("the canonical case and report retain an ordered saved observation, not an HTTP claim or a whole-record pass", async () => {
  const { result, record, report } = await observed({ ordinaryPushedConsent: fixture });
  assert.equal(result.outcome, "not-run");
  assert.equal(record(approved)?.outcome, "not-run");
  assert.equal(record(receiptMembers)?.outcome, "not-run");
  const summary = report.records.find(({ record: requirement }) => requirement.id === approved);
  assert.ok(summary?.state === "selected");
  assert.equal(summary.verdict, "not-run");
  const row = report.required.find(({ requirement }) => requirement.id === approved);
  assert.ok(row && row.outcome === "not-run" && "observedPass" in row && row.observedPass);
  assert.match(row.reason.text, /reviewed implementation statement/u);
  assert.match(JSON.stringify(row), /accepted.*authentication.*decision/iu);
  assert.doesNotMatch(JSON.stringify(report), /fixture-only-alias|Captured exchange/u);
});

test("a missing, receipt-only or unrelated transaction never becomes evidence of owner authentication", async () => {
  for (const input of [
    {},
    { ordinaryPushedConsent: { receipt } },
    { ordinaryPushedConsent: { ...fixture, receipt: { ...receipt, events: [accepted] } } },
    { ordinaryPushedConsent: { ...fixture, receipt: { ...receipt, events: [accepted, { ...auth, transactionAlias: "different" }, decision] } } },
    { ordinaryPushedConsent: { ...fixture, receipt: { ...receipt, releaseDigest: "b".repeat(64) } } },
  ]) {
    const { record } = await observed(input);
    assert.equal(record(approved)?.outcome, "not-run");
  }
});

test("saved evidence does not erase ordinary comparison failures or change the separate extra-member finding", async () => {
  const valid = ordinaryReceipt("abcdefgh");
  const malformed = { ...ordinaryReceipt("ijklmnop"), status: 200 };
  const failed = await observed({ ordinaryPushedConsent: fixture, pushed: { eligible: valid, ineligible: malformed } });
  assert.equal(failed.record(approved)?.outcome, "fail");
  assert.equal(failed.record(receiptMembers)?.outcome, "fail");

  const withExtra = await observed({
    ordinaryPushedConsent: fixture,
    pushed: { eligible: ordinaryReceipt("abcdefgh", { extra: true }), ineligible: ordinaryReceipt("ijklmnop", { extra: true }) },
  });
  const measured = withExtra.record(approved);
  assert.ok(measured?.outcome === "not-run" && "observedPass" in measured && measured.observedPass);
  assert.match(JSON.stringify(withExtra.record(receiptMembers)), /review:par-receipt-members/u);

  const date = "fixture date";
  const tagged = (alias: string) => ({
    ...ordinaryReceipt(alias),
    responseCorrelation: { date },
    headers: { ...valid.headers, date },
  });
  const errored = await observed({
    ordinaryPushedConsent: fixture,
    pushed: { eligible: tagged("abcdefgh"), ineligible: tagged("ijklmnop") },
  });
  assert.equal(errored.result.outcome, "error");
  assert.equal(errored.record(approved)?.outcome, "error");
  assert.equal(errored.record(receiptMembers)?.outcome, "error");
});

test("an otherwise complete inconsistent order cannot be credited to the adjacent receipt-members record", async () => {
  const { result, record } = await observed({
    ordinaryPushedConsent: { ...fixture, receipt: { ...receipt, events: [accepted, auth, { ...decision, order: 3 }] } },
  });
  assert.equal(record(approved)?.outcome, "fail");
  assert.equal(record(receiptMembers)?.outcome, "not-run");

  const saved = result.byRecord?.[approved];
  assert.ok(saved);
  const redirected = legacyAssertionResults(plan, [{ ...result, byRecord: { [receiptMembers]: saved } }]);
  assert.equal(redirected.find((row) => row.caseId === `${caseId}@${receiptMembers}`)?.outcome, "not-run");
});

test("the existing family selection and explicit legacy fallback continue to link the right record", () => {
  for (const id of [approved, receiptMembers]) {
    const entry = plan.entries.find(({ record }) => record.id === id);
    assert.ok(entry?.kind === "cases");
    assert.equal(entry.cases[0]?.legacy?.caseId, caseId);
  }
  const [requirement] = records;
  assert.ok(requirement);
  const familyPlan = buildAssessmentPlan({
    roles: ["authorization-server"],
    records,
    cases: [{ caseId: "family/ordinary-fixture", requirement }],
  });
  assert.deepEqual(familyPlan.cases.filter((item) => item.requirement.id === approved).map((item) => item.caseId), [
    "family/ordinary-fixture",
  ]);
  assert.ok(familyPlan.cases.some((item) => item.requirement.id === receiptMembers && item.legacy?.caseId === caseId));
});
