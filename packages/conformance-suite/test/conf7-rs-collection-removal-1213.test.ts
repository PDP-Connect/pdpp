// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import type { OwnerRemovalReceipt } from "../src/harness/collection-removal-receipts.ts";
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

const record = sha("6"), control = sha("7"), instance = sha("8"), query = sha("9");
const binding = { record, control, instance, query };
function removal(cause: "deleted" | "left_query", selected = binding) {
  const { record, control, instance, query } = selected;
  const at = (leg: string, order: number) => ({ ...clock(cause + "-" + leg, order),
    recordDigest: record, instanceDigest: instance, queryDigest: query, controlDigest: control });
  return {
    action: { ...at("action", 2), provenance: "independent-owner-change", cause, accepted: true },
    before: { ...at("before", 1), provenance: "owner-query-readback", recordDigests: [record, control] },
    after: { ...at("after", 3), provenance: "owner-query-readback", recordDigests: [control] },
    store: { ...at("store", 4), provenance: "authoritative-live-store-readback", access: "outside-product-read-only",
      recordDigests: cause === "deleted" ? [control] : [record, control] },
    tombstones: { ...at("tombstones", 5), provenance: "ordinary-owner-tombstone-readback", rows: [
      { object: "record", id: record, instance_id: instance, stream: key.streamDigest, deleted: true, removal: cause,
        ...(cause === "deleted" ? { deleted_at: "2026-01-01T00:00:00Z", emitted_at: "2026-01-01T00:00:01Z" } : {}) },
    ] },
  } as const;
}
const captured = { provenance: "independent-authorized-capture", deleted: removal("deleted"),
  leftQuery: removal("left_query") } as const;
const ownerRemovalCaseId = "RS-20d/captured-owner-removal-reasons";
function ownerRemovalCase() {
  const probe = FAMILY_CASES.resources?.find(({ caseId }) => caseId === ownerRemovalCaseId);
  assert.ok(probe);
  return probe;
}
const receiptFamily = (receipt: unknown, beforeCase?: () => Promise<void>) =>
  ({ reviewReceipts: { ownerRemoval: receipt }, beforeCase }) as unknown as ResourcesFamily;
async function resourceOutcomes(receipt: unknown) {
  const measured = receiptFamily(receipt);
  return Object.fromEntries((await runFamilyAssertions(ownerRemovalCase(), {
    families: { resources: measured },
    disposableTarget: { matches: () => false, open: never },
  })).map((row) => [row.caseId.split("@").at(-1) ?? row.caseId, row] as const));
}

const narrowing: NonNullable<OwnerRemovalReceipt["ownerQueryNarrowing"]> = {
  ...clock("independent-owner-metadata", 6), provenance: "owner-stream-metadata-readback", rangeFilterFields: [],
};
const deletionWithNarrowing: OwnerRemovalReceipt = {
  provenance: "independent-authorized-capture", deleted: captured.deleted, ownerQueryNarrowing: narrowing,
};

function assertPermanenceStillNeedsStatement(row: AssertionResult | undefined): void {
  assert.ok(row?.outcome === "not-run");
  assert.ok("observedPass" in row && row.observedPass === true);
  assert.equal(row.reason.code, "input:statement-list");
  assert.ok(row.evidence?.some(({ source }) => source === "Independent live-store readback"));
}

test("a passed deletion plus independent no-range metadata leaves only the left-query statement", async () => {
  const rows = await resourceOutcomes(deletionWithNarrowing);
  const owner = rows["RS-20d"];
  assert.ok(owner?.outcome === "not-run");
  assert.ok("observedPass" in owner && owner.observedPass === true);
  assert.equal(owner.reason.code, "input:statement-list");
  assert.match(owner.reason.text, /left_query/u);
  assert.ok(owner.evidence?.some(({ source, observation }) =>
    source === "Owner stream metadata readback" && /declared no range filter/u.test(observation)));
  assertPermanenceStillNeedsStatement(rows["8.14-3"]);
});

test("range metadata only qualifies the exact complete deletion binding with its own later observation", async () => {
  const gaps: readonly (readonly [string, Partial<typeof narrowing>])[] = [
    ["range filter declared", { rangeFilterFields: ["fixture-time-field"] }],
    ["before the deletion", { order: 0 }],
    ["reused alias", { alias: captured.deleted.store.alias }],
    ["another build", { build: "unrelated-build" }],
    ["another source", { sourceDigest: sha("a") }],
    ["another stream", { streamDigest: sha("a") }],
    ["another owner scope", { ownerScopeDigest: sha("a") }],
  ];
  for (const [label, mismatch] of gaps) {
    const rows = await resourceOutcomes({
      ...deletionWithNarrowing, ownerQueryNarrowing: { ...narrowing, ...mismatch },
    });
    const owner = rows["RS-20d"];
    assert.ok(owner?.outcome === "not-run", label);
    assert.equal(owner.reason.code, "control:resources.reviewReceipts.ownerRemoval", label);
    assert.notEqual("observedPass" in owner && owner.observedPass, true, label);
    assertPermanenceStillNeedsStatement(rows["8.14-3"]);
  }
});

