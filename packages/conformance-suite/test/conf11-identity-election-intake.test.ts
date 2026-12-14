// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { ELECTION_INVENTORY } from "./fixtures/plan10-identity-election.ts";
import {
  identityFixtureCoverage,
  inspectInitialElectionFixture,
  inspectLaterElectionFixture,
} from "./fixtures/conf11-identity-election-intake.ts";

const initial = ELECTION_INVENTORY.chosen.before;
test("Plan 11 E initial choice needs independent approval and retained surfaces", () => {
  assert.deepEqual(inspectInitialElectionFixture(initial), { status: "synthetic-fixture", rule: "7.4-4" });
  const { retained: _omitted, ...missing } = initial;
  assert.deepEqual(inspectInitialElectionFixture(missing), { status: "missing", reason: "initial-retained" });
  assert.deepEqual(inspectInitialElectionFixture({ ...initial, issuedSubject: "different-fictional-subject" }),
    { status: "missing", reason: "initial-binding" });
});

const clients = [
  {
    clientAlias: "fictional-client-a", first: "chosen", second: "pairwise", beforeOrder: 1, afterOrder: 3,
    before: { lineageAlias: "fictional-lineage-a", grantDigest: "a".repeat(64), issuedSubject: "fixture-a" },
    after: { lineageAlias: "fictional-lineage-a", grantDigest: "b".repeat(64), issuedSubject: "fixture-a" },
  },
  {
    clientAlias: "fictional-client-b", first: "pairwise", second: "chosen", beforeOrder: 2, afterOrder: 4,
    before: { lineageAlias: "fictional-lineage-b", grantDigest: "c".repeat(64), issuedSubject: "fixture-b" },
    after: { lineageAlias: "fictional-lineage-b", grantDigest: "d".repeat(64), issuedSubject: "fixture-b" },
  },
] as const;

test("Plan 11 E later continuity is not inferred from initial choice or a foreign grant", () => {
  assert.deepEqual(inspectLaterElectionFixture(clients), { status: "synthetic-fixture", rule: "7.4-5" });
  assert.deepEqual(inspectLaterElectionFixture(clients.slice(0, 1)), { status: "missing", reason: "two-clients" });
  const [a, b] = clients;
  assert.deepEqual(inspectLaterElectionFixture([a, { ...b, after: { ...b.after, lineageAlias: a.before.lineageAlias } }]),
    { status: "missing", reason: "later-binding" });
  assert.deepEqual(inspectLaterElectionFixture([{ ...a, after: a.before }, b]),
    { status: "missing", reason: "later-binding" });
  assert.deepEqual(inspectLaterElectionFixture([a, { ...b, afterOrder: b.beforeOrder }]),
    { status: "missing", reason: "later-binding" });
});

test("Plan 11 E coverage map does not confuse a sourced non-applicable fact with an omission", () => {
  const coverage = identityFixtureCoverage({ state: "witnessed-not-applicable", sourceAlias: "fictional-independent-observer" });
  assert.deepEqual(coverage.map(row => row.rule), ["7-1398-5", "7.4-2b", "AS-29a"]);
  assert.equal(coverage[2].state, "witnessed-not-applicable");
  assert.equal(identityFixtureCoverage({ state: "witnessed-not-applicable", sourceAlias: "" })[2].state, "unavailable");
  assert.equal(identityFixtureCoverage({ state: "unavailable" })[2].state, "unavailable");
});
