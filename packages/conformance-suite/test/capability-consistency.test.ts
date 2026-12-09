// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type CapabilityObservations,
  capabilityConsistencyReport,
  checkCapabilityConsistency,
} from "../src/tests/capability-consistency.ts";
import type { ConsistencyItem } from "../src/requirements/capability-consistency.ts";

const issuer = "https://issuer.example.test";
const asMetadata = (body: Record<string, unknown>, status = 200): CapabilityObservations => ({
  authorizationMetadata: { body: { issuer, ...body }, expectedIssuer: issuer, status },
});
const records = (body: unknown, status = 200): CapabilityObservations => ({
  resourceRead: { body, kind: "record-list", status },
});
const view = (status = 200, fields: unknown = ["title"]): CapabilityObservations => ({
  viewSelection: {
    status,
    expectedViewFields: ["title"],
    observedNoViewFields: ["title", "kind"],
    observedViewFields: fields,
  },
});

const observations: readonly (readonly [ConsistencyItem, CapabilityObservations, string])[] = [
  ["token-revocation", asMetadata({ revocation_endpoint: `${issuer}/revoke` }), "revocation_endpoint"],
  ["localized-review", asMetadata({ ui_locales_supported: ["en-US", "es"] }), "ui_locales_supported"],
  ["refresh-tokens", asMetadata({ grant_types_supported: ["authorization_code", "refresh_token"] }), "grant_types_supported"],
  ["freshness", records({ object: "list", data: [], freshness: [{ instance_id: "local-a", last_success_at: null }] }), "freshness"],
  ["views", view(), "named view"],
  ["par", asMetadata({ pushed_authorization_request_endpoint: `${issuer}/par` }), "pushed_authorization_request_endpoint"],
  ["confidential-clients", asMetadata({ token_endpoint_auth_methods_supported: ["none", "private_key_jwt"] }), "token_endpoint_auth_methods_supported"],
];

for (const [item, evidence, sign] of observations) {
  test(`${item}: a matching maker answer passes and a contradictory one fails`, () => {
    assert.equal(checkCapabilityConsistency(item, { [item]: true }, evidence).outcome, "pass");
    const contradiction = checkCapabilityConsistency(item, { [item]: false }, evidence);
    assert.equal(contradiction.outcome, "fail");
    assert.equal(contradiction.item, item);
    assert.equal(contradiction.answer, false);
    assert.ok(contradiction.reason.text.includes(item));
    assert.ok(contradiction.reason.text.includes("answered no"));
    assert.ok(contradiction.reason.text.includes(sign));
    const unanswered = checkCapabilityConsistency(item, {}, evidence);
    assert.equal(unanswered.outcome, "not-run");
    assert.equal(unanswered.reason.code, `control:capability:${item}`);
  });
}

test("only explicit inventories establish a negative advertisement", () => {
  const grants = asMetadata({ grant_types_supported: ["authorization_code"] });
  const methods = asMetadata({ token_endpoint_auth_methods_supported: ["none"] });
  assert.equal(checkCapabilityConsistency("refresh-tokens", { "refresh-tokens": false }, grants).outcome, "pass");
  assert.equal(checkCapabilityConsistency("refresh-tokens", { "refresh-tokens": true }, grants).outcome, "fail");
  assert.equal(checkCapabilityConsistency("confidential-clients", { "confidential-clients": false }, methods).outcome, "pass");
  assert.equal(checkCapabilityConsistency("confidential-clients", { "confidential-clients": true }, methods).outcome, "fail");
});

test("missing or ambiguous wire signs stay not-run even after a no answer", () => {
  const ambiguous: readonly (readonly [ConsistencyItem, CapabilityObservations])[] = [
    ["token-revocation", asMetadata({})],
    ["localized-review", asMetadata({ ui_locales_supported: ["en-US"] })],
    ["localized-review", asMetadata({ ui_locales_supported: ["en-US", "en-us"] })],
    ["refresh-tokens", asMetadata({})],
    ["freshness", records({ object: "list", data: [] })],
    ["freshness", records({ object: "list", data: [{ freshness: [] }] })],
    ["views", view(200, ["title", "kind"])],
    ["par", asMetadata({ pushed_authorization_request_endpoint: "" })],
    ["confidential-clients", asMetadata({ token_endpoint_auth_methods_supported: ["none", "unknown-method"] })],
    ["token-revocation", asMetadata({ issuer: "https://different.example.test", revocation_endpoint: `${issuer}/revoke` })],
  ];
  for (const [item, evidence] of ambiguous) {
    const finding = checkCapabilityConsistency(item, { [item]: false }, evidence);
    assert.equal(finding.outcome, "not-run", item);
    assert.equal(finding.reason.code, `fixture:${item}`);
  }
});

test("429 and 5xx decide nothing regardless of response content", () => {
  for (const evidence of [
    asMetadata({ revocation_endpoint: `${issuer}/revoke` }, 429),
    asMetadata({ revocation_endpoint: `${issuer}/revoke` }, 503),
  ]) {
    const finding = checkCapabilityConsistency("token-revocation", { "token-revocation": false }, evidence);
    assert.equal(finding.outcome, "inconclusive");
    assert.equal(finding.reason.code, "rerun");
  }
  assert.equal(checkCapabilityConsistency("freshness", { freshness: true }, records({ freshness: [] }, 502)).outcome, "inconclusive");
  assert.equal(checkCapabilityConsistency("views", { views: true }, view(429)).outcome, "inconclusive");
});

test("the diagnostic aggregates without changing the caller's capability answers", () => {
  const answers = Object.freeze({ "refresh-tokens": false });
  const result = capabilityConsistencyReport(answers, asMetadata({ grant_types_supported: ["refresh_token"] }));
  assert.equal(result.caseId, "capability-consistency");
  assert.equal(result.outcome, "fail");
  assert.equal(result.findings.find(({ item }) => item === "refresh-tokens")?.outcome, "fail");
  assert.equal(result.findings.find(({ item }) => item === "views")?.outcome, "not-run");
  assert.deepEqual(answers, { "refresh-tokens": false });
});
