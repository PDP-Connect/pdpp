// Copyright The PDP-Connect Contributors
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";

import { test } from "node:test";
import type { ResourceFault } from "../src/harness/families/resources.ts";
import { runFamilyAssertions } from "../src/harness/runner.ts";
import { startResourceStandIn } from "../src/harness/standins/resources.ts";
import { buildAssessmentPlan } from "../src/report/plan.ts";
import { RESOURCE_CASES } from "../src/tests/resource-family.ts";
import { FAMILY_AUDIT_PROOFS } from "./fixtures/proof-registry.ts";

const caseId = "8.L2255a/resumed-sync-freezes-writes-and-tracks-deletions";
const HTTP_OK = /HTTP 200/u;
const FIXTURE_VALUES =
  /Sync horizon before page one|Sync horizon after page one|Sync horizon newly written record|Sync horizon second instance|ungranted synthetic field/u;
// The `wire` copy of an exchange is the private record (a87682c53f); every public view drops it, so the leak check reads the rest.
const withoutWire = (value: unknown) => JSON.stringify(value, (key, member: unknown) => (key === "wire" ? undefined : member));
const records = ["8.L2255a", "8.L2255d", "8.L2255e", "8.L2255f", "8.L2249a", "8.L2245e"] as const;

test("the resource plan decides the paginated sync records with the new case", () => {
  const plan = buildAssessmentPlan({ roles: ["resource-server"] });
  for (const record of records) {
    const entry = plan.entries.find((planned) => planned.record.id === record);
    assert.ok(entry?.kind === "cases", `${record} is not a planning gap`);
    assert.ok(entry.cases.some((item) => item.caseId === `${caseId}@${record}`));
  }
});

async function outcomes(fault?: ResourceFault) {
  const probe = RESOURCE_CASES.find((candidate) => candidate.caseId === caseId);
  assert.ok(probe, "the paginated sync horizon case is registered");
  const peer = await startResourceStandIn();
  try {
    if (fault) {
      peer.fault(fault);
    }
    return await runFamilyAssertions(probe, { families: { resources: peer } });
  } finally {
    await peer.close();
  }
}

test("all clean sync-horizon verdicts cite sanitized exchanges", async () => {
  const results = await outcomes();
  for (const record of records) {
    const result = results.find((item) => item.caseId === `${caseId}@${record}`);
    assert.equal(result?.outcome, "pass", JSON.stringify(result));
    assert.match(JSON.stringify(result), HTTP_OK);
    assert.doesNotMatch(withoutWire(result), FIXTURE_VALUES);
  }
});

for (const record of records) {
  test(`${record} fails under its seeded sync-horizon fault`, async () => {
    const result = (await outcomes(record)).find((item) => item.caseId === `${caseId}@${record}`);
    assert.equal(result?.outcome, "fail", JSON.stringify(result));
  });
}

test("an extra old-session page leaks only the post-page-one insert", async () => {
  const proof = FAMILY_AUDIT_PROOFS.pinnedHorizon;
  const verdicts = await outcomes(proof.defect);
  for (const record of records) {
    const verdict = verdicts.find((item) => item.caseId === `${caseId}@${record}`);
    assert.equal(verdict?.outcome, record === proof.record ? "fail" : "pass", JSON.stringify(verdict));
  }
});

test("the terminal checkpoint must surface the post-page-one insert in the next session", async () => {
  const proof = FAMILY_AUDIT_PROOFS.pinnedHorizon;
  const verdicts = await outcomes(proof.nextSessionDefect);
  for (const record of records) {
    const verdict = verdicts.find((item) => item.caseId === `${caseId}@${record}`);
    // The ordering witness also requires the mixed stream's full expected membership.
    const expected = record === proof.record || record === "8.L2245e" ? "fail" : "pass";
    assert.equal(verdict?.outcome, expected, JSON.stringify(verdict));
  }
});

test("only the sync ordering verdict fails when keys take precedence over instances", async () => {
  const proof = FAMILY_AUDIT_PROOFS.syncOrder;
  const verdicts = await outcomes(proof.defect);
  for (const record of records) {
    const verdict = verdicts.find((item) => item.caseId === `${caseId}@${record}`);
    assert.equal(verdict?.outcome, record === proof.record ? "fail" : "pass", JSON.stringify(verdict));
  }
});
