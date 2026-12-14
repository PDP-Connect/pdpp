// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import { judgePairwiseEntities, type PairwiseEntityTable } from "../src/harness/pairwise-entity-table.ts";
import { makeContext, runCase } from "../src/harness/runner.ts";
import type { TargetAdapter } from "../src/harness/adapter.ts";
import { SelfTestAdapter } from "../src/targets/self-test-adapter.ts";
import { CONSENT_IDENTITY_CASES } from "../src/tests/consent-identity-evidence.ts";
import {
  ANCHOR_GRANT,
  CLIENT,
  ELECTION_INVENTORY,
  type ElectionInventory,
  idTokenSubjectAbsence,
  pairwiseTestInventory,
  replayElectionInventory,
} from "./fixtures/plan10-identity-election.ts";
import { legacyDetail, legacyOutcomeName } from "./legacy-outcome-kit.ts";

const CHOSEN = "7.4-4/chosen-identifier-and-receiving-client-bound-in-artifact-and-retained-evidence";
const STABLE = "7.4-5/later-grant-keeps-the-subject-identifier-after-the-election-changes";
const judge = (table: PairwiseEntityTable) => judgePairwiseEntities(table, ANCHOR_GRANT, CLIENT);

function withoutObservation(table: PairwiseEntityTable, name: string): PairwiseEntityTable {
  return { ...table, rows: table.rows.filter((row) => row.observationAlias !== name) };
}

async function runElection(caseId: string, inventory: ElectionInventory) {
  const testCase = CONSENT_IDENTITY_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(testCase, caseId);
  const target: TargetAdapter = new SelfTestAdapter();
  target.selectionFixture = () => Promise.resolve(replayElectionInventory(inventory));
  return runCase(testCase, makeContext(target, []));
}

test("Plan 10 E: all populated fictional scopes and actor kinds are comparable", () => {
  const table = pairwiseTestInventory();
  assert.equal(new Set(table.rows.map((row) => row.observationAlias)).size, table.rows.length);
  assert.ok(table.rows.every((row) => /^[a-f0-9]{64}$/u.test(row.identifierDigest)));
  assert.equal(new Set(table.rows.map((row) => row.captureDigest)).size, table.rows.length);
  assert.equal(table.independentBindings.length, table.rows.length);
  const exact = judge(table);
  assert.equal(exact["7-1398-5"].outcome, "pass");
  assert.equal(exact["7.4-2b"].outcome, "pass");
  assert.equal(exact["AS-29a"].outcome, "pass");
});

test("Plan 10 E: missing subject, grantor and instance comparisons are unknown independently", () => {
  const table = pairwiseTestInventory();
  for (const alias of ["subject/other-subject", "grantor/other-grantor", "instance/other-instance"]) {
    const result = judge(withoutObservation(table, alias));
    assert.equal(result["7.4-2b"].outcome, "not-run", alias);
    assert.equal(result["AS-29a"].outcome, "pass", alias);
  }
  for (const alias of ["instance/other-issuer", "instance/other-subject", "instance/other-source", "instance/other-stream"]) {
    const result = judge(withoutObservation(table, alias));
    assert.equal(result["7-1398-5"].outcome, "not-run", alias);
    assert.equal(result["7.4-2b"].outcome, "pass", alias);
  }
});

test("Plan 10 E: a witnessed different scope is not the same as unobserved reuse", () => {
  const table = pairwiseTestInventory();
  const anchor = table.rows.find((row) => row.observationAlias === "instance/anchor");
  assert.ok(anchor);
  const missing = withoutObservation(table, "instance/other-instance");
  assert.equal(judge(missing)["7.4-2b"].outcome, "not-run");
  const contradictory = {
    ...table,
    rows: table.rows.map((row) => row.observationAlias === "instance/other-instance"
      ? { ...row, identifierDigest: anchor.identifierDigest }
      : row),
  };
  assert.equal(judge(contradictory)["7.4-2b"].outcome, "fail");
});

