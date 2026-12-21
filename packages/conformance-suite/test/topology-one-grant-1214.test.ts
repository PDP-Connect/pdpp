// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// Sixteen required rules used to read Pass or Not applicable on the kit's own unsigned words. Each ends in a reply the
// product gave, a signed declaration tied to exactly the checks it can settle, or Not run with the reason. These tests
// pin the three places the old code let the kit's word decide: the package rules (7.3-9, 7.3-10), the replica rule (D1-4)
// and the citation sets that decide which declaration may close which test.

import assert from "node:assert/strict";
import { it } from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { CORE_RECORDS } from "../src/requirements/records/index.ts";
import { worksheetDeselection } from "../src/suite.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { CLAUSE_MATRIX } from "../src/requirements/matrix.ts";
import { AUTHORIZATION_CASES } from "../src/tests/authorization-family.ts";
import { GRANT_DELIVERY_CASES } from "../src/tests/grant-delivery.ts";
import { LIFECYCLE_ORDERING_CASES } from "../src/tests/lifecycle-ordering.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { INTROSPECTION_CASES } from "../src/tests/resource-family-introspection.ts";
import { PROFILE_EVIDENCE_CASE, PROFILE_EVIDENCE_CONDITIONS_CASE } from "../src/tests/resource-family-evidence-profile.ts";
import { SEPARATED_RESOURCE_CASES } from "../src/tests/resource-family-separated.ts";
import { SEPARATED_INTROSPECTION_CASES } from "../src/tests/separated-introspection.ts";
import { TOKEN_LIFECYCLE_CASES } from "../src/tests/token-family.ts";
import { json, lifecycleTarget, runWithWireEdit } from "./fixtures/lifecycle-target.ts";

const declared = (target: TargetAdapter, capabilities: Record<string, { supported: boolean; source: string }>) => ({
  ...target,
  lifecycleDeployment: { ...(target.lifecycleDeployment as NonNullable<TargetAdapter["lifecycleDeployment"]>), capabilities },
});
const NO_PACKAGES = { packages: { supported: false, source: "packages/core/src/pdpp-http/pdpp-auth.ts:1181: one grant per authorization" } };
const NO_REPLICA = { "lifecycle-replica": { supported: false, source: "packages/server/src/pdpp/replica-authorization.ts:175-190 keeps no history copy" } };
const withReply = (target: TargetAdapter, reply: (() => Promise<{ url: string; status: number; body: unknown } | null>) | undefined) => {
  const deployment = target.lifecycleDeployment as NonNullable<TargetAdapter["lifecycleDeployment"]>;
  return {
    ...target,
    lifecycleDeployment: {
      ...deployment,
      open: async (time: number, lifetimes?: Parameters<typeof deployment.open>[1]) => {
        const fixture = await deployment.open(time, lifetimes);
        if (!fixture) return fixture;
        const { packageRequestReply: _own, ...rest } = fixture;
        return { ...rest, ...(reply && { packageRequestReply: reply }) };
      },
    },
  };
};
const REFUSED = async () => ({ url: "https://as.example/par", status: 400, body: { error: "invalid_authorization_details" } });
const noPackageEndpoint = async (request: { url: string }, forward: () => Promise<Response>) => {
  if (!request.url.includes(".well-known")) return null;
  const real = await forward();
  const body = (await real.json()) as Record<string, unknown>;
  Reflect.deleteProperty(body, "pdpp_package_disconnect_endpoint");
  return json(real.status, body);
};
const named = <T extends { caseId: string }>(cases: readonly T[], suffix: string): T => {
  const found = cases.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found, suffix);
  return found;
};
/** The records a case cites: a family case names them, a legacy case is linked to them by the clause matrix. */
const recordIds = (testCase: { caseId: string; requirements?: readonly { id: string }[] }) =>
  testCase.requirements
    ? testCase.requirements.map(({ id }) => id)
    : CLAUSE_MATRIX.filter(({ caseIds }) => caseIds?.includes(testCase.caseId)).map(({ clauseId }) => clauseId);

