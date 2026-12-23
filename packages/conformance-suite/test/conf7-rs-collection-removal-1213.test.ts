// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { AssertionResult } from "../src/report/result.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";

const sha = (digit: string) => digit.repeat(64);
const key = { build: "offline-fixture", sourceDigest: sha("1"), streamDigest: sha("2"), ownerScopeDigest: sha("3") };
const clock = (alias: string, order: number) => ({ ...key, alias, order, complete: true });
const minimum = sha("4");
const request = sha("5");
function arm(tag: string, order: number, state: "complete" | "not-complete") {
  return {
    owner: { ...clock(tag + "-owner", order), provenance: "owner-list-readback", liveCount: 0 },
    declaration: { ...clock(tag + "-declaration", order + 1), provenance: "independent-collection-declaration", state },
    approval: { ...clock(tag + "-approval", order + 2), provenance: "observed-authorization-approval",
      minimumDigest: minimum, requestDigest: request, outcome: "issued", grantedMinimumDigest: minimum },
  } as const;
}
const collection = { provenance: "independent-authorized-capture", before: arm("before", 1, "not-complete"),
  after: arm("after", 4, "complete") } as const;
const never = () => { throw new Error("offline receipt cases must not run target setup or network controls"); };
const disposableTarget = { matches: never, open: never };
async function minimumOutcome(receipt: unknown, capture?: unknown) {
  const probe = FAMILY_CASES.authorization?.find(({ caseId }) =>
    caseId === "6.15-18/minimum-independent-of-captured-collection-state");
  assert.ok(probe);
  const authorization = { minimumCollectionEvidence: receipt, minimumCollectionCapture: capture } as unknown as AuthorizationFamily;
  const [row] = await runFamilyAssertions(probe, {
    families: { ["authorization"]: authorization },
    disposableTarget: { matches: () => false, open: never },
  });
  assert.ok(row);
  return row;
}

test("an independently empty stream gets the same minimum across completeness states", async () => {
  assert.equal((await minimumOutcome(collection)).outcome, "pass");
  assert.equal((await minimumOutcome(undefined)).outcome, "not-run");
  const after = collection.after;
  for (const invalid of [
    { ...after, declaration: undefined },
    { ...after, declaration: { ...after.declaration, alias: after.owner.alias } },
    { ...after, owner: { ...after.owner, liveCount: 1 } },
    { ...after, approval: { ...after.approval, minimumDigest: sha("a") } },
  ]) assert.equal((await minimumOutcome({ ...collection, after: invalid })).outcome, "not-run");
});

test("an independently matched approval that changes the minimum fails", async () => {
  const after = collection.after;
  assert.equal((await minimumOutcome({ ...collection, after: {
    ...after, approval: { ...after.approval, grantedMinimumDigest: sha("a") },
  } })).outcome, "fail");
});

const recordingBinding = { ...key, captureDigest: sha("b"), anchorAlias: "fixture-independent-comparison", requestDigest: request, minimumDigest: minimum };
const recordingLegs = (phase: "before" | "after", group: typeof collection.before | typeof collection.after, offset: number) =>
  Object.entries(group).map(([kind, observation], index) => ({
    ...observation, phase, observerAlias: "fixture-independent-" + kind,
    captureDigest: recordingBinding.captureDigest, receiptDigest: sha("cdefab"[offset + index] as string),
  }));
const minimumRecording = {
  provenance: "approved-minimum-collection-recording",
  binding: recordingBinding,
  observations: [...recordingLegs("before", collection.before, 0), ...recordingLegs("after", collection.after, 3)].reverse(),
};

test("the native minimum recorder binds independently captured empty reads, declarations and approvals", async () => {
  assert.equal((await minimumOutcome(undefined, minimumRecording)).outcome, "pass");
});

test("the native minimum recorder refuses incomplete, unbound or reused observations without legacy fallback", async () => {
  const { observations } = minimumRecording;
  const [afterApproval, afterDeclaration, afterOwner] = observations;
  assert.ok(afterApproval && afterDeclaration && afterOwner);
  for (const malformed of [
    { ...minimumRecording, observations: observations.slice(1) },
    { ...minimumRecording, binding: { ...recordingBinding, build: "other-fictional-release" } },
    { ...minimumRecording, binding: { ...recordingBinding, requestDigest: sha("7") } },
    { ...minimumRecording, observations: observations.map((item) => item === afterOwner ? { ...item, complete: false } : item) },
    { ...minimumRecording, observations: observations.map((item) => item === afterOwner ? { ...item, streamDigest: sha("7") } : item) },
    { ...minimumRecording, observations: observations.map((item) => item === afterDeclaration ? { ...item, observerAlias: afterOwner.observerAlias } : item) },
    { ...minimumRecording, observations: observations.map((item) => item === afterDeclaration ? { ...item, receiptDigest: afterOwner.receiptDigest } : item) },
    { ...minimumRecording, observations: observations.map((item) => item === afterDeclaration ? { ...item, captureDigest: sha("7") } : item) },
  ]) assert.equal((await minimumOutcome(collection, malformed)).outcome, "not-run");
});

test("the native minimum recorder preserves adverse matched approvals and does not decide on silence", async () => {
  const withAfterApproval = (outcome: string, grantedMinimumDigest: string | null) => ({
    ...minimumRecording,
    observations: minimumRecording.observations.map((item) => item.phase === "after" && item.provenance === "observed-authorization-approval"
      ? { ...item, outcome, grantedMinimumDigest }
      : item),
  });
  assert.equal((await minimumOutcome(collection, withAfterApproval("refused", null))).outcome, "fail");
  assert.equal((await minimumOutcome(collection, withAfterApproval("issued", sha("7")))).outcome, "fail");
  assert.equal((await minimumOutcome(collection, withAfterApproval("non-decision", null))).outcome, "not-run");
});