test("Plan 10 E: known absent and unobserved ID-token subject are distinct", () => {
  const table = pairwiseTestInventory();
  const rows = table.rows.filter((row) => row.kind !== "id-token-sub");
  const missing: PairwiseEntityTable = {
    ...table,
    rows,
    independentBindings: table.independentBindings.filter((binding) => binding.kind !== "id-token-sub"),
    optionalKinds: { grantor: "present" },
  };
  assert.equal(judge(missing)["AS-29a"].outcome, "not-run");
  const declaredAbsent: PairwiseEntityTable = {
    ...missing,
    optionalKinds: { grantor: "present", "id-token-sub": "absent" },
  };
  assert.equal(judge(declaredAbsent)["AS-29a"].outcome, "not-run");
  const absent: PairwiseEntityTable = {
    ...declaredAbsent,
    absence: { "id-token-sub": idTokenSubjectAbsence() },
  };
  assert.equal(judge(absent)["AS-29a"].outcome, "pass");
  const missingSector = withoutObservation(table, "id-token-sub/other-client");
  assert.equal(judge(missingSector)["AS-29a"].outcome, "not-run");
});

test("Plan 10 E: missing attribution or the wrong artifact channel leaves ID-token scope unknown", () => {
  const table = pairwiseTestInventory();
  const row = table.rows.find((candidate) => candidate.observationAlias === "id-token-sub/anchor");
  const grant = table.rows.find((candidate) => candidate.observationAlias === "grantor/anchor");
  assert.ok(row && grant);
  assert.notEqual(row.artifactDigest, grant.artifactDigest);

  const missing = judge({
    ...table,
    independentBindings: table.independentBindings.filter((binding) => binding.captureDigest !== row.captureDigest),
  });
  assert.equal(missing["AS-29a"].outcome, "not-run");
  assert.equal(missing["7.4-2b"].outcome, "pass");

  const wrongArtifact = { artifactDigest: grant.artifactDigest };
  const reused = judge({
    ...table,
    rows: table.rows.map((candidate) => candidate === row ? { ...candidate, ...wrongArtifact } : candidate),
    independentBindings: table.independentBindings.map((binding) =>
      binding.captureDigest === row.captureDigest ? { ...binding, ...wrongArtifact } : binding
    ),
  });
  assert.equal(reused["AS-29a"].outcome, "not-run");
  assert.equal(judgePairwiseEntities(table, ANCHOR_GRANT, "fixture-other-client")["AS-29a"].outcome, "not-run");
});

test("Plan 10 E: chosen binding requires both independently recorded surfaces", async () => {
  const complete = await runElection(CHOSEN, ELECTION_INVENTORY);
  assert.equal(legacyOutcomeName(complete.outcome), "pass", legacyDetail(complete));
  const chosen = ELECTION_INVENTORY.chosen;
  const { retained: _unobserved, ...withoutRetained } = chosen.before;
  const missing = await runElection(CHOSEN, {
    ...ELECTION_INVENTORY,
    chosen: { ...chosen, before: withoutRetained },
  });
  assert.equal(legacyOutcomeName(missing.outcome), "not-verified", legacyDetail(missing));
  const unequal = await runElection(CHOSEN, {
    ...ELECTION_INVENTORY,
    chosen: {
      ...chosen,
      before: { ...chosen.before, retained: { ...chosen.before.retained, clientId: "fixture-other-receiver" } },
    },
  });
  assert.equal(legacyOutcomeName(unequal.outcome), "fail", legacyDetail(unequal));
});

test("Plan 10 E: unavailable election cannot stand in for either ordered observation", async () => {
  const complete = await runElection(STABLE, ELECTION_INVENTORY);
  assert.equal(legacyOutcomeName(complete.outcome), "pass", legacyDetail(complete));
  const unelected = await runElection(CHOSEN, { ...ELECTION_INVENTORY, chosen: null });
  assert.equal(legacyOutcomeName(unelected.outcome), "not-verified", legacyDetail(unelected));
  const partial = await runElection(STABLE, { ...ELECTION_INVENTORY, chosen: null });
  assert.equal(legacyOutcomeName(partial.outcome), "not-verified", legacyDetail(partial));
  assert.match(legacyDetail(partial), /Only some election orders could be exercised/u);
});
