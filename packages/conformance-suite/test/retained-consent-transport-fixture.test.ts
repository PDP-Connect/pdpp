// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import test from "node:test";
import {
  judgeRetainedDeclarationFloors,
  judgeRetainedFloor,
  judgeRetainedRecipientTerms,
} from "../src/harness/retained-consent-binding.ts";
import { retainedConsentTransportFixture } from "./fixtures/retained-consent-transport.ts";

test("separate fixture observations distinguish the older, approved and later declaration floors", () => {
  const { declarations, review, readRetained } = retainedConsentTransportFixture();
  const [older, approved, current] = declarations;
  assert.equal(new Set(declarations.map(({ observationId }) => observationId)).size, 3);
  assert.equal(new Set(declarations.map(({ revision }) => revision)).size, 3);
  assert.equal(approved.revision, review.declarationRevision);
  assert.ok(older.ordinal < approved.ordinal && approved.ordinal < review.ordinal && review.ordinal < current.ordinal);
  const rows = readRetained(review);
  assert.ok(rows);
  assert.notEqual(rows[0].observationId, rows[1].observationId);
  assert.ok(rows[0].ordinal > review.ordinal && rows[1].ordinal > review.ordinal);
  for (const [index, row] of rows.entries()) {
    const previous = older.floors[index];
    const selected = approved.floors[index];
    const latest = current.floors[index];
    assert.ok(previous && selected && latest);
    assert.equal(judgeRetainedFloor(row.record, { ...review, ...selected }), "pass");
    assert.equal(judgeRetainedFloor(row.record, { ...review, ...previous }), "fail");
    assert.equal(judgeRetainedFloor(row.record, { ...review, ...latest }), "fail");
  }
  assert.notEqual(rows[0].record.floor?.stream, rows[1].record.floor?.stream);
});

test("retained fixture controls return no evidence without the same owner grant and review", () => {
  const { declarations, review, expectedTerms, readRetained } = retainedConsentTransportFixture();
  for (const scope of [
    null,
    { ...review, ownerAuthorized: false },
    { ...review, grantId: "a-different-fixture-grant" },
    { ...review, subjectAlias: "a-different-fixture-owner" },
    { ...review, revision: "a-different-fixture-review" },
  ]) {
    const rows = readRetained(scope);
    assert.equal(rows, null);
    assert.equal(judgeRetainedFloor(undefined, { ...review, ...declarations[1].floors[0] }), "not-run");
    assert.equal(judgeRetainedRecipientTerms(undefined, expectedTerms, review), "not-run");
  }
});

test("terms are compared from an independent input on the same grant with exact ID, version and source", () => {
  const { review, expectedTerms, readRetained } = retainedConsentTransportFixture();
  const rows = readRetained(review);
  assert.ok(rows);
  const record = rows[0].record;
  const terms = record.terms;
  assert.ok(terms);
  assert.notStrictEqual(terms, expectedTerms.terms);
  assert.equal(judgeRetainedRecipientTerms(record, expectedTerms, review), "pass");
  for (const replacement of [
    { ...terms, id: "different-terms-id" },
    { ...terms, version: "different-terms-version" },
    { ...terms, source: "recipient-standing" as const },
  ]) {
    assert.equal(judgeRetainedRecipientTerms({ ...record, terms: replacement }, expectedTerms, review), "fail");
  }
  assert.equal(judgeRetainedRecipientTerms(
    record,
    { ...expectedTerms, grantId: "a-different-fixture-grant" },
    review,
  ), "not-run");
});

test("file-shaped transport supplies the actual landed join without treating the later catalog as approved", () => {
  const { review, expectedTerms, readRetained, joinRetainedEvidence } = retainedConsentTransportFixture();
  const joined = joinRetainedEvidence(review);
  assert.ok(joined);
  const { prior, approved, later, approval, readbacks } = joined;
  assert.equal(judgeRetainedDeclarationFloors(joined), "pass");
  assert.notEqual(later.revision, approved.revision);
  assert.equal(judgeRetainedRecipientTerms(readbacks[0], expectedTerms, approval), "pass");
  assert.equal(judgeRetainedDeclarationFloors({ ...joined, approved: later }), "not-run");
  assert.equal(judgeRetainedDeclarationFloors({ ...joined, prior: later }), "not-run");
  assert.equal(judgeRetainedDeclarationFloors({ ...joined, readbacks: [readbacks[0], null] }), "not-run");
  assert.equal(judgeRetainedDeclarationFloors({
    ...joined,
    readbacks: [readbacks[0], { ...readbacks[1], observationId: readbacks[0].observationId }],
  }), "not-run");
  assert.equal(judgeRetainedDeclarationFloors({
    ...joined,
    readbacks: [readbacks[0], { ...readbacks[1], revision: prior.revision, floor: prior.floors[1] }],
  }), "fail");
  const other = { ...review, subjectAlias: "other-fixture-owner" };
  assert.equal(readRetained(other), null);
  assert.equal(joinRetainedEvidence(other), null);
  assert.equal(joinRetainedEvidence({ ...review, ownerAuthorized: false }), null);
});
