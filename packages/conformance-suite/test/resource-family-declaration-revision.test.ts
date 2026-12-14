// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ResourceGrant } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import type { RevisionFault } from "../src/harness/standins/resources.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { FAMILY_CASES } from "../src/tests/family-registry.ts";
import { DECLARATION_REVISION_CASE } from "../src/tests/resource-family-declaration-revision.ts";

function terms(issued: ResourceGrant) {
  const { source_declaration, streams } = issued.issuedGrant as {
    source_declaration: { version: string };
    streams: readonly { time_constraint: { field: string } }[];
  };
  return [source_declaration.version, streams[0]?.time_constraint.field];
}

test("a revision changes new OAuth issuance without changing the earlier grant", async (t) => {
  const resources = await startResourceStandIn();
  t.after(() => resources.close());
  assert.ok(resources.publishTimeRevision);
  const { streams, instances } = resources.fixture.cast;
  const selection = {
    name: streams.primary,
    fields: ["id", "created_at", "body"],
    instanceIds: [instances.first],
    timeRange: { since: "2026-01-01T00:00:00Z" },
  };
  const prior = await resources.grant([selection]);
  await resources.publishTimeRevision({ version: "2", field: "body" });
  const revised = await resources.grant([selection]);
  assert.notEqual(prior.grantId, revised.grantId);
  assert.deepEqual(terms(prior), ["1", "created_at"]);
  assert.deepEqual(terms(revised), ["2", "body"]);
});

async function decisions(fault?: RevisionFault) {
  const resources = await startResourceStandIn(undefined, undefined, fault ? { revision: fault } : {});
  try {
    assert.ok(FAMILY_CASES.resources?.includes(DECLARATION_REVISION_CASE));
    const results = await runFamilyAssertions(DECLARATION_REVISION_CASE, { families: { resources } });
    return results.map(({ caseId, outcome }) => [caseId.split("@").at(-1), outcome]);
  } finally {
    await resources.close();
  }
}

// The records each fault fails. 7-1381-5 joins every leg of the old grant's frozen authority (stream roster, record read,
// metadata projection, list read), so it also fails when the record read (8.L1969a) or the list read (8.L1969c) does.
const mutants = [
  ["uses-live-version", ["7-1381-5"]],
  ["revalidates-on-detail", ["7-1381-5", "8.L1969a"]],
  ["uses-live-time-field", ["7-1381-5", "8.L1969c"]],
  ["widens-live-fields", ["5.10-9-rs"]],
] as const satisfies readonly (readonly [RevisionFault, readonly string[]])[];
const decided = ["7-1381-5", "8.L1969a", "8.L1969c", "5.10-9-rs"] as const;

test("each declaration revision leg passes with independent old and new grants", async () => {
  assert.deepEqual(await decisions(), [
    ...decided.map((id) => [id, "pass"]),
    ["8.L2110g", "pass"],
    ["RS-15b", "pass"],
    ["RS-15c", "pass"],
  ]);
});

for (const [fault, failed] of mutants) {
  test(`${fault} fails only the records that it decides`, async () => {
    assert.deepEqual(await decisions(fault), [
      ...decided.map((id) => [id, (failed as readonly string[]).includes(id) ? "fail" : "pass"]),
      ["8.L2110g", "pass"],
      ["RS-15b", "pass"],
      ["RS-15c", "pass"],
    ]);
  });
}

test("metadata that follows the live declaration fails the metadata records and no other", async () => {
  assert.deepEqual(await decisions("metadata-uses-live-declaration"), [
    ["7-1381-5", "fail"],
    ["8.L1969a", "pass"],
    ["8.L1969c", "pass"],
    ["5.10-9-rs", "pass"],
    ["8.L2110g", "fail"],
    ["RS-15b", "fail"],
    ["RS-15c", "fail"],
  ]);
});