it("7.3-9 and 7.3-10 stay Not run when only a refusal of a package request was observed, and the reason says what it does not show", async () => {
  for (const testCase of GRANT_DELIVERY_CASES.filter(({ caseId }) => caseId.includes("package-"))) {
    const result = await runWithWireEdit(
      testCase,
      withReply(declared(lifecycleTarget(), NO_PACKAGES), REFUSED),
      noPackageEndpoint
    );
    assert.equal(result.outcome, "not-run", `${testCase.caseId}: ${result.detail ?? ""}`);
    const text = JSON.stringify(result);
    assert.match(text, /invalid_authorization_details/u);
    assert.match(text, /does not show that the AS issues or refreshes no credential/u);
    assert.match(text, /advertises no pdpp_package_disconnect_endpoint/u);
  }
});

it("a package case reads the product's reply even when the deployment declares no packages, and records no reply as such", async () => {
  const [testCase] = GRANT_DELIVERY_CASES.filter(({ caseId }) => caseId.includes("package-token-result"));
  assert.ok(testCase);
  const result = await runWithWireEdit(testCase, withReply(declared(lifecycleTarget(), NO_PACKAGES), undefined), noPackageEndpoint);
  assert.equal(result.outcome, "not-run", result.detail ?? "");
  assert.match(JSON.stringify(result), /No answer to a request naming two data-access details was captured/u);
});

it("D1-4 is Not applicable when a source-backed non-offer agrees with issuer discovery", async () => {
  const stale = named(LIFECYCLE_ORDERING_CASES, "D1-4-stale-replica-returns-authoritative-instruction-or-unavailable");
  const result = await runWithWireEdit(stale, declared(lifecycleTarget(), NO_REPLICA), noPackageEndpoint);
  assert.equal(result.outcome, "not-applicable", result.detail ?? "");
  assert.equal(result.byRecord?.["D1-4"]?.outcome, "not-applicable");
  assert.equal(result.applicability?.condition?.coreLine, 2685);
  assert.match(result.applicability?.declaredAbsentPath?.discovery.observation ?? "", /names no replica or failover endpoint/u);
});

it("D1-4 remains Not run without matching issuer discovery despite the non-offer claim", async () => {
  const stale = named(LIFECYCLE_ORDERING_CASES, "D1-4-stale-replica-returns-authoritative-instruction-or-unavailable");
  const target = declared(lifecycleTarget(), NO_REPLICA);
  const cases = [
    [503, {}, /metadata.*not read.*503/u],
    [200, {}, /matching issuer discovery/u],
  ] as const;
  for (const [status, body, reason] of cases) {
    // biome-ignore lint/performance/noAwaitInLoops: Separate synthetic deployments cannot share their discovery result.
    const result = await runWithWireEdit(stale, target, async (req) =>
      req.url.includes(".well-known") ? json(status, body) : null
    );
    assert.equal(result.outcome, "not-run", JSON.stringify(result));
    assert.equal(result.byRecord?.["D1-4"]?.outcome, "not-run");
    assert.match(JSON.stringify(result), reason);
  }
});

it("the restore rules keep their measured absent path in the stale-replica case, which no longer cites D1-4", async () => {
  const stale = named(LIFECYCLE_ORDERING_CASES, "D1-stale-replica-never-promotes-obsolete-advance-election");
  const result = await runWithWireEdit(stale, declared(lifecycleTarget(), NO_REPLICA), noPackageEndpoint);
  // 7.23-14 and 7.23-16 are decided by what the case observed.
  assert.equal(result.outcome, "not-applicable", result.detail ?? "");
  assert.equal(result.byRecord?.["D1-4"], undefined);
});