test("no-range metadata cannot promote a contradicted deletion tombstone", async () => {
  const deleted = captured.deleted;
  const rows = await resourceOutcomes({
    ...deletionWithNarrowing,
    deleted: { ...deleted, tombstones: {
      ...deleted.tombstones, rows: [{ ...deleted.tombstones.rows[0], removal: "left_query" }],
    } },
  });
  const owner = rows["RS-20d"];
  assert.ok(owner?.outcome === "fail");
  assert.ok(owner.evidence?.some(({ source }) => source === "Ordinary owner tombstone readback"));
  assertPermanenceStillNeedsStatement(rows["8.14-3"]);
});

test("owner removal uses the measured family without a match and only the disposable family with a match", async () => {
  const events: string[] = [];
  const measured = receiptFamily(captured, async () => { events.push("measured"); });
  const disposable = receiptFamily(deletionWithNarrowing, async () => { events.push("disposable"); });
  const probe = ownerRemovalCase();
  const [measuredOwner] = await runFamilyAssertions(probe, {
    families: { resources: measured },
    disposableTarget: {
      matches: (caseId) => { assert.equal(caseId, ownerRemovalCaseId); events.push("no-match"); return false; },
      open: never,
    },
  });
  assert.equal(measuredOwner?.outcome, "pass");
  assert.deepEqual(events, ["no-match", "measured"]);
  events.length = 0;
  const [isolatedOwner] = await runFamilyAssertions(probe, {
    families: { resources: measured },
    disposableTarget: {
      matches: (caseId) => { assert.equal(caseId, ownerRemovalCaseId); events.push("match"); return true; },
      open: async (caseId) => {
        assert.equal(caseId, ownerRemovalCaseId);
        events.push("open");
        return {
          adapter: { families: { resources: disposable } } as unknown as TargetAdapter,
          streams: [],
          arrange: async () => { events.push("arrange"); return []; },
          close: async () => { events.push("close"); },
        };
      },
    },
  });
  assert.ok(isolatedOwner?.outcome === "not-run");
  assert.ok("observedPass" in isolatedOwner && isolatedOwner.observedPass === true);
  assert.equal(isolatedOwner.reason.code, "input:statement-list");
  assert.deepEqual(events, ["match", "open", "arrange", "disposable", "close"]);
});

test("no saved owner removal receipt leaves each exact row without its required control", async () => {
  const rows = await resourceOutcomes(undefined);
  assert.deepEqual(Object.keys(rows), ["RS-20d", "8.14-3"]);
  for (const id of ["RS-20d", "8.14-3"] as const) {
    const row = rows[id];
    assert.ok(row?.outcome === "not-run");
    assert.equal(row.reason.code, "control:resources.reviewReceipts.ownerRemoval");
  }
  const owner = rows["RS-20d"];
  const permanence = rows["8.14-3"];
  assert.ok(owner?.outcome === "not-run" && permanence?.outcome === "not-run");
  assert.match(owner.reason.text, /Matched owner query, live-store and tombstone readbacks/u);
  assert.match(permanence.reason.text, /unchanged query and live-store readbacks of the same record/u);
});

test("captured owner tombstones decide both reasons, but observed deletion is not a permanence commitment", async () => {
  const result = await resourceOutcomes(captured);
  assert.equal(result["RS-20d"]?.outcome, "pass");
  assert.equal(result["8.14-3"]?.outcome, "not-run");
  assert.equal(result["8.14-3"] && "observedPass" in result["8.14-3"] && result["8.14-3"].observedPass, true);
});

test("query omission never proves store removal or a correct owner-tombstone reason", async () => {
  const missing = await resourceOutcomes({ ...captured, deleted: { ...captured.deleted, store: undefined } });
  const replay = await resourceOutcomes({ ...captured, deleted: { ...captured.deleted, store: {
    ...captured.deleted.store, alias: captured.deleted.after.alias,
  } } });
  assert.equal(replay["8.14-3"]?.outcome, "not-run");
  const foreign = Object.fromEntries(Object.entries(captured.leftQuery)
    .map(([leg, value]) => [leg, { ...value, build: "another-build" }]));
  assert.equal((await resourceOutcomes({ ...captured, leftQuery: foreign }))["RS-20d"]?.outcome, "not-run");
  assert.equal(missing["RS-20d"]?.outcome, "not-run");
  assert.equal(missing["8.14-3"]?.outcome, "not-run");
  const finite = missing["8.14-3"];
  assert.ok(finite && "evidence" in finite && finite.evidence?.some(({ observation }) => /omitted/u.test(observation)));
  assert.notEqual(missing["8.14-3"] && "observedPass" in missing["8.14-3"] && missing["8.14-3"].observedPass, true);

  const retained = await resourceOutcomes({ ...captured, deleted: { ...captured.deleted, store: {
    ...captured.deleted.store, recordDigests: [record, control],
  } } });
  assert.equal(retained["8.14-3"]?.outcome, "fail");
});

