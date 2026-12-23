// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PairwiseEntityTable } from "../src/harness/pairwise-entity-table.ts";
import { joinIdentityEvidenceFixtures } from "./fixtures/conf12-identity-evidence-join.ts";
import {
  ANCHOR_GRANT,
  CLIENT,
  ELECTION_INVENTORY,
  idTokenSubjectAbsence,
  pairwiseTestInventory,
  type ElectionInventory,
  type ElectionObservation,
} from "./fixtures/plan10-identity-election.ts";

const otherClient = "fictional-receiving-client-b";
const otherBefore = {
  review: { clientId: otherClient, subjectId: "fictional-issued-subject-b" },
  artifact: { clientId: otherClient, subjectId: "fictional-issued-subject-b" },
  retained: { clientId: otherClient, subjectId: "fictional-issued-subject-b" },
  issuedSubject: "fictional-issued-subject-b",
} satisfies ElectionObservation;
const otherAfter = {
  review: { clientId: otherClient, subjectId: "fictional-issued-subject-b" },
  artifact: { clientId: otherClient, subjectId: "fictional-issued-subject-b" },
  retained: { clientId: otherClient, subjectId: "fictional-issued-subject-b" },
  issuedSubject: "fictional-issued-subject-b",
} satisfies ElectionObservation;
const otherInventory = {
  chosen: null,
  pairwise: { before: otherBefore, changeTo: "chosen", after: otherAfter },
} satisfies ElectionInventory;
const later = [
  {
    inventory: ELECTION_INVENTORY,
    intake: {
      clientAlias: CLIENT, first: "chosen", second: "pairwise", beforeOrder: 1, afterOrder: 3,
      before: { lineageAlias: "fixture-lineage-a", grantDigest: "a".repeat(64), issuedSubject: "fixture-chosen-identifier-a" },
      after: { lineageAlias: "fixture-lineage-a", grantDigest: "b".repeat(64), issuedSubject: "fixture-chosen-identifier-a" },
    },
  },
  {
    inventory: otherInventory,
    intake: {
      clientAlias: otherClient, first: "pairwise", second: "chosen", beforeOrder: 2, afterOrder: 4,
      before: { lineageAlias: "fixture-lineage-b", grantDigest: "c".repeat(64), issuedSubject: "fictional-issued-subject-b" },
      after: { lineageAlias: "fixture-lineage-b", grantDigest: "d".repeat(64), issuedSubject: "fictional-issued-subject-b" },
    },
  },
] as const;

test("Plan 12 E fixture join does not infer initial election from continuity or vice versa", () => {
  const initialOnly = joinIdentityEvidenceFixtures({ initial: ELECTION_INVENTORY });
  assert.deepEqual(initialOnly.initial, { status: "synthetic-fixture", rule: "7.4-4" });
  assert.equal(initialOnly.continuity.status, "missing");

  const laterOnly = joinIdentityEvidenceFixtures({ continuity: later });
  assert.deepEqual(laterOnly.initial, { status: "missing", reason: "initial-review" });
  assert.deepEqual(laterOnly.continuity, { status: "synthetic-fixture", rule: "7.4-5" });

  const both = joinIdentityEvidenceFixtures({ initial: ELECTION_INVENTORY, continuity: later });
  assert.deepEqual(both.initial, initialOnly.initial);
  assert.deepEqual(both.continuity, laterOnly.continuity);
});

test("Plan 12 E continuity needs exact separate inventory, receiving client, direction and both observed surfaces", () => {
  const [a, b] = later;
  const join = (second: NonNullable<Parameters<typeof joinIdentityEvidenceFixtures>[0]["continuity"]>[number]) =>
    joinIdentityEvidenceFixtures({ initial: ELECTION_INVENTORY, continuity: [a, second] });
  const missing = join({ ...b, inventory: { chosen: null, pairwise: null } });
  assert.deepEqual(missing.continuity, { status: "missing", reason: "later-inventory" });
  assert.equal(missing.initial.status, "synthetic-fixture");
  assert.deepEqual(join({ ...b, inventory: ELECTION_INVENTORY }).continuity,
    { status: "missing", reason: "later-join-binding" });
  assert.deepEqual(join({ ...b, inventory: {
    ...otherInventory, pairwise: { ...otherInventory.pairwise, changeTo: "pairwise" },
  } }).continuity, { status: "missing", reason: "later-join-binding" });
  const { retained: _omitted, ...noRetained } = otherAfter;
  assert.deepEqual(join({ ...b, inventory: {
    ...otherInventory, pairwise: { ...otherInventory.pairwise, after: noRetained },
  } }).continuity, { status: "missing", reason: "later-observation" });
  assert.deepEqual(join({ ...b, intake: {
    ...b.intake,
    before: { ...b.intake.before, issuedSubject: "fictional-unrelated-subject" },
    after: { ...b.intake.after, issuedSubject: "fictional-unrelated-subject" },
  } }).continuity, { status: "missing", reason: "later-join-binding" });
  assert.deepEqual(join({ ...b, intake: { ...b.intake, afterOrder: b.intake.beforeOrder } }).continuity,
    { status: "missing", reason: "later-binding" });
});

test("Plan 12 E optional scoped absence is neither missing nor declared inapplicability", () => {
  const base = pairwiseTestInventory();
  const declared: PairwiseEntityTable = {
    ...base,
    optionalKinds: { grantor: "present", "id-token-sub": "absent" },
    rows: base.rows.filter(row => row.kind !== "id-token-sub"),
    independentBindings: base.independentBindings.filter(row => row.kind !== "id-token-sub"),
  };
  const witness = idTokenSubjectAbsence();
  const witnessed = { ...declared, absence: { "id-token-sub": witness } };
  const read = (table: PairwiseEntityTable, anchorGrantDigest = ANCHOR_GRANT, clientId = CLIENT) =>
    joinIdentityEvidenceFixtures({ subjectScope: { table, anchorGrantDigest, clientId } });
  assert.equal(read(declared).absence.state, "missing");
  assert.equal(read(witnessed).absence.state, "witnessed-absent");
  assert.equal(read(witnessed).applicability.state, "unavailable");
  assert.equal(read(witnessed, "f".repeat(64)).absence.state, "missing");
  assert.equal(read(witnessed, ANCHOR_GRANT, "fictional-receiving-client-b").absence.state, "missing");
  assert.equal(read({ ...witnessed, absence: { "id-token-sub": { ...witness, fixtureDigest: "f".repeat(64) } } }).absence.state,
    "missing");
  assert.equal(read({ ...witnessed, rows: base.rows }).absence.state, "missing");
  const qualified = joinIdentityEvidenceFixtures({
    applicability: { state: "witnessed-not-applicable", sourceAlias: "fictional-scope-declaration" },
  });
  assert.equal(qualified.absence.state, "missing");
  assert.equal(qualified.applicability.state, "witnessed-not-applicable");
  assert.equal(qualified.initial.status, "missing");
  assert.equal(qualified.continuity.status, "missing");
  const unbound = joinIdentityEvidenceFixtures({ applicability: { state: "witnessed-not-applicable", sourceAlias: "" } });
  assert.equal(unbound.absence.state, "missing");
  assert.equal(unbound.applicability.state, "unavailable");
});
