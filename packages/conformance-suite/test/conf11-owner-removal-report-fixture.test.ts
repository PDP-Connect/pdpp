// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import type { AuthorizationFamily } from "../src/harness/families/authorization.ts";
import type { ResourcesFamily } from "../src/harness/families/resources.ts";
import { familyPlanItems, runFamilyAssertions } from "../src/harness/runner.ts";
import { assessPlan, buildAssessmentPlan } from "../src/report/plan.ts";
import { INPUT } from "../src/report/verdict.ts";
import {
  CAPTURED_MINIMUM_COLLECTION_CASE,
  CAPTURED_OWNER_REMOVAL_CASE,
} from "../src/tests/collection-removal-evidence.ts";
import { ownerRemovalExport, type OwnerRemovalReportFixture } from "./fixtures/conf11-owner-removal-report-export.ts";

const never = (): never => assert.fail("passive report fixtures cannot arrange, contact, or change a target");
// Both cases may now run on a throwaway server (198f0ef995, 7a32a07bb3), so a case is no longer receipt-only. The
// passive report offers no throwaway server: nothing matches, so nothing opens, and each case reads its receipts.
// A run that is not receipt-only returns the family's store to its fixture first; these report inputs hold no store.
const noop = () => Promise.resolve();
const disposableTarget = { matches: () => false, open: never };
const collectionCase = CAPTURED_MINIMUM_COLLECTION_CASE;
const removalCase = CAPTURED_OWNER_REMOVAL_CASE;
const plan = buildAssessmentPlan({
  roles: ["authorization-server", "resource-server"],
  records: [...collectionCase.requirements, ...removalCase.requirements],
  cases: [...familyPlanItems(collectionCase), ...familyPlanItems(removalCase)],
  notTested: [],
});

async function readFixture(fixture: OwnerRemovalReportFixture) {
  assert.equal(fixture.scope, "synthetic-report-input");
  const authorization = {
    minimumCollectionEvidence: fixture.collection,
    beforeCase: noop,
  } as unknown as AuthorizationFamily;
  const resources = {
    reviewReceipts: { ownerRemoval: fixture.removal },
    beforeCase: noop,
  } as unknown as ResourcesFamily;
  const results = [
    ...await runFamilyAssertions(collectionCase, { families: { authorization }, disposableTarget }),
    ...await runFamilyAssertions(removalCase, { families: { resources }, disposableTarget }),
  ];
  const report = assessPlan({
    subject: { id: "disposable-report-fixture", version: "fixture-v1", limits: [] },
    plan,
    results,
  });
  return { results, report };
}

async function rowVerdict(fixture: OwnerRemovalReportFixture, id: string) {
  const { report } = await readFixture(fixture);
  const row = report.records.find(({ record }) => record.id === id);
  assert.ok(row?.state === "selected", id);
  return row.verdict;
}

test("the offline report keeps the two owner-empty collection states on their separate receipt route", async () => {
  const packet = ownerRemovalExport();
  assert.equal(await rowVerdict(packet, "6.15-18"), "pass");
  assert.equal(await rowVerdict({ ...packet, removal: undefined }, "6.15-18"), "pass");
  assert.ok(packet.collection);
  const { after, ...beforeOnly } = packet.collection;
  assert.ok(after);
  assert.equal(await rowVerdict({ ...packet, collection: beforeOnly }, "6.15-18"), "not-run");
  assert.equal(await rowVerdict({ ...packet, collection: undefined }, "RS-20d"), "pass");
});

test("the offline report requires two consistent arms and distinct same-target owner readbacks", async () => {
  const packet = ownerRemovalExport();
  assert.equal(await rowVerdict(packet, "RS-20d"), "pass");
  const removal = packet.removal;
  assert.ok(removal?.deleted?.store && removal.leftQuery?.store && removal.leftQuery.after);
  const { deleted, leftQuery, ...source } = removal;
  const { store: leftStore, ...queryOnly } = leftQuery;
  const deletedStore = deleted.store;
  assert.ok(leftStore && deletedStore);
  assert.equal(await rowVerdict({ ...packet, removal: { ...source, deleted } }, "RS-20d"), "not-run");
  assert.equal(await rowVerdict({
    ...packet, removal: { ...removal, leftQuery: { ...leftQuery, store: { ...leftStore, ownerScopeDigest: "f".repeat(64) } } },
  }, "RS-20d"), "not-run");
  assert.equal(await rowVerdict({
    ...packet, removal: { ...removal, leftQuery: { ...leftQuery, store: { ...leftStore, alias: deletedStore.alias } } },
  }, "RS-20d"), "not-run");
  assert.equal(await rowVerdict({
    ...packet, removal: { ...removal, leftQuery: queryOnly },
  }, "RS-20d"), "not-run");
});

test("a left-query tombstone with either deletion time contradicts the independently recorded reason", async () => {
  const packet = ownerRemovalExport();
  const removal = packet.removal;
  assert.ok(removal?.leftQuery?.tombstones);
  const left = removal.leftQuery;
  const tombstones = left.tombstones;
  assert.ok(tombstones);
  for (const time of ["deleted_at", "emitted_at"]) {
    const malformed: NonNullable<typeof tombstones> = {
      ...tombstones,
      rows: tombstones.rows.map((row) => ({ ...row, [time]: "2035-01-01T00:00:00Z" })),
    };
    assert.equal(await rowVerdict({
      ...packet, removal: { ...removal, leftQuery: { ...left, tombstones: malformed } },
    }, "RS-20d"), "fail");
  }
});

test("finite deletion readback and synthetic retention labels cannot establish permanence", async () => {
  const packet = ownerRemovalExport();
  const { retention, permanence } = packet.separateAssertions;
  assert.equal(retention.kind, "fixture-retention-assertion");
  assert.equal(permanence.kind, "fixture-permanence-assertion");
  assert.deepEqual(retention.binding, permanence.binding);
  assert.notEqual(retention.recorder, permanence.recorder);
  assert.notEqual(retention.receipt, permanence.receipt);
  assert.equal(retention.binding.recordDigest, packet.removal?.deleted?.action.recordDigest);
  const { results } = await readFixture(packet);
  const erased = results.find(({ caseId }) => caseId.endsWith("@8.14-3"));
  assert.ok(erased?.outcome === "not-run");
  assert.ok("observedPass" in erased, "the finite observation must be retained separately");
  assert.equal(erased.observedPass, true);
  assert.equal(erased.reason.code, `input:${INPUT.statementList}`);
  assert.match(erased.reason.text, /finite live-store readback/u);
  assert.equal(await rowVerdict(packet, "8.14-3"), "not-run");
});
