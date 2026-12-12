// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { GrantRequest, SeededStream, StagedApproval } from "../src/harness/adapter.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import { SELECTION_FIXTURE } from "../src/harness/selection-fixture.ts";
import { createAuthorizationStandIn } from "../src/harness/standins/authorization.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CONSENT_ARTIFACT_CASES } from "../src/tests/consent-artifact.ts";
import { reason, recordsOf } from "./declaration-deferral-kit.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const IDENTITY = "AS-24a/authorization-family-independent-grant-identities";
const MINIMA = "AS-30a/authorization-family-field-and-time-minima";
const PAIRWISE = "AS-29a/authorization-family-pairwise-identifiers";
const RETENTION_GRAMMAR = "7.24-3/authorization-family-retention-duration-is-whole-days";
const ARTIFACT = "AS-15/final-approval-artifact-carries-resolved-terms";
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const FIXTURE_OPTIONS = { supportsProcessingPermission: false } as const;

test("two like single-detail approvals decide AS-24a, AS-24b and grant identity; the companion request decides only the -mn records", async () => {
  const { companionAuthorization: _unobserved, ...singleDetailOnly } = createAuthorizationStandIn(
    undefined,
    FIXTURE_OPTIONS
  );
  const rows = await recordsOf(IDENTITY, singleDetailOnly);
  assert.equal(legacyOutcomeName(rows["AS-24c"]?.outcome), "pass", reason(rows["AS-24c"]));
  assert.equal(legacyOutcomeName(rows["AS-24a"]?.outcome), "pass", reason(rows["AS-24a"]));
  assert.equal(legacyOutcomeName(rows["AS-24b"]?.outcome), "pass", reason(rows["AS-24b"]));
  // The multi-detail halves need a companion credential (Core 1333): a named not-run, never a pass.
  assert.equal(legacyOutcomeName(rows["AS-24a-mn"]?.outcome), "not-verified", reason(rows["AS-24a-mn"]));
  assert.equal(legacyOutcomeName(rows["AS-24b-mn"]?.outcome), "not-verified", reason(rows["AS-24b-mn"]));
});

test("an issued below-minimum selection fails AS-30c, not review resolution or the ceiling and floor duties", async () => {
  const target = createAuthorizationStandIn(undefined, FIXTURE_OPTIONS);
  target.fault("AS-30a");
  const rows = await recordsOf(MINIMA, target);
  assert.equal(legacyOutcomeName(rows["AS-30c"]?.outcome), "fail", reason(rows["AS-30c"]));
  assert.equal(legacyOutcomeName(rows["AS-30a"]?.outcome), "pass", reason(rows["AS-30a"]));
  assert.equal(legacyOutcomeName(rows["AS-30b"]?.outcome), "pass", reason(rows["AS-30b"]));
});

test("an unavailable below-minimum leg does not erase the review and ceiling verdicts", async () => {
  const fixture = createAuthorizationStandIn(undefined, FIXTURE_OPTIONS);
  const rows = await recordsOf(MINIMA, {
    ...fixture,
    review(location, choice) {
      const fields = choice?.streams?.[SELECTION_FIXTURE.stream]?.fields;
      if (
        Array.isArray(fields) &&
        fields.includes(SELECTION_FIXTURE.removable) &&
        !fields.includes(SELECTION_FIXTURE.minimum)
      ) {
        return Promise.resolve(null);
      }
      return fixture.review?.(location, choice) ?? Promise.resolve(null);
    },
  });
  assert.equal(legacyOutcomeName(rows["AS-30a"]?.outcome), "pass", reason(rows["AS-30a"]));
  assert.equal(legacyOutcomeName(rows["AS-30b"]?.outcome), "pass", reason(rows["AS-30b"]));
  assert.equal(legacyOutcomeName(rows["AS-30c"]?.outcome), "not-verified", reason(rows["AS-30c"]));
});

test("subject and instance evidence without representative credentials does not prove every pairwise member when the AS signs clients in", async () => {
  const { representativeSessions: _unobserved, ...standIn } = createAuthorizationStandIn(undefined, FIXTURE_OPTIONS);
  // Each token response carries an ID Token, so the client also receives a `sub` that this evidence never compares.
  const target = {
    ...standIn,
    async request(request: Request) {
      const response = await standIn.request(request);
      const body: unknown = response.status === 200 ? await response.clone().json() : undefined;
      return body && typeof body === "object" && "access_token" in body
        ? Response.json({ ...body, id_token: "fixture-id-token" }, { status: 200, headers: response.headers })
        : response;
    },
  };
  const rows = await recordsOf(PAIRWISE, target);
  assert.equal(legacyOutcomeName(rows["7-1378-6"]?.outcome), "pass", reason(rows["7-1378-6"]));
  assert.equal(legacyOutcomeName(rows["7.4-1"]?.outcome), "not-verified", reason(rows["7.4-1"]));
});

test("with no representative approval and no ID Token, subject.id and the instance handles decide every pairwise member", async () => {
  const { representativeSessions: _unobserved, ...target } = createAuthorizationStandIn(undefined, FIXTURE_OPTIONS);
  const rows = await recordsOf(PAIRWISE, target);
  assert.equal(legacyOutcomeName(rows["7-1378-6"]?.outcome), "pass", reason(rows["7-1378-6"]));
  assert.equal(legacyOutcomeName(rows["7.4-1"]?.outcome), "pass", reason(rows["7.4-1"]));
  assert.match(JSON.stringify(rows["7.4-1"]), /carry no ID Token/u);
});

test("the multi-form retention grammar exchange, not a single calendar-month probe, owns AS-31b", async () => {
  const rows = await recordsOf(RETENTION_GRAMMAR, createAuthorizationStandIn(undefined, FIXTURE_OPTIONS));
  assert.equal(legacyOutcomeName(rows["AS-31b"]?.outcome), "pass", reason(rows["AS-31b"]));
});

test("the review request uses calendar dates, and an opaque artifact gives no proof that terms were omitted", async () => {
  let original: GrantRequest | undefined;
  const staged: StagedApproval = {
    handle: "fixture-review",
    approvalArtifact: () => Promise.resolve({ representation: "Opaque final review supplied by the adapter" }),
    approve: () =>
      Promise.resolve({
        accessToken: "fixture-token",
        grantId: "fixture-grant",
        streams: [],
        rawGrant: {
          client: { client_id: "fixture-client" },
          purpose_code: "fixture-purpose",
          streams: [{ name: "items", instance_ids: ["fixture-instance"] }],
        },
      }),
  };
  class OpaqueReviewFixture extends SelfTestAdapter {
    override stageApproval(request: GrantRequest): Promise<StagedApproval> {
      original = request;
      return Promise.resolve(staged);
    }
  }
  const adapter = new OpaqueReviewFixture();
  const stream: SeededStream = {
    name: "items",
    fields: ["id", "record_day"],
    primaryKey: ["id"],
    recordCount: 1,
    semantics: "append_only",
    consentTimeField: "record_day",
    consentTimeFieldFormat: "date",
  };
  const oracle = CONSENT_ARTIFACT_CASES.find(({ caseId }) => caseId === ARTIFACT);
  assert.ok(oracle);
  const result = await runCase(oracle, makeContext(adapter, [stream]));
  assert.match(original?.timeConstraint?.from ?? "", DATE);
  assert.match(original?.timeConstraint?.to ?? "", DATE);
  assert.equal(legacyOutcomeName(result.outcome), "not-verified", legacyDetail(result));
});