it("each separated-only record sits in a case that cites no record every deployment owes", () => {
  const separatedOnly = new Set(["8.L2006b", "8.L2002d", "8.3-7", "8.3-17b"]);
  const grantContext = named(INTROSPECTION_CASES, "rs-enforces-the-grant-context-from-the-answer");
  assert.deepEqual(new Set(recordIds(grantContext)), separatedOnly);
  const invalid = named(INTROSPECTION_CASES, "rs-refuses-an-invalid-grant-context");
  assert.ok(recordIds(invalid).every((id) => !separatedOnly.has(id)));
  assert.deepEqual(recordIds(named(INTROSPECTION_CASES, "rs-resolves-each-request-with-one-authenticated-introspection")), ["8.L2006c", "8.3-1"]);
  assert.deepEqual(recordIds(named(INTROSPECTION_CASES, "rs-resolves-the-bearer-through-introspection-or-a-local-equivalent")), ["8.L1957a"]);
  assert.deepEqual(
    recordIds(named(SEPARATED_RESOURCE_CASES, "separated-reads-use-the-authenticated-answer-once")),
    ["RS-3a", "S10-token-security-1", "S10-token-security-2"]
  );
  assert.deepEqual(recordIds(named(SEPARATED_RESOURCE_CASES, "co-located-reads-use-a-local-equivalent")), ["RS-3b"]);
  assert.deepEqual(recordIds(named(TOKEN_LIFECYCLE_CASES, "token-family-separated-introspection-authenticates-the-rs")), ["AS-18a"]);
  assert.deepEqual(
    recordIds(named(SEPARATED_INTROSPECTION_CASES, "separated-sparse-read-takes-the-floor-only-from-the-introspected-grant")),
    ["8.3-10"]
  );
});

it("the package-credential records cite no record that every deployment owes", () => {
  for (const testCase of GRANT_DELIVERY_CASES.filter(({ caseId }) => caseId.includes("package-"))) {
    assert.ok(recordIds(testCase).every((id) => id === "7.3-9" || id === "7.3-10"), `${testCase.caseId}: ${recordIds(testCase)}`);
  }
});

it("7-1390-9 stays a signed-statement slot: no exchange shows an approving person's identifier is unique across the AS", () => {
  const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
  assert.equal(plan.entries.find(({ record }) => record.id === "7-1390-9")?.kind, "statement-slot");
  assert.equal(AUTHORIZATION_CASES.some(({ requirements }) => requirements.some(({ id }) => id === "7-1390-9")), false);
});

it("the four evidence conditions no reply shows sit in their own case, apart from RS-28d which every deployment owes", () => {
  assert.deepEqual(recordIds(PROFILE_EVIDENCE_CONDITIONS_CASE), ["4.7-8a", "4.7-8b", "4.7-29a", "RS-28b"]);
  const delivery = recordIds(PROFILE_EVIDENCE_CASE);
  assert.ok(delivery.includes("RS-28d"));
  for (const id of recordIds(PROFILE_EVIDENCE_CONDITIONS_CASE)) {
    assert.equal(delivery.includes(id), false, `${id} is cited by both evidence cases`);
  }
  assert.ok(FAMILY_CASES.resources?.includes(PROFILE_EVIDENCE_CONDITIONS_CASE));
});

it("3.0-1 has a case that cites it alone, so a live-passthrough declaration can close it", () => {
  const live = CLAUSE_MATRIX.filter(({ caseIds }) => caseIds?.includes("3.0-1/live-passthrough-stays-within-upstream-grant"));
  assert.deepEqual(
    live.map(({ clauseId }) => clauseId),
    ["3.0-1"]
  );
});

it("a worksheet No no longer holds back the records whose cases read a reply that shows the feature absent", () => {
  for (const [item, ids] of [
    ["evidence-profiles", ["4.7-2", "4.7-4", "4.7-11", "4.7-24"]],
    ["non-expiring-tokens", ["8.L2000b", "S10-token-security-8", "S10-token-security-9"]],
    ["multi-grant-credentials", ["7.3-9", "7.3-10", "AS-26", "S10-revocation-7"]],
  ] as const) {
    const answers = new Proxy({}, { get: (_target, key) => key !== item }) as never;
    for (const id of ids) {
      const record = CORE_RECORDS.find((candidate) => candidate.id === id);
      assert.ok(record, id);
      assert.equal(worksheetDeselection(record, answers), undefined, `${id} is held back by a worksheet ${item} No`);
    }
  }
  // A conditional record whose condition no reply shows stays held back by the worksheet.
  const live = new Proxy({}, { get: (_target, key) => key !== "live-passthrough" }) as never;
  const record = CORE_RECORDS.find(({ id }) => id === "3.0-1");
  assert.ok(record);
  assert.equal(worksheetDeselection(record, live), "live-passthrough");
});