test("a membership list without independently qualified read-only access cannot decide either removal rule", async () => {
  for (const access of [undefined, "product-api", "outside-product-writable"]) {
    const deleted = await resourceOutcomes({ ...captured, deleted: { ...captured.deleted,
      store: { ...captured.deleted.store, access },
    } });
    assert.equal(deleted["RS-20d"]?.outcome, "not-run");
    const unobserved = deleted["8.14-3"];
    assert.ok(unobserved?.outcome === "not-run" && !("observedPass" in unobserved));

    const left = await resourceOutcomes({ ...captured, leftQuery: { ...captured.leftQuery,
      store: { ...captured.leftQuery.store, access },
    } });
    assert.equal(left["RS-20d"]?.outcome, "not-run");
    const separatelyObserved = left["8.14-3"];
    assert.ok(separatelyObserved?.outcome === "not-run" &&
      "observedPass" in separatelyObserved && separatelyObserved.observedPass === true);
  }
});

test("the ordinary left-query row is required only after the record is observed to remain in the store", async () => {
  const left = captured.leftQuery;
  const emptiedReadback = await resourceOutcomes({ ...captured, leftQuery: { ...left,
    tombstones: { ...left.tombstones, rows: [] },
  } });
  assert.equal(emptiedReadback["RS-20d"]?.outcome, "fail");

  const missingStoreWitness = await resourceOutcomes({ ...captured, leftQuery: { ...left,
    store: { ...left.store, recordDigests: [control] },
  } });
  assert.equal(missingStoreWitness["RS-20d"]?.outcome, "not-run");

  const falseDeletion = await resourceOutcomes({ ...captured, leftQuery: { ...left,
    tombstones: { ...left.tombstones, rows: [{ ...left.tombstones.rows[0],
      removal: "deleted", deleted_at: "2026-01-01T00:00:00Z", emitted_at: "2026-01-01T00:00:01Z",
    }] },
  } });
  assert.equal(falseDeletion["RS-20d"]?.outcome, "fail");
});

test("neither ordinary owner tombstone may carry evidence, even an empty member", async () => {
  for (const arm of ["deleted", "leftQuery"] as const) {
    const trial = captured[arm];
    const result = await resourceOutcomes({ ...captured, [arm]: { ...trial,
      tombstones: { ...trial.tombstones, rows: [{ ...trial.tombstones.rows[0], evidence: [] }] },
    } });
    assert.equal(result["RS-20d"]?.outcome, "fail");
  }
});

test("a tombstone for the wrong record is foreign and matched wrong reason or deletion times fail", async () => {
  const left = captured.leftQuery;
  const row = left.tombstones.rows[0];
  const withRow = (value: object) => resourceOutcomes({ ...captured, leftQuery: {
    ...left, tombstones: { ...left.tombstones, rows: [value] },
  } });
  assert.equal((await withRow({ ...row, id: sha("a") }))["RS-20d"]?.outcome, "not-run");
  assert.equal((await withRow({ ...row, removal: "deleted" }))["RS-20d"]?.outcome, "fail");
  assert.equal((await withRow({ ...row, deleted_at: "2026-01-01T00:00:00Z" }))["RS-20d"]?.outcome, "fail");
});

// Each arm is a separate saved observation of the same synthetic subject and unchanged query.
for (const key of ["record", "control", "instance", "query"] as const) {
  test(`owner tombstone reasons do not combine across unmatched ${key} bindings`, async () => {
    const left = removal("left_query", { ...binding, [key]: sha("a") });
    const outcomes = await resourceOutcomes({ ...captured, leftQuery: left });
    assert.equal(outcomes["RS-20d"]?.outcome, "not-run");
    const permanence = outcomes["8.14-3"];
    assert.ok(permanence?.outcome === "not-run" && "observedPass" in permanence && permanence.observedPass === true);
  });
}

test("observations borrowed between removal arms do not complete the reason pair", async () => {
  const left = captured.leftQuery;
  const result = await resourceOutcomes({ ...captured, leftQuery: {
    ...left, after: { ...left.after, alias: captured.deleted.after.alias },
  } });
  assert.equal(result["RS-20d"]?.outcome, "not-run");
  const permanence = result["8.14-3"];
  assert.ok(permanence?.outcome === "not-run" && "observedPass" in permanence && permanence.observedPass === true);
});

test("a client response does not substitute for a paired owner observation", async () => {
  const owner = collection.after.owner;
  const minimum = { ...collection, after: { ...collection.after, owner: { ...owner, provenance: "client-list-readback" } } };
  assert.equal((await minimumOutcome(minimum)).outcome, "not-run");
  const left = captured.leftQuery;
  const result = await resourceOutcomes({ ...captured, leftQuery: {
    ...left, after: { ...left.after, provenance: "client-query-readback" },
  } });
  assert.equal(result["RS-20d"]?.outcome, "not-run");
});

test("a left-query tombstone cannot carry an emitted deletion time", async () => {
  const left = captured.leftQuery;
  const result = await resourceOutcomes({ ...captured, leftQuery: {
    ...left, tombstones: { ...left.tombstones, rows: [
      { ...left.tombstones.rows[0], emitted_at: "2026-01-01T00:00:00Z" },
    ] },
  } });
  assert.equal(result["RS-20d"]?.outcome, "fail");
});
