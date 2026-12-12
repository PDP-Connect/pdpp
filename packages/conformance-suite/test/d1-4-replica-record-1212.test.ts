// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0
//
// D1-4 is the D1 stale-replica variant (Core 2685): stale state holds an advance election and is queried after the
// originally scheduled time. Core 1820 binds "a replica or restored store" alike, so the stale-replica case decides it on
// a replica when the deployment has one and otherwise on its declared main-store restore. A declared-absent replica
// decides nothing. The restore leg waits on the real clock for the expiry client's short grant to end (no moved clock).

import assert from "node:assert/strict";
import { test } from "node:test";
import type { LifecycleFixture } from "../src/harness/lifecycle-deployment.ts";
import { assessPlan, buildAssessmentPlan, legacyAssertionResults } from "../src/report/plan.ts";
import type { CaseResult } from "../src/report/result.ts";
import { LIFECYCLE_ORDERING_CASES } from "../src/tests/lifecycle-ordering.ts";
import { realExpiry } from "../src/tests/lifecycle-real-expiry.ts";
import { LIFECYCLE_RECORDED_EVENT_CASES } from "../src/tests/lifecycle-recorded-events.ts";
import { LIFECYCLE_REVOCATION_CASES } from "../src/tests/lifecycle-revocation.ts";
import { lifecycleTarget, runWithWireEdit, unchanged } from "./fixtures/lifecycle-target.ts";

realExpiry.lifetimeMs = 3000;
realExpiry.marginMs = 500;

const RECORD = "D1-4";
const CASE = "AS-44/D1-stale-replica-never-promotes-obsolete-advance-election";
const subject = { id: "fake adapter", version: "0", limits: [] };
const plan = buildAssessmentPlan({ roles: ["authorization-server"] });
const ALL = [...LIFECYCLE_ORDERING_CASES, ...LIFECYCLE_RECORDED_EVENT_CASES, ...LIFECYCLE_REVOCATION_CASES];
const find = (suffix: string) => {
  const found = ALL.find(({ caseId }) => caseId.endsWith(`/${suffix}`));
  assert.ok(found, suffix);
  return found;
};
const STALE = "D1-stale-replica-never-promotes-obsolete-advance-election";
const UNAVAILABLE = /temporarily_unavailable/u;
const SHORT_WINDOW = /short-lived-grant-window/u;
const NO_REPLICA_CONTROL = /freezeLifecycleReplica/u;
/** The stand-in without its replica: the deployment has only its declared main-store restore. */
const noReplica =
  (more: (fixture: LifecycleFixture) => Partial<LifecycleFixture> = () => ({})) =>
  (fixture: LifecycleFixture) =>
    ({ freezeLifecycleReplica: undefined, ...more(fixture) }) as Partial<LifecycleFixture>;
const lifecycleReads = (run: CaseResult) =>
  (run.evidence ?? []).filter((row) => JSON.stringify(row).includes("lifecycle")).length;

function caseResult(verdict: object): CaseResult {
  return { caseId: CASE, assertion: "x", evidence: [], ...verdict, byRecord: { [RECORD]: verdict } } as never;
}

test("D1-4 is planned from the stale-replica case only", () => {
  const items = plan.cases.filter(({ requirement }) => requirement.id === RECORD);
  assert.deepEqual(
    items.map(({ caseId }) => caseId),
    [`${CASE}@${RECORD}`]
  );
});

test("D1-4 restore leg: a restored store that refuses with temporarily_unavailable after the scheduled end passes, citing the replies", async () => {
  const result = await runWithWireEdit(find(STALE), lifecycleTarget(noReplica()), unchanged);
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  assert.ok(lifecycleReads(result) >= 3, JSON.stringify(result.evidence));
  assert.match(JSON.stringify(result.evidence), UNAVAILABLE);
});

test("D1-4 restore leg: the exact authoritative instruction after the scheduled end passes", async () => {
  // A restore that leaves the authoritative history in place: the answer is the immediate instruction itself.
  const result = await runWithWireEdit(
    find(STALE),
    lifecycleTarget(noReplica(() => ({ restoreMain: async () => undefined }))),
    unchanged
  );
  assert.equal(result.outcome, "pass", JSON.stringify(result));
  assert.doesNotMatch(JSON.stringify(result.evidence), UNAVAILABLE);
});

test("D1-4 restore leg: a restored store that serves its stale advance election fails", async () => {
  const result = await runWithWireEdit(
    find(STALE),
    lifecycleTarget(noReplica(), "restore-adopts-stale-election"),
    unchanged
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
  assert.ok(lifecycleReads(result) >= 3, JSON.stringify(result.evidence));
});

test("D1-4 restore leg: an arrangement slower than the short grant is Not run, with the replies kept", async () => {
  const slow = noReplica((fixture) => ({
    captureMain: async () => {
      await new Promise((resolve) => setTimeout(resolve, realExpiry.lifetimeMs));
      return (fixture.captureMain as () => Promise<string>)();
    },
  }));
  const result = await runWithWireEdit(find(STALE), lifecycleTarget(slow), unchanged);
  assert.equal(result.outcome, "not-run", JSON.stringify(result));
  assert.match(JSON.stringify(result), SHORT_WINDOW);
  assert.ok((result.evidence ?? []).length > 0);
});

test("D1-4: with neither a replica nor restore controls the case is Not run naming freezeLifecycleReplica", async () => {
  const result = await runWithWireEdit(
    find(STALE),
    lifecycleTarget(
      noReplica(() => ({ captureMain: undefined, restoreMain: undefined }) as unknown as Partial<LifecycleFixture>)
    ),
    unchanged
  );
  assert.equal(result.outcome, "not-run", JSON.stringify(result));
  assert.match(JSON.stringify(result), NO_REPLICA_CONTROL);
});

test("family delete without a replica: the measured legs pass, so the case is Not run naming freezeLifecycleReplica, with their replies", async () => {
  const result = await runWithWireEdit(
    find("P4-family-delete-survives-takeover-and-reopen"),
    lifecycleTarget(noReplica()),
    unchanged
  );
  assert.equal(result.outcome, "not-run", JSON.stringify(result));
  assert.match(JSON.stringify(result), NO_REPLICA_CONTROL);
  assert.ok((result.evidence ?? []).length >= 2, JSON.stringify(result.evidence));
});

test("family delete without a replica: a reopen that loses the owner's receipt still fails", async () => {
  const result = await runWithWireEdit(
    find("P4-family-delete-survives-takeover-and-reopen"),
    lifecycleTarget(noReplica(), "forget-family-receipt-on-reopen"),
    unchanged
  );
  assert.equal(result.outcome, "fail", JSON.stringify(result));
});

test("in-flight takeover without a replica is Not run naming the control", async () => {
  const result = await runWithWireEdit(
    find("D1-in-flight-introspection-rechecks-history-at-takeover"),
    lifecycleTarget(noReplica()),
    unchanged
  );
  assert.equal(result.outcome, "not-run", JSON.stringify(result));
  assert.match(JSON.stringify(result), NO_REPLICA_CONTROL);
});

test("D1-4: a replica that serves the old election fails", () => {
  const verdict = { outcome: "fail", detail: "The stale replica exposed an obsolete or inferred erasure instruction." };
  const legacy = legacyAssertionResults(plan, [caseResult(verdict)]).filter(
    ({ caseId }) => caseId === `${CASE}@${RECORD}`
  );
  const report = assessPlan({ subject, plan, results: legacy });
  const row = report.records.find(({ record }) => record.id === RECORD);
  assert.ok(row?.state === "selected" && row.verdict === "fail", JSON.stringify(row));
});
